# Changelog

Human-readable, per merged change. Protected-path (money/auth/webhook) entries are marked ⚠
and require owner review.

## Unreleased

### Ops — M6 + M7 deployed to staging and verified (2026-07-12)
- M6 (`b76f485`) and M7 (`982e52b`…`eb4f071`) pushed; deploy-on-push completed for both.
- Verified live: new routes answer 401 unauthenticated (share-products for M6,
  `PATCH /products/:id` for M7) instead of 404; `/health` stayed 200 through the container
  swap; migration `0004` confirmed on the staging DB (variant `status` +
  `low_stock_threshold` columns, partial unique SKU index `WHERE status='active'`).
- Note: no `gh` CLI on the dev machine — deploys are verified by polling the staging
  routes directly.

### M7 — catalog: product edit/archive + low-stock indicators (2026-07-11)
- **Edit**: `PATCH /products/:id` (title/description), `PATCH /variants/:id`
  (sku/attrs/price/lowStockThreshold, 409 `sku_already_exists`), `POST
  /products/:id/variants` (add variant; initial qty via the stock ledger),
  `DELETE /products/:id/photos/:index` (removes the key from `products.photos`).
- **Archive, not delete** (`order_items`/`stock_movements` FK the variants):
  `DELETE /products/:id` archives the product **and its active variants**;
  `DELETE /variants/:id` archives one variant. Guards: 409 `has_reserved_stock`
  (open draft/awaiting-payment orders), 409 `last_active_variant`; replays are
  idempotent no-ops. New `product_variants.status` + partial unique
  `product_variants_merchant_sku_uq WHERE status='active'` (archived SKUs are
  reusable) — migration `0004_grey_maestro`.
- **Low stock**: `product_variants.low_stock_threshold` (default 2, `0` =
  disabled); `lowStock` computed server-side in the variant DTO. Mobile drops
  the hardcoded `<= 2` and shows a card-level "Kam qoldi" badge.
- **Active-only filters** added to `GET /products` variant join, draft-order
  variant lookup (`orders/service.ts`, 2-line read filter — archived variants
  can no longer be reserved), and `shareProducts` join.
- **Mobile**: Catalog tab becomes a stack; tapping a card opens the new
  ProductEditScreen (edit fields, add variant, photo add/remove, archive flows
  with destructive confirms and mapped 409 messages in Uzbek).
- Fix: sku-conflict detection walks `err.cause` — drizzle 0.44 wraps the
  PostgresError, so the old `String(err)` match silently 500'd on duplicates.
- Tests: `catalog.test.ts` (17) — edit/archive guards, partial sku index,
  ledger invariant on add-variant, tenant 404s, photo removal.
- Known issues: photo removal orphans the MinIO object (no `Storage.delete`
  yet); archive is one-way (no restore endpoint); integration tests race a
  running `bun run dev` outbound worker on the shared local stack — stop dev
  before `bun test` (an orphaned `bun run --watch` child can survive Ctrl-C;
  check `lsof -iTCP:3100`).

### M6 — chat commerce: share products / share card / mark-paid method (2026-07-11)
- **Share products into chat**: `POST /conversations/:id/share-products` (1–10 ids,
  merchant-scoped, active only) — one outbound message per product, photo + caption via new
  `MessagingChannel.sendPhoto` (Telegram `sendPhoto`; caption ≤1024, price via new shared
  `formatSom`); photoless products fall back to text. Outbound photo `messages.media_url`
  stores the object-storage key; resolved to a public URL at delivery and in the API DTO
  (inbound Telegram file_ids untouched). Chat UI: `+` attach sheet → multi-select
  `ProductPickerModal`; outbound photo bubbles render `<Image>`.
- **Share payment card**: `merchants.card_number`/`card_holder` (migration
  `0003_abandoned_thanos`, merchants only — not a protected table; plain text by design,
  the card is meant to be sent to customers). Settings "To'lov kartasi" section +
  GET/PATCH `/merchant/settings` (16-digit validation, spaces stripped).
  `POST /conversations/:id/share-card` → formatted text message; 409 `card_not_set`.
- **Manual mark-paid method**: optional `{method: cash|card_transfer|other}` body on
  `POST /orders/:id/mark-paid`, recorded in `order_events.payload` (no `payments` row —
  manual payments have no invoice) and serialized on order events; mobile method chooser
  replaces the plain confirm, Tarix timeline shows "· naqd / karta o'tkazma / boshqa".
  No payments-module or webhook code touched; empty-body callers unchanged.
- Simulator mock server stubs `sendPhoto` (outbox entries gain `photoUrl`/`caption`).
  Tests: `share.test.ts` (8 new incl. delivery branch, tenant denial, truncation),
  `mark-paid-method.test.ts`. Verified end-to-end locally (webhook → share → outbox →
  mark-paid). Known issue: inbound photo file_ids still render as "📷 Rasm" label in the
  app (no file_id→URL resolution yet); Expo UI changes not yet exercised on a device.

### Docs — STATUS.md handoff for next session (2026-07-11)
- New [docs/STATUS.md](docs/STATUS.md): what works, staging topology, smoke results, open
  gaps, next slice (Expo push), mobile Expo Go notes. Linked from docs README, ROADMAP
  header, and `CLAUDE.md`.

### Ops — M5 staging smoke verified; next = Expo push (2026-07-11)
- Live staging `https://savdo.sjalolov.dev/health` OK; compose stack healthy; LE cert issued.
- Self-serve clothing seller **Libos Boutique** registered; Mode A connected (`@test_jsa_bot`,
  webhook `…/webhooks/telegram/1035091509`); catalog (ko'ylak + shim); inbound webhook →
  inbox; draft order → MockPay paid → MockYandex `dispatched` (courier Rustam T.).
- Known gap: outbound Telegram to synthetic chat_id returns `chat not found` — confirm with
  a real phone message to `@test_jsa_bot`. Bot token was pasted in chat; rotate via BotFather
  after demo if this channel stays on staging.
- **Next engineering slice chosen:** Expo push notifications (EAS + public API).

### Tooling — CI: seed DB before tests (2026-07-11)
- GitHub Actions CI failed with `seed the database first` / missing `mock-bot-001` because
  migrate ran but seed did not. `bun run db:seed` added after migrate in
  `.github/workflows/ci.yml`.

### Docs — mark M5 shipped; handoff status for next session (2026-07-11)
- ROADMAP / docs README: M5 code on `origin/main`; owner ops = live staging; ADR-007
  **accepted**; next engineering options listed for a fresh chat.

### Tooling — bump GitHub Actions to current majors (2026-07-11)
- `actions/checkout@v7`, `docker/login-action@v4`, `docker/build-push-action@v7`,
  `docker/setup-buildx-action@v4` in CI + Deploy workflows.

### M5 — self-serve onboarding: register + Mode A/B Telegram connect (2026-07-11) ⚠ auth/webhooks
- Owner reviewed CHANGELOG and merged to `main`. AES-256-GCM credential encryption
  (`apps/api/src/crypto/credentials.ts`); `ENCRYPTION_KEY` required in production;
  per-channel `channels.webhook_secret` with constant-time verify (global
  `TELEGRAM_WEBHOOK_SECRET` remains mock/legacy fallback). Migration
  `0002_next_mattie_franklin` adds `webhook_secret`, `channel_pairings`, global
  `merchant_users.phone` uniqueness.
- ⚠ `POST /auth/register` (phone + password + shop name; OTP seam documented; Redis rate
  limit 10/h/IP) + Expo `RegisterScreen`. Protected-path: auth.
- ⚠ Mode A: `POST /channels/telegram/bot` — BotFather token → `getMe` → encrypt →
  `setWebhook` → channel row; list/disconnect API; Settings UI. Protected-path: webhooks.
- ⚠ Mode B: platform webhook `/webhooks/telegram/platform`, pairing state machine
  (`pending → started → connected`, 30-min TTL), business_message routing + outbound
  `business_connection_id`. Settings "Telegram Business ulash" + poll.
- Simulator: `--secret`, `--platform --pair-start`, `--business-connect`; mock stubs
  `getMe` / `setWebhook` / `deleteWebhook`. Tests: `crypto.test.ts`, `onboarding.test.ts`.

### M5 — staging infra complete: deploy workflow + runbook (2026-07-11)
- `.github/workflows/deploy.yml`: build → GHCR → SSH compose pull/migrate/up.
- `infra/README.md` Hetzner/Caddy/DNS/secrets runbook. Workstream A ROADMAP items checked.

### M5 — staging infra: Dockerfile, compose, Caddy, MockPay flag (2026-07-11) ⚠ payments gate
- `apps/api/Dockerfile` (oven/bun:1.3.14, repo-root context, two-stage with bun isolated
  store carried whole — root `node_modules` alone breaks workspace resolution) +
  `.dockerignore`. Image verified: builds and resolves modules in-container.
- `infra/compose.staging.yml`: api (serves HTTP + BullMQ workers in one process),
  postgres/redis/minio(+init), Caddy as the only public service (80/443); one-shot
  `migrate` and `seed` services under the `ops` profile so deploys run migrations
  explicitly and a failure halts the deploy. `docker compose config` validated.
- `infra/Caddyfile`: TLS for `savdo.sjalolov.dev`; MinIO media proxied at `/media/*`
  (`S3_PUBLIC_URL=https://savdo.sjalolov.dev/media`).
- ⚠ **MockPay gate now explicit.** New optional `MOCKPAY_ENABLED` env
  (`isMockPayEnabled()` in `config.ts`); unset preserves the old
  `NODE_ENV !== "production"` rule; staging runs `NODE_ENV=production` +
  `MOCKPAY_ENABLED=true` until a real provider ships. Tests in
  `apps/api/test/config.test.ts` (4 cases). Protected-path diff: 2 lines in
  `payments/routes.ts` — owner review.

### M5 — docs: SaaS pivot recorded, roadmap progress marked (2026-07-11)
- Owner decision: pull **self-serve merchant onboarding** forward from the post-MVP backlog
  into a new milestone **M5** (staging deployment + registration + connect-your-own
  Telegram bot / Telegram Business account). Billing and per-merchant Yandex credentials
  stay deferred.
- ROADMAP.md: current-status header added; Phase 0–4 items checked off per what actually
  shipped through M4.1 (with honest gaps noted: Expo push notifications, low-stock
  indicators, product edit/delete, real payment/Yandex providers still gated on contracts);
  new M5 section; timeline table now shows status.
- DECISIONS.md: ADR-003 **accepted** (both Telegram modes ship self-serve); new **ADR-007**
  — staging topology (Hetzner VPS + compose + Caddy + GHCR deploy-on-push), per-channel
  webhook secrets, credential encryption at rest, platform-bot Business pairing design.
- INTEGRATIONS.md §1: both self-serve connect flows documented incl. the pairing state
  machine and the platform-bot rate-limit caveat.
- `.env.example`: `ENCRYPTION_KEY`, `PLATFORM_TELEGRAM_BOT_TOKEN`,
  `PLATFORM_TELEGRAM_WEBHOOK_SECRET`, `MOCKPAY_ENABLED` documented.

### Mobile — keyboard no longer covers inputs (2026-07-09)
- On Android 16 (edge-to-edge enforced) the soft keyboard overlaid the chat composer
  and every other text input; the old RN `KeyboardAvoidingView` was a no-op on Android
  (`behavior=undefined`) with a hardcoded `keyboardVerticalOffset={90}`.
  New shared `KeyboardScreen` wrapper (pure JS, RN core `Keyboard` events +
  `measureInWindow`) pads the screen by the measured keyboard overlap — computed in
  window coordinates so headers/tab bars need no per-screen offsets. Applied to Chat,
  Login, Settings, and the Catalog product modal. `SafeAreaProvider` now wraps the app
  root; the chat list re-scrolls to the newest message via FlatList `onLayout`.
- `react-native-keyboard-controller` was tried first (native module IS bundled in
  Expo Go SDK 57) but its reanimated-driven `KeyboardAvoidingView` never moves inside
  Expo Go even though its `KeyboardEvents` fire — device-verified, then dropped along
  with the reanimated/worklets deps.
- Known issue: `bun run simulate` runs with `--cwd tools/simulator`, so the root
  `.env` is not loaded and the webhook secret falls back to the default → API
  correctly rejects with 401 when `TELEGRAM_WEBHOOK_SECRET` is customized.
  Workaround: `export $(grep TELEGRAM_WEBHOOK_SECRET .env) && bun run simulate`.

### Inbox — unread badge reliably resets when a chat is read (2026-07-09)
- `markConversationRead` now publishes a `conversation.updated` realtime event when the
  counter actually changes (guarded by `unread_count > 0`, so repeat reads stay silent
  no-ops), letting the conversation list refresh its badge without pull-to-refresh.
  Regression tests in `apps/api/test/inbox-read.test.ts` (zeroes + publishes once,
  idempotent repeat, cross-tenant no-op).
- Mobile keeps an open thread read: mark-read re-fires when an inbound message arrives
  while the chat is on screen, the local SQLite badge is zeroed optimistically
  (`clearUnreadLocal`), and the conversation list refetches on focus so the badge is
  correct immediately on back-navigation (and offline).

### Mobile — bodyless POSTs were rejected by the API (2026-07-08)
- Root cause of the "Amal bajarilmadi" failures during live-Telegram testing: the API
  client always sent `content-type: application/json`, and Fastify 400s a JSON request
  with an empty body. EVERY bodyless POST in the app was broken: send-payment-link,
  mark-paid, mark-dispatched, mark-delivered, cancel, courier quote/dispatch, invoice
  recheck, and conversation mark-as-read (silently — unread badges never cleared).
  The client now sets the JSON header only when a body is present.

### Mobile — surface real API errors in order actions (2026-07-08)
- Order action buttons (invoice / mark-paid / dispatch / cancel) showed a bare
  "Amal bajarilmadi" on any failure, hiding the HTTP status and body; alerts now
  append the technical detail. Found during live-Telegram testing when a failed
  invoice tap was undiagnosable.
- Known issue: tapping 💳 on an order that already has a pending invoice silently
  reuses it — no feedback, and the chat link is not re-sent. Needs a "havola
  allaqachon yuborilgan" state or an explicit resend.

### Tooling — simulator interactive mode fix (2026-07-08)
- `bun run simulate` interactive mode silently dropped typed messages: `bun run --filter`
  does not forward stdin to the workspace script. Root script now uses
  `bun run --cwd tools/simulator start` (stdin + `--` flag pass-through verified).
  One-shot flags (`--send`, `--location`, `--contact`) were unaffected.

### M3.1 — Payment engine hardening, protected-path review fixes (2026-07-08) ⚠ money path
Fixes from the owner's adversarial review of M3 (`ba25307`):
- ⚠ **Atomic webhook consumer.** The payment insert (txn-id idempotency claim), payment
  status downgrades, invoice update, and order transition now commit in ONE transaction
  under `FOR UPDATE` locks on the order then the invoice (same lock order as
  `cancelOrder`/`markOrderPaid`). Previously a crash between the payment insert and
  `markOrderPaid` made the retry see a "duplicate" and drop a real payment silently;
  two distinct txn ids racing on one invoice could also both end up `confirmed`.
  Now the race loser is `flagged` for refund/reconciliation. `markOrderPaidInTx`
  extracted from `markOrderPaid` so both the manual button and the webhook consumer
  share the audited paid path.
- ⚠ **Manual mark-paid cancels the open payment link.** Pending invoices are cancelled
  in the same transaction when an order is marked paid (any path); a later webhook for
  that link is flagged, and the reconciliation view no longer shows stale pending links.
- ⚠ **One open invoice per order enforced in the DB.** Partial unique index
  `invoices_order_pending_uq (order_id) WHERE status='pending'` (migration
  `0001_graceful_exiles`, self-healing for existing duplicates); concurrent
  `createInvoiceForOrder` calls now both return the winner's invoice. Pending-invoice
  lookup also carries the `merchant_id` predicate (rule 6 belt-and-braces).
- ⚠ **MockPay gated out of production.** New `NODE_ENV` config; in `production` the
  `/webhooks/mockpay` + `/mock-checkout/*` endpoints 404 and `POST /orders/:id/invoice`
  returns 503 `payment_provider_not_configured` — the mock checkout is unauthenticated
  by design and must never be reachable publicly. Manual MVP mode is unaffected.
- Regression tests (31 total now): double-payment race → exactly one `confirmed` +
  one `flagged`, stock sold once; webhook after manual mark-paid → flagged, invoice
  cancelled; concurrent invoice creation → single pending invoice.

**Known issues (release-prep, not fixed here — scope discipline):**
- Dev-default secrets (`JWT_SECRET`, `MOCKPAY_SIGNING_SECRET`, `TELEGRAM_WEBHOOK_SECRET`)
  must become required-with-no-default before any production deploy.
- `payments.provider_txn_id` is unique globally, not per provider — revisit when a second
  real provider (Payme/Click) lands, together with config-driven provider selection.
- Pre-existing lint warnings in `inbox/service.ts`, `routes/webhooks.ts`,
  `tenant-scoping.test.ts`, `LoginScreen.tsx` (unused imports/vars).

### M4 — Logistics: mock Yandex Delivery (2026-07-08)
- `CourierProvider` adapter (check-price / create / accept / info / cancel — mirrors the
  Yandex claims API) + `MockYandexProvider`: haversine-based fee (15 000 UZS + 4 000/km,
  tiyin), claim lifecycle advances per poll tick, failure simulation
  (`no_courier`, `cancel_midway`).
- Dispatch flow: quote from warehouse geo → customer's located address; order becomes
  `dispatched` only when a courier is found, so a no-courier failure leaves it `paid`
  and retryable; delivered claims complete the order via the audited transition path.
  Tracking link + courier name/phone auto-sent to the customer chat; failures drop a
  warning note into the thread.
- Delivery poller (BullMQ repeatable, 8s) — matches the production plan of polling the
  Yandex claims journal.
- Merchant settings API + Sozlamalar screen (warehouse address/geo, logout);
  mock tracking page `/mock-track/:claimId`.
- Expo order detail: courier quote card (fee + ETA confirm), delivery status/courier
  info, manual "O'zim jo'natdim" fallback.
- **QA invariant 5 automated** (`test/tenant-scoping.test.ts`): second-merchant probe —
  list endpoints empty, direct-id access 404s, unauthenticated 401s.
- ⚠ **Security fix (auth)**: the JWT preHandler previously *sent* a 401 and could not
  reliably halt Fastify's hook chain (`reply.sent` stays false until the stream ends),
  so route handlers could execute after the 401. It now throws, which deterministically
  stops the lifecycle; a global error handler maps it to a clean 401 body.
- Owner demo script: `docs/demos/phase0-4.md`.

### M3 — Payment engine, mock provider (2026-07-08) ⚠ money path — owner review required
- `PaymentProvider` adapter interface (ADR-004) + `MockPayProvider`: HMAC-SHA256-signed
  webhooks over a canonical payload string, local hosted-checkout page at
  `/mock-checkout/:invoiceId` whose Pay button fires a signed webhook back through the
  real HTTP pipeline. Swapping in Payme/Click/aggregator = new adapter, same domain code.
- ⚠ Invoice creation from an order: `amount == orders.total` enforced at creation
  (invariant 3), invoice expiry aligned with the stock-reservation TTL, payment-link
  message auto-sent to the customer chat, order → `awaiting_payment` (audited).
  Idempotent per order (pending invoice is reused).
- ⚠ Webhook processing (`/webhooks/mockpay` → BullMQ → consumer): raw event persisted
  before anything, signature verified at edge AND in the worker, `provider_txn_id`
  dedupe via unique index (invariant 2 — replay is a logged no-op), tiyin-exact amount
  check (partial payment → payment row `flagged`, order untouched), payment after
  cancellation/expiry → `flagged`. On success: invoice `paid`, order paid via the shared
  `markOrderPaid` path (reserved→sold, LTV rollup, customer notification).
- Cancelling an order now also cancels its pending invoices in the same transaction.
- Reconciliation: `GET /invoices` + `POST /invoices/:id/recheck` (queries provider
  status); Expo Buyurtmalar/Invoyslar segmented view with per-invoice re-check.
- Expo order detail: "💳 To'lov havolasini yuborish" (send payment link) alongside the
  manual mark-paid fallback.
- Adversarial tests: happy path, double webhook, partial amount, late payment after
  cancel, forged signature (5 cases, all against the real docker stack).

### M2.5 — Manual MVP mode (2026-07-07)
- ⚠ `markOrderPaid`: the single money-truth path (also used by M3 payment webhooks) —
  audited transitions through the state machine, reservation→sale conversion, customer
  lifetime-value/orders-count rollup, "✅ To'lovingiz qabul qilindi" auto-message.
  Double mark-paid is an illegal transition (tested).
- Manual `mark-dispatched` / `mark-delivered` transitions with customer notifications —
  the app is releasable as a manual-mode MVP (seller confirms card-transfer payments and
  arranges couriers themselves) before any provider contract lands.
- Expo order detail: status-driven action buttons (To'lovni qabul qildim / Jo'natdim /
  Yetkazildi) with confirmation dialogs.

### M2 — Inventory & orders (2026-07-07)
- Stock ledger: `applyStockMovement` is the single write path — append-only
  `stock_movements` row + materialized variant quantities in the same transaction, with
  row locking and under/overdraw guards. QA invariant 1 automated.
- Catalog API: products with variants (sku/attrs/price-in-tiyin), initial stock intake,
  manual stock receive/adjust, photo upload → MinIO (`minio-init` compose sidecar creates
  the public-read bucket; production swap is credentials only).
- ⚠ Orders: draft order from a conversation — snapshot items, server-computed totals,
  stock reserved with TTL; central `transitionOrder` writes `order_events` audit rows;
  cancel releases reservations exactly once (QA invariant 4 automated); repeatable
  BullMQ job auto-cancels expired reservations every 60s.
- Order creation drops a system note into the chat thread (seller-visible, not sent to
  the customer).
- Expo app: bottom tabs (Xabarlar / Katalog / Buyurtmalar); catalog screen with
  low-stock badges, product+variant creation form, photo upload via image picker;
  in-chat 🧾 button → order assembly with quantity steppers capped at available stock;
  orders screen with status chips, detail timeline, cancel.

### M1 — Walking skeleton: mock-Telegram inbox (2026-07-07)
- ⚠ Webhook receiver `/webhooks/telegram/:channelExternalId`: secret-token verification,
  raw payload persisted to `webhook_events` before processing, BullMQ enqueue, fast ack.
  Invalid signature → stored for audit + 401, never processed.
- Ingest worker: handles both `message` and `business_message` shapes (ADR-003);
  auto-creates customer + conversation on first message; contact share captures phone
  (merge-conflict-safe); location pin becomes a customer address; photo captions kept.
  Idempotent on `(conversation_id, external_message_id)` — provider retries are no-ops
  (integration-tested against the docker stack).
- Outbound pipeline: seller replies persist first, deliver through the `MessagingChannel`
  adapter with retry/backoff and a global rate limiter; `TelegramChannel` points at the
  local telegram-mock stub (swap to real Bot API = env change + token).
- ⚠ Auth: `POST /auth/login` (phone + password, argon2 verify, JWT 30d).
- Realtime: WS gateway `/ws?token=` with Redis pub/sub fan-out per merchant.
- Expo app v0 (SDK 57): login, inbox list, chat thread with live updates; expo-sqlite
  local-first cache (opens offline); server URL auto-derived from the Expo dev host.
  Remote push deferred (needs owner's Expo account) — WS + in-app badges instead.
- tools/simulator: telegram-mock Bot API stub (:3010) + interactive fake-customer CLI
  (`bun run simulate`), supports business mode, contact share, location, scripted sends.
- **API port is :3100** (3000 was taken by another local project).

### M0 — Foundations (2026-07-07)
- Monorepo scaffold: Bun workspaces (`apps/*`, `packages/*`, `tools/*`), TypeScript strict,
  Biome, `tsconfig.base.json`.
- `docker-compose.yml`: PostgreSQL 16 (host :5433), Redis (:6380), MinIO (:9100/:9101) —
  non-default host ports to avoid clashes with other local projects.
- `packages/shared`: tiyin money utils (bigint-only, float-rejecting), order-status state
  machine with audited transitions, uuid v7 `newId()`, shared closed enums, tests.
- `packages/db`: full Drizzle schema v0 per `docs/DATA-MODEL.md` (15 tables), first
  migration, idempotent seed (demo merchant, catalog with stock ledger, login
  +998901234567 / demo1234).
- Agent ops: `CLAUDE.md` hard rules, `agents/` role charters.
- `.github/workflows/ci.yml` (dormant until GitHub remote exists): lint, typecheck,
  migration-sync check, migrate, tests.
