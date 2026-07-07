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
**Date:** 2026-07-03 · **Status:** proposed (validate in Phase 1 week 1 prototype)

Ingest pipeline handles both `message` and `business_message` update shapes. Default mode
per merchant chosen at channel-connect time. Decision finalizes after prototyping with the
pilot merchant's account. See INTEGRATIONS.md §1.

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
