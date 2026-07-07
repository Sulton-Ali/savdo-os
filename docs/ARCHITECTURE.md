# SavdoOS — System Architecture

## 1. High-level flow

```
[Telegram customer]        [Instagram customer (Phase 5)]
        │ webhook                   │ webhook
        ▼                           ▼
┌─────────────────────────────────────────────┐
│  apps/api  (Bun + Fastify)                   │
│                                              │
│  Webhook receivers ── ack <50ms ──► Redis    │
│                                     queue    │
│                                      │       │
│  Workers (same process, BullMQ) ◄────┘       │
│   ├─ message ingest → PostgreSQL             │
│   ├─ payment confirmation → order state      │
│   └─ delivery status → order state           │
│                                              │
│  REST API + WebSocket (app-facing)           │
└──────┬───────────────────────────┬──────────┘
       │                           │
       ▼                           ▼
 PostgreSQL 16                Expo mobile app
 (source of truth)            (seller, local-first SQLite,
 + Redis (cache/queue)         pull-sync + WS live events,
 + S3-compatible storage       Expo push notifications)
   (product photos)
                External APIs (server-side only):
                Telegram Bot API · Payme/Click/aggregator · Yandex Delivery · Meta Graph
```

## 2. Stack (locked, ADR-001/002)

| Layer | Choice | Notes |
|---|---|---|
| Runtime | **Bun** | Fast startup, native TS. Pin version in CI; if a Bun incompatibility bites (rare native deps), fallback is Node 22 — code stays runtime-agnostic where possible. |
| HTTP | **Fastify** | Webhook-optimized, schema validation via TypeBox/Zod on every route. |
| ORM | **Drizzle** | SQL-first, migrations checked in CI. |
| DB | **PostgreSQL 16** | Single source of truth. Multi-tenant via `merchant_id` on every tenant table. |
| Cache/queue | **Redis + BullMQ** | Webhook jobs, chat-session cache, reservation TTLs, rate limits. |
| Mobile | **Expo (React Native)** | expo-sqlite local cache, Expo Notifications, EAS builds. |
| Object storage | S3-compatible (Cloudflare R2 or similar) | Product photos, message media. |
| Language | TypeScript everywhere, strict mode | Shared types in `packages/shared`. |
| Lint/format | Biome | One tool, fast, agent-friendly. |
| CI/CD | GitHub Actions → staging VPS (Docker Compose) | Keep ops trivial until pilot proves demand. |

## 3. Monorepo layout

```
savdo-os/
├── apps/
│   ├── api/                 # Fastify app: routes, workers, integrations
│   │   └── src/
│   │       ├── modules/     # inbox, catalog, orders, payments, delivery, customers
│   │       ├── integrations/# telegram/, payme/, click/, yandex/, instagram/
│   │       ├── workers/     # BullMQ processors
│   │       └── ws/          # realtime gateway
│   └── mobile/              # Expo app
│       └── src/
│           ├── features/    # inbox, catalog, orders, settings
│           ├── db/          # local SQLite schema + sync engine
│           └── api/         # typed client (generated from shared contracts)
├── packages/
│   ├── db/                  # Drizzle schema + migrations (single source)
│   └── shared/              # domain types, zod contracts, constants
├── agents/                  # agent charters, coding standards (see AI-AGENT-SDLC.md)
├── docs/                    # this documentation
└── docker-compose.yml       # postgres, redis, api for local/staging
```

## 4. Key architectural rules

1. **Webhooks ack fast, work async.** Every inbound webhook route validates signature,
   persists the raw payload (`webhook_events` table — audit + replay), enqueues a job,
   returns 200. Processing failures never cause provider retries storms; failed jobs go to
   a dead-letter queue with replay tooling.
2. **Adapters behind interfaces.** `MessagingChannel` (telegram, instagram),
   `PaymentProvider` (payme, click, aggregator), `CourierProvider` (yandex, later uzum).
   Core domain code never imports a vendor SDK directly.
3. **State machines, not booleans.** Order status transitions are validated centrally;
   illegal transitions throw. Every transition writes an `order_events` audit row.
4. **Local-first, server-authoritative.** The phone caches for instant reads and offline
   browsing; all writes go through the API (v1: online-required for writes — true offline
   write queue is a Phase 6 upgrade). Conflicts resolved server-side, last-writer-wins per
   field with audit.
5. **Money in tiyin (bigint).** Formatting to UZS happens only at the UI edge.
6. **Tenant isolation.** Every query path goes through a request-scoped `merchantId`;
   an automated test greps/executes for unscoped tenant-table access.
7. **Time in UTC** in DB; `Asia/Tashkent` applied at presentation.

## 5. Realtime & notifications

- New message / payment / delivery events fan out: (a) WebSocket to open app sessions,
  (b) Expo push when app is backgrounded, (c) badge counts recomputed server-side.
- Redis pub/sub carries events from workers to the WS gateway (single-node now, scales later).

## 6. Environments

| Env | Purpose | Notes |
|---|---|---|
| local | Agent development | docker-compose; Telegram via test bot + tunnel (cloudflared) |
| staging | QA + owner acceptance demos | Real test bot, provider sandboxes, seeded data |
| production | Pilot merchant onward | Owner-controlled secrets; deploy = tagged release only |
