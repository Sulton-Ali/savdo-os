# SavdoOS — Development Roadmap

> **Delivery model:** All code is written by AI agents under a structured SDLC
> (see [AI-AGENT-SDLC.md](./AI-AGENT-SDLC.md)). The owner reviews, approves, and steers —
> part-time. Phase durations below assume agent implementation throughput is high and the
> **bottleneck is owner review/approval time (~10–15 hrs/week)** plus external parties
> (payment providers, Yandex, Meta). Durations are estimates, not commitments.

---

## Guiding principles

1. **Walking skeleton first.** Get one thin end-to-end slice working (Telegram message →
   backend → mobile app) before building features wide.
2. **External dependencies start on day one.** Merchant contracts (Payme/Click), the Yandex
   Delivery corporate account, and Meta app review all have multi-week lead times driven by
   humans at other companies. They run as a **parallel business track**, never blocking code.
3. **Every phase ends with something demoable on a real phone with real Telegram messages.**
4. **Payment and money-touching code gets double review** (Architect + Lead Engineer agents,
   then owner sign-off) — no exceptions.
5. **Single pilot merchant before scale.** Multi-tenancy is designed in from the schema level
   but polish (billing, self-serve onboarding) waits until the pilot proves the loop.

---

## Phase 0 — Foundations & Agent Ops (Week 1–2)

**Goal:** A repository where AI agents can work productively and safely.

### Engineering deliverables

- [ ] Monorepo scaffold (Bun workspaces): `apps/api`, `apps/mobile`, `packages/db`,
      `packages/shared` (see [ARCHITECTURE.md](./ARCHITECTURE.md)).
- [ ] `CLAUDE.md` / agent instruction files: coding standards, commit conventions,
      test requirements, "definition of done" per task type.
- [ ] Local dev environment: `docker-compose` with PostgreSQL 16 + Redis; seed scripts.
- [ ] CI pipeline (GitHub Actions): typecheck, lint (Biome), unit tests, Drizzle migration
      check on every PR. **Agents may not merge a red pipeline.**
- [ ] Drizzle schema v0 for core entities (see [DATA-MODEL.md](./DATA-MODEL.md)) + first migration.
- [ ] Staging environment: single VPS (or Railway/Fly.io) with HTTPS — required early because
      Telegram webhooks need a public TLS endpoint.
- [ ] Secrets management convention (`.env` schema validated with a config parser at boot).

### Agent-ops deliverables

- [ ] Orchestrator prompt/charter written and versioned in-repo (`agents/` directory).
- [ ] Subagent role definitions (Architect, Lead Engineer, Implementers, QA, Reviewer).
- [ ] Task tracking convention (GitHub Issues + labels per phase; every agent task maps to an issue).
- [ ] ADR process live: first ADRs recorded in [DECISIONS.md](./DECISIONS.md).

### Business track (parallel, owner-driven)

- [ ] Register/confirm legal entity status needed for merchant agreements (YaTT/MChJ).
- [ ] **Start Payme Business / Click merchant application** (or shortlist an aggregator:
      Paymo, Atmos, Octo, Payze — see [INTEGRATIONS.md](./INTEGRATIONS.md)). Lead time: 1–4 weeks.
- [ ] **Apply for Yandex Delivery corporate account** (B2B cabinet + API token). Lead time: 1–3 weeks.

**Exit criteria:** CI green on a hello-world API + empty Expo app; agents can pick up an issue,
open a PR, and pass the pipeline without human code edits.

---

## Phase 1 — Walking Skeleton: Telegram Inbox (Week 2–5)

**Goal:** A seller opens the Expo app and sees live customer messages from Telegram; replies
from the app reach the customer.

### Scope

- [ ] Telegram integration service: webhook receiver (Fastify route, <50ms ack, work queued
      to Redis), outbound send via Bot API.
- [ ] **Channel decision implemented** (see ADR-003 in DECISIONS.md): Telegram **Business
      connected-bot** mode so customers chat with the seller's normal account, or a dedicated
      shop bot — pilot merchant's preference decides the default.
- [ ] Conversation + Customer Profile domain: auto-create customer on first message; bind
      phone number when shared (Telegram contact share request flow).
- [ ] Message persistence (PostgreSQL) + active-session cache (Redis).
- [ ] Expo app v0: auth (single merchant login), conversation list, chat thread view,
      send reply, push notifications on new message (Expo Notifications).
- [ ] Local-first layer v0: SQLite (expo-sqlite) cache of conversations/messages with a
      simple pull-sync; app opens instantly offline with last-known state.
- [ ] Realtime channel: WebSocket (or SSE) from API to app for new-message events.

### Explicitly out of scope

Media-rich messages beyond photos, message editing, multi-agent seats, WhatsApp.

**Exit criteria (demo):** Real Telegram user messages the shop → notification on the seller's
phone within seconds → seller replies from SavdoOS → customer receives it.

---

## Phase 2 — Inventory & Orders (Week 5–8)

**Goal:** The seller manages stock in the app and turns a chat into a draft order.

### Scope

- [ ] Product catalog: products, variants (size/color), photos (object storage — S3-compatible,
      e.g. Cloudflare R2), price in UZS, quantity on hand.
- [ ] Stock ledger: every quantity change is an append-only `stock_movements` row
      (received / reserved / released / sold / adjusted) — no naked quantity updates.
- [ ] Order lifecycle: `draft → awaiting_payment → paid → dispatched → delivered / cancelled`.
- [ ] **Draft order from chat:** in a conversation, seller taps "New order", picks SKUs;
      items become _reserved_ with a TTL (auto-release if unpaid after N hours).
- [ ] Customer profile enrichment: delivery address capture (text + Telegram location pin →
      lat/long), lifetime order value rollup.
- [ ] Inventory UI in Expo app: product list, quick add with photo, variant editor,
      low-stock indicators; offline-capable reads.

**Exit criteria (demo):** Seller creates a product with photo and variants, opens a customer
chat, assembles a 2-item draft order; stock shows reserved quantities; cancelling releases them.

---

## Phase 3 — Payment Engine (Week 8–11)

**Goal:** `/invoice`-style flow: generate an official payment link in-chat; webhook confirms
payment; stock converts from reserved to sold. **This phase gates on the merchant contract
from the business track — if it slips, Phase 4 work starts in parallel.**

### Scope

- [ ] Payment provider adapter interface (`PaymentProvider`): create invoice, verify webhook,
      query status — so Payme/Click/aggregator are swappable implementations.
- [ ] First provider implementation (whichever contract lands first; aggregator preferred —
      one contract covers both Payme and Click rails).
- [ ] Invoice generation from a draft order: one tap (or `/invoice` quick command in the
      chat composer) → billing URL posted into the Telegram chat as a button.
- [ ] Payment webhook processing: **idempotent** (dedupe by provider transaction ID),
      signature-verified, amounts stored in **tiyin (integer)** — never floats.
- [ ] On confirmation: order → `paid`, reservation → sale, seller push notification,
      automatic "payment received" message to the customer.
- [ ] Reconciliation view: list of invoices vs. provider status, manual re-check button.
- [ ] Edge cases specified and tested: partial payment (reject), double webhook, payment
      after reservation expiry, refund flow (manual v1).

**Quality gate:** Payment module requires an Architect-agent design doc _before_
implementation and a dedicated adversarial review pass (see AI-AGENT-SDLC §quality-gates).

**Exit criteria (demo):** Real (test-mode or 1,000-UZS live) payment completes the loop:
link in chat → customer pays → app notification → order marked paid → stock decremented.

---

## Phase 4 — Logistics: Yandex Delivery (Week 11–14)

**Goal:** One tap after payment dispatches a courier and the customer gets a tracking link.

### Scope

- [ ] Yandex Delivery (claims API) client: price estimate ("check-price"), create claim,
      accept, track, cancel.
- [ ] Dispatch flow: on `paid`, app shows a dispatch card — courier fee quote from Yandex
      using customer geo + merchant warehouse address; seller confirms with one tap
      (**auto-dispatch without confirmation is a later opt-in**, ADR required).
- [ ] Claim status webhook/polling → order status updates (`dispatched`, courier assigned,
      delivered) reflected in app + timeline.
- [ ] Tracking link automatically sent to the customer via Telegram.
- [ ] Failure handling: no couriers available, claim cancelled by Yandex, address
      unresolvable → seller notified with retry/manual fallback.
- [ ] Merchant settings: warehouse address(es) with geo, default package dimensions.

**Exit criteria (demo):** Paid order → tap "Dispatch" → real Yandex courier quote → (sandbox
or one real delivery in Tashkent) → tracking URL lands in the customer's chat.

---

## Phase 5 — Instagram Direct + Unified Inbox (Week 14–18)

**Goal:** The inbox becomes truly unified: Instagram DMs appear alongside Telegram threads.

> **Prerequisite started back in Phase 1–2 (business track):** Meta Business verification,
> app creation, `instagram_manage_messages` App Review. Historically 2–6 weeks; if approval
> slips, this phase swaps with Phase 6.

### Scope

- [ ] Instagram Messaging (Meta Graph API) integration: webhook subscription, send API,
      24-hour messaging-window rules honored (with HUMAN_AGENT tag where applicable).
- [ ] Channel abstraction hardening: `conversations.channel = telegram | instagram`;
      identity linking — merge Instagram and Telegram threads into one Customer Profile by
      phone number (manual merge UI when ambiguous).
- [ ] Feature parity in inbox: photos, order creation, invoice link drop, tracking link drop.
- [ ] Per-channel constraints surfaced in UI (e.g., IG 24h window countdown).

**Exit criteria (demo):** One customer profile shows an Instagram thread and a Telegram
thread; an order started in IG DM completes payment + delivery like Phase 3–4.

---

## Phase 6 — Pilot, Hardening & Multi-tenant Readiness (Week 18–24)

**Goal:** One real merchant runs their business on SavdoOS daily for 4+ weeks; the platform
is ready to onboard the next five.

### Scope

- [ ] **Pilot onboarding:** hand-hold one real Tashkent seller; instrument everything.
- [ ] Observability: structured logs, error tracking (Sentry), webhook delivery dashboards,
      dead-letter queue with replay for failed webhook jobs.
- [ ] Multi-tenant hardening: tenant scoping audit (every query filtered by `merchant_id` —
      automated test), per-merchant bot tokens/credentials encrypted at rest.
- [ ] Sync engine v2 for mobile: conflict handling, background sync, larger catalogs.
- [ ] Performance pass: webhook p95 < 200ms end-to-end ack, inbox cold-start < 1.5s.
- [ ] Security pass: rate limiting, webhook signature enforcement everywhere, secrets audit,
      backup/restore drill for PostgreSQL.
- [ ] Ops runbooks (written by agents, executed by owner): deploy, rollback, incident triage.
- [ ] App distribution: EAS build, TestFlight / Play internal track.

**Exit criteria:** Pilot merchant processes ≥ 50 real orders end-to-end (chat → payment →
delivery) with zero data-loss incidents; onboarding a second merchant requires < 1 hour of
manual work.

---

## Post-MVP backlog (not scheduled)

- WhatsApp Business API channel (via BSP — Twilio/360dialog); highest-cost channel, defer.
- Uzum Tezkor as a second courier provider behind the dispatch abstraction.
- Auto-replies / AI sales assistant inside chats (answering price/availability from catalog).
- Analytics: revenue dashboards, best-sellers, customer cohorts, restock suggestions.
- Team seats: multiple operators per merchant with assignment and permissions.
- Self-serve merchant onboarding + subscription billing (likely via Payme/Click recurring).
- Uzbek/Russian full localization of the seller app (pilot decides the default language).

---

## Timeline summary

| Phase | Focus                     | Weeks (est.) | Hard external dependency            |
| ----- | ------------------------- | ------------ | ----------------------------------- |
| 0     | Foundations & agent ops   | 1–2          | —                                   |
| 1     | Telegram walking skeleton | 2–5          | Public HTTPS endpoint               |
| 2     | Inventory & orders        | 5–8          | —                                   |
| 3     | Payments                  | 8–11         | **Payme/Click/aggregator contract** |
| 4     | Yandex Delivery           | 11–14        | **Yandex corporate account**        |
| 5     | Instagram unified inbox   | 14–18        | **Meta App Review**                 |
| 6     | Pilot & hardening         | 18–24        | Pilot merchant commitment           |

**Risk register (top 5)**

| Risk                                                | Impact                      | Mitigation                                                                                  |
| --------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------- |
| Payment contract delays                             | Blocks Phase 3              | Apply in Phase 0; aggregator as fallback; build against provider sandbox + mock             |
| Meta App Review rejection                           | Blocks Instagram            | Telegram-only product is still viable; re-apply with demo video; keep IG in Phase 5 not MVP |
| Telegram Business API limits (connected-bot quirks) | Inbox fidelity              | Prototype in Phase 1 week 1; fallback = dedicated shop bot                                  |
| Agent-generated code quality drift                  | Rework, bugs in money paths | Quality gates in AI-AGENT-SDLC; owner reviews all money-path PRs                            |
| Solo-owner review bottleneck                        | Schedule slip               | Orchestrator batches decisions; small PRs; weekly cadence rituals                           |
