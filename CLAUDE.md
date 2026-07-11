# SavdoOS — Agent Instructions

Social-commerce CRM/order/delivery platform for Uzbekistan sellers. All code is written by
AI agents; the owner reviews and approves but writes no code. The operating contract is
`docs/AI-AGENT-SDLC.md` — read it before non-trivial work. **Current handoff:**
`docs/STATUS.md` (read first in a new session). Architecture: `docs/ARCHITECTURE.md`.
Data model: `docs/DATA-MODEL.md`. Decisions: `docs/DECISIONS.md` (ADRs). Roadmap:
`docs/ROADMAP.md`.

## Commands

```bash
docker compose up -d          # postgres :5433, redis :6380, minio :9100 (console :9101)
bun install
bun run db:generate           # drizzle-kit generate (after schema changes)
bun run db:migrate            # apply migrations
bun run db:seed               # demo merchant — login +998901234567 / demo1234
bun run dev                   # API + workers + telegram-mock stub
bun run simulate              # fake Telegram customer CLI
bun test                      # all workspaces
bun run typecheck             # tsc per workspace
bun run lint                  # biome check
```

## Hard rules (from AI-AGENT-SDLC §4 — non-negotiable)

1. **Money is `bigint` tiyin.** Use `@savdo/shared` money utils. Any float in a money path
   is an automatic rejection. Formatting to UZS only at the UI edge.
2. **Webhooks: persist first, ack fast, process async.** Raw payload into `webhook_events`
   before any processing; enqueue a BullMQ job; return 200 quickly. Verify signatures always.
3. **Idempotency by default.** Every webhook consumer dedupes (telegram `update_id`,
   payment `provider_txn_id`, etc.). Duplicates are logged no-ops, never errors.
4. **State machines, not booleans.** Order status changes go through
   `assertTransition` in `@savdo/shared` and write an `order_events` row — no direct
   `status` updates elsewhere.
5. **Stock is a ledger.** Never update `quantity_on_hand`/`quantity_reserved` without an
   accompanying `stock_movements` insert in the same transaction.
6. **Tenant isolation.** Every query on a tenant table carries a `merchant_id` predicate
   from the request-scoped context — never from client input.
7. **Adapters behind interfaces.** Domain code imports `MessagingChannel`,
   `PaymentProvider`, `CourierProvider` — never a vendor SDK or mock directly.
8. **No secrets in the repo.** Only `.env.example` with clearly-fake local values.
9. **Tests ship with the feature.** Bug fixes add a regression test first.
10. **Scope discipline.** Found an adjacent problem? Note it in `CHANGELOG.md` under
    "Known issues" or file an issue — do not fix it in the same change.

## Protected paths (owner review required before merge)

`apps/api/src/modules/payments/**`, webhook signature verification, auth, and any migration
touching `orders`/`invoices`/`payments`/`stock_movements`. Flag these diffs in CHANGELOG.

## Conventions

- TypeScript strict everywhere; Biome for lint/format (`bun run lint:fix`).
- IDs are uuid v7 via `newId()` from `@savdo/shared`.
- Time in UTC in the DB (`timestamptz`); `Asia/Tashkent` applied at presentation.
- Zod validation on every API boundary (routes, env config, webhook payloads).
- Small commits, imperative messages, milestone-prefixed: `M1: add telegram ingest worker`.
- Seller-facing UI copy: Uzbek (latin) first; code/comments in English.
