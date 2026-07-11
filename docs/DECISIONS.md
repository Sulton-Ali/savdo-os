# SavdoOS — Architecture Decision Records

Format: one entry per decision. Status: `proposed` → `accepted` / `rejected` / `superseded by ADR-xxx`.
New ADRs are drafted by the Architect agent and accepted by the owner.

---

## ADR-001 — Backend stack: Bun + Fastify + Drizzle + PostgreSQL + Redis
**Date:** 2026-07-03 · **Status:** accepted · **Decided by:** owner

Chosen over NestJS+Prisma (heavier, more boilerplate for a solo-owner/agent team) and
Node+Fastify+Prisma. Drizzle preferred for SQL-first migrations that agents can review as
plain SQL. Mitigation for Bun risk: keep code runtime-agnostic where cheap; Node 22 is the
documented fallback; CI pins the Bun version.

## ADR-002 — Seller UI: Expo (React Native) mobile app from day one
**Date:** 2026-07-03 · **Status:** accepted · **Decided by:** owner

Local-first reads via expo-sqlite; writes online-required in v1 (offline write queue is a
Phase 6 upgrade — see ARCHITECTURE.md §4.4). Alternatives (Telegram-bot admin UI, web PWA)
rejected as primary UX; a minimal web admin may appear post-MVP for desktop-heavy sellers.

## ADR-003 — Telegram integration mode: support both dedicated bot and Business connected bot
**Date:** 2026-07-03 · **Status:** accepted (2026-07-11, owner) — both modes ship self-serve in M5

Ingest pipeline handles both `message` and `business_message` update shapes (built in M1).
Mode per merchant is chosen at channel-connect time in the app: **Mode A** — seller pastes
their own BotFather bot token; **Mode B** — seller connects the platform bot to their
Telegram Business account (Premium) via a pairing flow. Connect flows and the platform-bot
pairing design are specified in ADR-007 and INTEGRATIONS.md §1.

## ADR-004 — Payments via aggregator first, direct Payme/Click adapters second
**Date:** 2026-07-03 · **Status:** proposed (depends on contract lead times)

One aggregator contract covers Payme+Click+card rails and unblocks Phase 3 fastest; direct
integrations follow if fees or reliability demand it. `PaymentProvider` interface makes this
swappable. Finalize when owner has quotes from ≥2 aggregators.

## ADR-005 — MVP channel order: Telegram → Instagram → (maybe) WhatsApp
**Date:** 2026-07-03 · **Status:** accepted · **Decided by:** owner

Telegram has zero external approval lead time. Meta app review runs in parallel starting
Phase 1–2; Instagram ships Phase 5. WhatsApp parked post-MVP (BSP cost/friction).

## ADR-006 — All implementation by AI agents under tiered model routing
**Date:** 2026-07-03 · **Status:** accepted · **Decided by:** owner

Frontier models (Fable 5 / Opus 4.8) for orchestration, architecture, complex features, and
adversarial review; efficient models (Sonnet 5 / Composer 2.5 / Codex-class / Haiku) for
well-specified routine tasks. Owner writes no code; owner merge required on protected
(money/auth/webhook) paths. Full operating model: AI-AGENT-SDLC.md.

## ADR-007 — Staging topology, per-channel webhook secrets, and platform-bot pairing (M5)
**Date:** 2026-07-11 · **Status:** accepted · **Decided by:** owner (CHANGELOG + M5 merge 2026-07-11)

**Context.** Owner decision (2026-07-11): pull self-serve merchant onboarding forward from
the post-MVP backlog — sellers register themselves and connect their own Telegram bot or
Telegram Business account. Real Telegram webhooks require a public HTTPS endpoint, so a
staging server ships in the same milestone. Subscription billing and per-merchant Yandex
credentials stay deferred.

**Staging topology.** Single Hetzner CX33 VPS (Ubuntu 24.04) running docker compose:
one `api` container (Fastify + BullMQ workers in one process, image `oven/bun:1.3.14`),
Postgres 16, Redis 7, MinIO, and Caddy as the only public-facing service (80/443, automatic
Let's Encrypt for `savdo.sjalolov.dev`; product photos proxied at `/media/*` → MinIO).
Images built by GitHub Actions on every push to `main`, pushed to GHCR, deployed over SSH
(`compose pull` → one-shot `migrate` service → `up -d`). Deploy config lives in-repo
(`infra/`); only the server `.env` is owner-managed out-of-repo. Chosen over a PaaS
(Coolify/Dokploy) so deploy config stays reviewable in git per the agent-SDLC model.
Staging runs `NODE_ENV=production` with an explicit `MOCKPAY_ENABLED=true` override
(new flag; default preserves the old `NODE_ENV !== "production"` behavior).

**Per-channel webhook secrets.** Each connected bot gets a random `secret_token`
(`channels.webhook_secret`) registered via `setWebhook` and verified with a
constant-time compare on `/webhooks/telegram/:channelExternalId`. The global
`TELEGRAM_WEBHOOK_SECRET` remains only as a fallback for legacy/mock channels with a NULL
secret. Chosen over an HMAC-derived secret: independent per-channel rotation, no coupling
to the encryption key, and the route already loads the channel row for tenant routing.
Bot tokens are encrypted at rest (AES-256-GCM, `ENCRYPTION_KEY` held outside the DB) —
closes the Phase 6 credential-encryption item early.

**Platform-bot pairing (Telegram Business, Mode B).** One platform-owned bot (BotFather,
Business Mode on). Seller taps "Connect" in the app → short-lived pairing code + deep link
`t.me/<bot>?start=<code>` → `/start <code>` binds their Telegram user id → the
`business_connection` update (matched by user id) creates a `telegram_business` channel
whose `external_id` is the `business_connection_id`. Outbound business messages send with
the platform token + `business_connection_id`. Pairings live in a `channel_pairings` table
(pending → started → connected / expired, 30-min TTL) — DB over Redis because the pairing
dance spans minutes across two apps and must be auditable/pollable.
