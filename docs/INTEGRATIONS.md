# SavdoOS — Third-Party Integrations

Working notes per provider: what we use, prerequisites, risks, and open questions the
Architect agent must verify against **current official docs before implementation**
(APIs change; this file is a starting map, not a contract).

---

## 1. Telegram (Phase 1) — primary channel

**Two integration modes — ADR-003 decides the default:**

| Mode | How it works | Pros | Cons |
|---|---|---|---|
| **A. Dedicated shop bot** | Customers write to `@ShopNameBot`; standard Bot API webhooks | Trivial setup, stable, full API | Customers must switch from the seller's personal account to a bot; changes buyer habit |
| **B. Telegram Business connected bot** | Seller has Telegram Business (Premium); connects our bot, which then receives/sends messages **in the seller's own chat** via `business_connection` updates | Zero habit change — customers keep messaging the seller directly; this matches how UZ sellers actually work | Requires seller to have Premium; newer API surface; some message types/limits differ |

**Recommendation:** build ingest to handle both update shapes from day one (same pipeline),
pilot with Mode B if the pilot merchant has Premium, fall back to Mode A otherwise.
*(Superseded 2026-07-11 by the M5 self-serve pivot: **both modes ship as self-serve connect
flows** — ADR-003 accepted, design in ADR-007. Flows below.)*

**Mode A self-serve connect (own bot):** seller creates a bot via BotFather, pastes the
token in SavdoOS Settings → validated with `getMe` (bot id becomes the channel
`external_id`) → token encrypted at rest (AES-256-GCM) → per-channel random
`secret_token` → `setWebhook` to `PUBLIC_API_URL/webhooks/telegram/<bot_id>`.
Duplicate bot (already connected to another merchant) → rejected. Disconnect calls
`deleteWebhook` and marks the channel `disconnected` (row kept — conversations reference it).

**Mode B self-serve connect (Telegram Business, platform bot):** SavdoOS runs ONE platform
bot (BotFather → Business Mode enabled). Pairing state machine
(`pending → started → connected`, 30-min expiry):
1. Seller taps "Telegram Business ulash" in the app → API issues a pairing code + deep link
   `t.me/<platformBot>?start=<code>`.
2. Seller taps the link; the platform bot receives `/start <code>` → pairing `started`,
   seller's Telegram user id recorded; bot replies with connection instructions
   (Telegram → Settings → Telegram Business → Chatbots → add the bot).
3. Seller connects the bot in their Business settings → a `business_connection` update
   arrives (matched by user id) → a `telegram_business` channel is created with
   `external_id = business_connection_id` → pairing `connected`; the app (polling) shows
   success. `is_enabled: false` later → channel `disconnected`.
Inbound `business_message` updates route to the merchant by `business_connection_id`;
outbound replies send with the **platform** token + `business_connection_id` parameter.

Key technical points:
- Webhook endpoint must be HTTPS with valid cert; `secret_token` header verification is
  **per channel** (`channels.webhook_secret`, constant-time compare; global env secret only
  as legacy/mock fallback).
- Idempotency via `update_id` + `message_id`.
- Contact capture: request phone via `KeyboardButton(request_contact)`; location pins arrive
  as `message.location` → store lat/lng directly on customer address.
- Rate limits: ~30 msg/sec global per bot, 1 msg/sec per chat — queue outbound sends.
  Note Mode B: all business traffic shares the ONE platform bot's global limit — fine for
  staging; revisit before scale (per-merchant sends are per-chat anyway).

## 2. Payments (Phase 3)

**Strategy:** integrate through the `PaymentProvider` adapter; sign whichever contract lands
first. Owner starts applications in Phase 0.

| Option | Type | Notes |
|---|---|---|
| **Payme Business (Merchant API)** | Direct | JSON-RPC style protocol (CheckPerformTransaction / CreateTransaction / PerformTransaction / CancelTransaction...); sandbox available; requires merchant agreement with Payme (legal entity + bank account) |
| **Click (SHOP API / Merchant API)** | Direct | Prepare/Complete two-phase callbacks with MD5/secret signing; separate contract |
| **Aggregators: Paymo, Atmos, Octo, Payze, Multicard** | One contract → many rails | Usually simplest: single REST API generates a checkout URL covering Payme+Click+cards (Uzcard/Humo); slightly higher fees; **preferred for MVP speed** |

Non-negotiables (enforced by quality gates):
- Verify **every** callback signature; store raw payload in `webhook_events` first.
- Idempotency on `provider_txn_id`; duplicate callbacks are logged no-ops.
- Amount check: callback amount must equal invoice amount exactly (tiyin integers).
- Invoice expiry aligned with stock-reservation TTL.
- Refunds: manual/v1 via provider dashboards; recorded in SavdoOS as a status only.

Open questions for owner (business track):
- Which legal entity / bank account will hold the merchant agreements?
- Do pilot merchants have their own merchant IDs, or does SavdoOS aggregate under one
  (marketplace model — has licensing implications in UZ; likely **each merchant signs their
  own contract** and enters credentials into SavdoOS settings — verify with provider).

## 3. Yandex Delivery / Yandex Go (Phase 4)

- Product: **Yandex Delivery B2B claims API** (same-day/express courier claims in Tashkent).
- Prereq: corporate client account in the Yandex business cabinet → OAuth token for API.
- Core endpoints (claims lifecycle): price check (`check-price`), `claims/create`,
  `claims/accept`, `claims/info` / journal for status, `claims/cancel`.
- Flow: on `paid`, build claim from warehouse (merchant settings) → customer address
  (lat/lng preferred over text); show quote to seller; on confirm, `create` + `accept`.
- Status updates: poll the claims journal (webhook availability to be verified) → map to
  internal delivery statuses; on courier assignment, capture name/phone + tracking URL and
  push to customer chat.
- Failure modes to design for: no courier found, cancellation with fee, address geocoding
  mismatch, claim stuck — all surface in-app with manual fallback ("call courier company /
  self-deliver" marks order dispatched manually).
- Later: **Uzum Tezkor** as second `CourierProvider` implementation (API availability to be
  researched at Phase 4 exit; if no public API, keep manual fallback).

## 4. Instagram Direct — Meta Graph API (Phase 5)

Prerequisites (start in Phase 1–2, owner-driven — longest external lead time):
1. Instagram **professional (business) account** for pilot merchant, linked to a Facebook Page.
2. Meta developer app + **Business verification**.
3. App Review for `instagram_manage_messages` (+ pages/webhook perms) — needs a screencast
   demo of the messaging flow, so a staging build must exist before applying.

Technical notes:
- Webhooks deliver DMs; replies via the Messaging endpoint on the Graph API.
- **24-hour rule:** free-form replies only within 24h of the user's last message; afterwards
  only tagged messages (`HUMAN_AGENT` allows 7 days, requires separate approval). UI must
  show the window countdown per conversation.
- Message types: text, image, quick replies; story replies/mentions arrive as webhooks too.
- Identity: IG-scoped user ID ≠ phone number; profile merge with Telegram identity happens
  by phone number when the customer shares it, else manual merge UI.

## 5. WhatsApp (post-MVP, parked)

Requires WhatsApp Business Platform via a BSP (Twilio, 360dialog, ...) — per-conversation
pricing, template-message approval. Highest cost + friction; revisit only if pilot merchants
demand it.

## 6. Expo push notifications (Phase 1)

- Expo Notifications + EAS; store per-device push tokens per merchant_user.
- Notification categories: new message, payment received, delivery status, low stock.
- Android channels + iOS categories set up from day one (silent data pushes for sync ticks).
