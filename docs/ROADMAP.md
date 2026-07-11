# SavdoOS — Development Roadmap

> **Delivery model:** All code is written by AI agents under a structured SDLC
> (see [AI-AGENT-SDLC.md](./AI-AGENT-SDLC.md)). The owner reviews, approves, and steers —
> part-time. Phase durations below assume agent implementation throughput is high and the
> **bottleneck is owner review/approval time (~10–15 hrs/week)** plus external parties
> (payment providers, Yandex, Meta). Durations are estimates, not commitments.

> **Current status (2026-07-11):** milestone **M5 code shipped and pushed to `main`**
> (`12a4ea8`). M0–M4.1 + M5 (staging infra, deploy-on-push, self-serve register, Mode A/B
> Telegram connect) are in the repo. Local stack works against mock Payme/Yandex/Telegram.
>
> **Owner ops in progress (blocks live staging demo):** Hetzner VPS bootstrap, DNS
> `savdo.sjalolov.dev`, `/opt/savdoos/.env`, GitHub repo secrets `STAGING_*`, confirm
> Actions Deploy + `GET /health`. See [infra/README.md](../infra/README.md).
>
> **Next engineering (after staging is healthy):** Phase 5 (Instagram) is gated on Meta;
> natural next code slices are Expo push notifications (needs EAS + public API), product
> edit/delete / low-stock UI, or Phase 6 hardening. Business track still owns Payme/Click
> and Yandex contracts. **ADR-007 accepted.**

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
   *Amended 2026-07-11 (owner):* self-serve **onboarding** (registration + connect-your-own
   Telegram) moves forward into M5 to enable multi-seller testing on staging; **billing**
   remains deferred post-MVP.

---

## Phase 0 — Foundations & Agent Ops (Week 1–2)

**Goal:** A repository where AI agents can work productively and safely.

### Engineering deliverables

- [x] Monorepo scaffold (Bun workspaces): `apps/api`, `apps/mobile`, `packages/db`,
      `packages/shared` (see [ARCHITECTURE.md](./ARCHITECTURE.md)). *(M0)*
- [x] `CLAUDE.md` / agent instruction files: coding standards, commit conventions,
      test requirements, "definition of done" per task type. *(M0)*
- [x] Local dev environment: `docker-compose` with PostgreSQL 16 + Redis (+ MinIO); seed
      scripts. *(M0)*
- [x] CI pipeline (GitHub Actions): typecheck, lint (Biome), unit tests, Drizzle migration
      check on every PR. **Agents may not merge a red pipeline.** *(M0)*
- [x] Drizzle schema v0 for core entities (see [DATA-MODEL.md](./DATA-MODEL.md)) + first migration. *(M0)*
- [x] Staging environment: single VPS (or Railway/Fly.io) with HTTPS — required early because
      Telegram webhooks need a public TLS endpoint. → **closed by M5 workstream A**
      (Hetzner CX33 + Caddy + deploy-on-push; see ADR-007). Owner provisions VPS/DNS.
- [x] Secrets management convention (`.env` schema validated with a config parser at boot). *(M0)*

### Agent-ops deliverables

- [x] Orchestrator prompt/charter written and versioned in-repo (`agents/` directory). *(M0)*
- [x] Subagent role definitions (Architect, Lead Engineer, Implementers, QA, Reviewer). *(M0)*
- [ ] Task tracking convention (GitHub Issues + labels per phase; every agent task maps to an issue).
- [x] ADR process live: first ADRs recorded in [DECISIONS.md](./DECISIONS.md). *(M0)*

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

- [x] Telegram integration service: webhook receiver (Fastify route, <50ms ack, work queued
      to Redis), outbound send via Bot API. *(M1 — against the local telegram-mock; verified
      once against real Telegram during M4.1 testing)*
- [x] **Channel decision implemented** (see ADR-003 in DECISIONS.md): Telegram **Business
      connected-bot** mode so customers chat with the seller's normal account, or a dedicated
      shop bot — pilot merchant's preference decides the default. → **both modes ship
      self-serve in M5** (ingest parses both shapes since M1; connect flows shipped M5).
- [x] Conversation + Customer Profile domain: auto-create customer on first message; bind
      phone number when shared (Telegram contact share request flow). *(M1)*
- [x] Message persistence (PostgreSQL) + active-session cache (Redis). *(M1)*
- [x] Expo app v0: auth (single merchant login), conversation list, chat thread view,
      send reply. *(M1)* — **push notifications on new message (Expo Notifications) still
      open** (needs EAS setup; parked until staging exists).
- [x] Local-first layer v0: SQLite (expo-sqlite) cache of conversations/messages with a
      simple pull-sync; app opens instantly offline with last-known state. *(M1)*
- [x] Realtime channel: WebSocket (or SSE) from API to app for new-message events. *(M1 —
      WebSocket gateway)*

### Explicitly out of scope

Media-rich messages beyond photos, message editing, multi-agent seats, WhatsApp.

**Exit criteria (demo):** Real Telegram user messages the shop → notification on the seller's
phone within seconds → seller replies from SavdoOS → customer receives it.

---

## Phase 2 — Inventory & Orders (Week 5–8)

**Goal:** The seller manages stock in the app and turns a chat into a draft order.

### Scope

- [x] Product catalog: products, variants (size/color), photos (object storage —
      S3-compatible; MinIO locally), price in UZS, quantity on hand. *(M2)*
- [x] Stock ledger: every quantity change is an append-only `stock_movements` row
      (received / reserved / released / sold / adjusted) — no naked quantity updates. *(M2)*
- [x] Order lifecycle: `draft → awaiting_payment → paid → dispatched → delivered / cancelled`.
      *(M2, manual seller-driven transitions added in M2.5)*
- [x] **Draft order from chat:** in a conversation, seller taps "New order", picks SKUs;
      items become _reserved_ with a TTL (auto-release if unpaid after N hours). *(M2)*
- [x] Customer profile enrichment: delivery address capture (text + Telegram location pin →
      lat/long), lifetime order value rollup. *(M2)*
- [x] Inventory UI in Expo app: product list, quick add with photo, variant editor;
      offline-capable reads. *(M2 — low-stock indicators still open; product edit/delete
      still open, noted for a later milestone)*

**Exit criteria (demo):** Seller creates a product with photo and variants, opens a customer
chat, assembles a 2-item draft order; stock shows reserved quantities; cancelling releases them.

---

## Phase 3 — Payment Engine (Week 8–11)

**Goal:** `/invoice`-style flow: generate an official payment link in-chat; webhook confirms
payment; stock converts from reserved to sold. **This phase gates on the merchant contract
from the business track — if it slips, Phase 4 work starts in parallel.**

### Scope

- [x] Payment provider adapter interface (`PaymentProvider`): create invoice, verify webhook,
      query status — so Payme/Click/aggregator are swappable implementations. *(M3)*
- [ ] First provider implementation (whichever contract lands first; aggregator preferred —
      one contract covers both Payme and Click rails). → **MockPay adapter shipped (M3) as
      the stand-in; the real provider still gates on the business-track contract.**
- [x] Invoice generation from a draft order: one tap (or `/invoice` quick command in the
      chat composer) → billing URL posted into the Telegram chat as a button. *(M3)*
- [x] Payment webhook processing: **idempotent** (dedupe by provider transaction ID),
      signature-verified, amounts stored in **tiyin (integer)** — never floats. *(M3,
      hardened in M3.1: atomic consumer, invoice uniqueness, prod gating)*
- [x] On confirmation: order → `paid`, reservation → sale, automatic "payment received"
      message to the customer. *(M3 — seller push notification waits on Expo Notifications)*
- [x] Reconciliation view: list of invoices vs. provider status, manual re-check button. *(M3)*
- [x] Edge cases specified and tested: partial payment (reject), double webhook, payment
      after reservation expiry, refund flow (manual v1). *(M3.1 adversarial suite)*

**Quality gate:** Payment module requires an Architect-agent design doc _before_
implementation and a dedicated adversarial review pass (see AI-AGENT-SDLC §quality-gates).

**Exit criteria (demo):** Real (test-mode or 1,000-UZS live) payment completes the loop:
link in chat → customer pays → app notification → order marked paid → stock decremented.

---

## Phase 4 — Logistics: Yandex Delivery (Week 11–14)

**Goal:** One tap after payment dispatches a courier and the customer gets a tracking link.

### Scope

- [ ] Yandex Delivery (claims API) client: price estimate ("check-price"), create claim,
      accept, track, cancel. → **`CourierProvider` adapter + MockYandex shipped (M4); the
      real client gates on the Yandex corporate account (business track). Per-merchant
      Yandex credentials: deferred, see M5 notes.**
- [x] Dispatch flow: on `paid`, app shows a dispatch card — courier fee quote
      using customer geo + merchant warehouse address; seller confirms with one tap
      (**auto-dispatch without confirmation is a later opt-in**, ADR required). *(M4 —
      against MockYandex)*
- [x] Claim status polling → order status updates (`dispatched`, courier assigned,
      delivered) reflected in app + timeline. *(M4)*
- [x] Tracking link automatically sent to the customer via Telegram. *(M4)*
- [x] Failure handling: no couriers available, claim cancelled, address unresolvable →
      seller notified with retry/manual fallback. *(M4)*
- [x] Merchant settings: warehouse address(es) with geo. *(M4 — default package dimensions
      still open)*

**Exit criteria (demo):** Paid order → tap "Dispatch" → real Yandex courier quote → (sandbox
or one real delivery in Tashkent) → tracking URL lands in the customer's chat.

---

## M5 — Staging Deployment + Self-Serve SaaS Onboarding (shipped code 2026-07-11)

**Goal:** SavdoOS becomes a self-serve multi-seller platform on a public staging server:
a seller registers in the app, connects their own Telegram bot **or** their Telegram
Business account, fills their catalog, and starts selling — no manual seeding. Pulled
forward from the post-MVP backlog by owner decision (2026-07-11); **subscription billing
stays deferred**. Design record: ADR-007 (accepted).

**Code status:** Workstreams A + B complete and on `origin/main`. **Live exit criteria**
(register against `https://savdo.sjalolov.dev` …) still pending owner VPS/DNS/first deploy.

### Workstream A — Staging infrastructure (closes the Phase 0 leftover)

- [x] `apps/api/Dockerfile` (Bun 1.3.14 image) + `infra/compose.staging.yml`
      (api+workers single container, Postgres, Redis, MinIO, Caddy; one-shot migrate service).
- [x] Caddy TLS at `savdo.sjalolov.dev`; product photos proxied at `/media/*`.
- [x] Deploy-on-push: GitHub Actions → GHCR image → SSH → compose pull/migrate/up. ⚠ includes
      a small payments-routes diff (`MOCKPAY_ENABLED` flag) — owner review.
- [x] `infra/README.md` runbook: Hetzner CX33 bootstrap, ufw, server `.env`, Spaceship DNS.
      *(Live VPS + DNS remain owner ops — secrets `STAGING_*` must be set before first deploy.)*

### Workstream B — Self-serve onboarding

- [x] Credential encryption at rest (AES-256-GCM, `ENCRYPTION_KEY` env) — also closes the
      Phase 6 item "per-merchant bot tokens/credentials encrypted at rest".
- [x] ⚠ Self-serve registration: `POST /auth/register` (phone+password+shop name, no OTP
      yet — OTP seam documented), global phone uniqueness, rate limiting; RegisterScreen
      in the app.
- [x] ⚠ Own-bot connect (Mode A): paste BotFather token → validated via `getMe` → encrypted
      → per-channel webhook secret → `setWebhook`. Channel list/disconnect API + UI.
- [x] ⚠ Telegram Business connect (Mode B): platform bot + pairing flow (deep-link code →
      `/start` → `business_connection` update → channel bound to merchant); business
      message routing + outbound via `business_connection_id`.
- [x] Simulator upgrades so both connect flows are fully testable locally.

**Out of scope (deferred):** subscription billing; per-merchant Yandex delivery credentials
(schema already accommodates them via `channels.credentials_encrypted`-style blobs); SMS OTP
(needs an SMS-gateway contract — business track); product edit/delete.

**Exit criteria (demo):** On a fresh phone, register a brand-new seller against
`https://savdo.sjalolov.dev`, connect a real BotFather bot, receive a real customer message,
reply from the app, and complete a mock-paid order — zero owner involvement. Business-mode
pairing verified with a Premium account.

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
- Subscription billing (likely via Payme/Click recurring). *Self-serve merchant onboarding
  moved into M5 (2026-07-11); billing stays here.*
- Uzbek/Russian full localization of the seller app (pilot decides the default language).

---

## Timeline summary

| Phase | Focus                       | Status (2026-07-11)                         | Hard external dependency            |
| ----- | --------------------------- | ------------------------------------------- | ----------------------------------- |
| 0     | Foundations & agent ops     | ✅ done (M0); staging infra in M5           | —                                   |
| 1     | Telegram walking skeleton   | ✅ done (M1) — push notifications open      | Staging HTTPS (owner ops)           |
| 2     | Inventory & orders          | ✅ done (M2/M2.5)                           | —                                   |
| 3     | Payments                    | ✅ mock done (M3/M3.1) — real provider gated | **Payme/Click/aggregator contract** |
| 4     | Yandex Delivery             | ✅ mock done (M4) — real client gated       | **Yandex corporate account**        |
| M5    | Staging + self-serve onboarding | ✅ code on `main` — live staging pending | Domain DNS + VPS (owner)            |
| 5     | Instagram unified inbox     | not started                                 | **Meta App Review**                 |
| 6     | Pilot & hardening           | not started                                 | Pilot merchant commitment           |

**Risk register (top 5)**

| Risk                                                | Impact                      | Mitigation                                                                                  |
| --------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------- |
| Payment contract delays                             | Blocks Phase 3              | Apply in Phase 0; aggregator as fallback; build against provider sandbox + mock             |
| Meta App Review rejection                           | Blocks Instagram            | Telegram-only product is still viable; re-apply with demo video; keep IG in Phase 5 not MVP |
| Telegram Business API limits (connected-bot quirks) | Inbox fidelity              | Prototype in Phase 1 week 1; fallback = dedicated shop bot                                  |
| Agent-generated code quality drift                  | Rework, bugs in money paths | Quality gates in AI-AGENT-SDLC; owner reviews all money-path PRs                            |
| Solo-owner review bottleneck                        | Schedule slip               | Orchestrator batches decisions; small PRs; weekly cadence rituals                           |
