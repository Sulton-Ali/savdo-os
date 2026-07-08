# Demo script — Phases 0–4 (everything mockable, local)

What to tap and what you should see. ~10 minutes on your phone via Expo Go.
All external services are mocks (see CHANGELOG): swapping in real Telegram/Payme/Yandex
is credentials + adapter selection, not new domain code.

## 0. Start the stack (one time)

```bash
docker compose up -d          # postgres :5433, redis :6380, minio :9100
bun install
bun run db:migrate && bun run db:seed
bun run dev                   # API :3100 + telegram-mock :3010
```

In a second terminal:

```bash
cd apps/mobile && bunx expo start
```

Install **Expo Go** on your phone (App Store / Play Market), join the same Wi-Fi as this
computer, scan the QR code.

## 1. Login

- Phone: `+998901234567` · Password: `demo1234`
- The server address is pre-filled from the Expo host; only change it if login fails.

## 2. Live inbox (Phase 1)

In a third terminal, become a fake customer:

```bash
bun run simulate                       # interactive chat as "Aziza"
```

- Type `Salom! Sumka bormi?` → within ~2s the conversation appears in **Xabarlar** with
  an unread badge.
- Open it, reply from the phone → the reply prints in the simulator terminal.
- Try `bun run simulate -- --business --name Bekzod --chat 2002` — the Telegram-Business
  update shape flows through the same pipeline (ADR-003).
- Location pin: `bun run simulate -- --chat 2002 --location 41.311,69.279`
  (needed later for courier dispatch).

## 3. Catalog & stock (Phase 2)

- **Katalog** tab: seeded products with stock counts; red = low stock.
- Tap ＋, create a product with a variant (price in UZS, initial quantity).
- Tap the 📷 placeholder to attach a photo (stored in MinIO).

## 4. Order from chat (Phase 2)

- Open a conversation → 🧾 (top right) → set quantities → **Buyurtma yaratish**.
- Katalog now shows `(+N band)` — reserved stock. Cancelling releases it; unpaid
  reservations auto-release after 24h.

## 5. Payment (Phase 3 — mock provider)

- **Buyurtmalar** → open the draft order → **💳 To'lov havolasini yuborish**.
- The customer (simulator) receives a checkout link. Open it in your browser →
  **To'lash** → within ~2s the phone shows the order as _To'landi_, the customer gets
  "✅ To'lovingiz qabul qilindi", stock converts from reserved to sold.
- Try the "[test] Noto'g'ri summa" button on a fresh invoice instead: payment gets
  **flagged**, the order stays unpaid (reconciliation catches tampered/partial amounts).
- **Invoyslar** segment lists invoices; "Tekshirish ↻" queries the provider's status.
- Manual mode also works: **✅ To'lovni qo'lda qabul qildim** (for card-transfer sellers).

## 6. Delivery (Phase 4 — mock Yandex)

- Ensure the customer sent a location pin (step 2) and Sozlamalar has warehouse geo
  (seeded).
- On a _To'landi_ order → **🚚 Kuryer chaqirish** → fee quote (distance-based) →
  confirm.
- Watch the delivery advance every ~8s: courier found (customer gets the tracking
  link — open it, the page self-refreshes) → picked up → **Yetkazildi**, with the
  thank-you message in the customer chat. Every hop is in the order's Tarix timeline.
- Failure drill: dispatch with `{"simulate":"no_courier"}` via curl, or just note that a
  failed claim returns the order to a retryable _To'landi_ state with a warning note in
  the chat thread. **📦 O'zim jo'natdim** is the manual fallback.

## What is real vs. mock

| Real (production code paths)              | Mock (swapped at go-live)                          |
| ----------------------------------------- | -------------------------------------------------- |
| Webhook audit, idempotency, signatures    | telegram-mock stub instead of api.telegram.org     |
| Stock ledger, state machine, audit events | MockPay checkout instead of Payme/Click/aggregator |
| Money in bigint tiyin end to end          | MockYandex claims instead of Yandex Delivery B2B   |
| WS realtime, SQLite offline cache         | Remote push (needs Expo account)                   |
