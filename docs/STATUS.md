# SavdoOS — Current Status

> **As of 2026-07-12.** Read this first in a new agent session, then
> [ROADMAP.md](./ROADMAP.md) / [ARCHITECTURE.md](./ARCHITECTURE.md) as needed.
> Ops runbook: [infra/README.md](../infra/README.md).

---

## Verdict

**M6 + M7 are live on staging.** Everything through M7 (catalog edit/archive + low-stock)
is on `origin/main` and deployed. Both deploys verified against the live server
(2026-07-11/12): new routes answer 401 unauthenticated (not 404), health stayed OK through
the swap, and migration `0004` (variant `status`, `low_stock_threshold`, partial unique SKU
index) is applied on the staging database.

**Next engineering slice:** Expo push notifications (EAS project + device tokens + API send
on new message / payment). Staging HTTPS was the blocker; it is gone.

---

## What works

| Area | Status |
|------|--------|
| Local stack (`docker compose` + `bun run dev`) | Works (mock Telegram / MockPay / MockYandex) |
| CI (typecheck, lint, tests, migrate+seed) | On `main` |
| Staging health | `GET https://savdo.sjalolov.dev/health` → `{ ok, service: savdoos-api }` |
| Staging TLS | Caddy + Let's Encrypt for `savdo.sjalolov.dev` |
| Deploy | Push to `main` → [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) |
| Self-serve register | `POST /auth/register` + Expo `RegisterScreen` |
| Mode A (own bot) | API + Settings UI; smoke-connected `@test_jsa_bot` |
| Mode B (Business) | API + Settings pairing UI; needs Premium account to verify live |
| Inbox / reply | Inbound webhook → conversation; outbound works for real chats |
| Catalog / stock ledger | Create/edit/archive products + variants; stock movements; low-stock flags — live on staging (M7) |
| Chat commerce (M6) | Share products/card into chat; mark-paid method — live on staging |
| Orders | Draft → invoice → paid → dispatched (mocks) |
| MockPay on staging | `NODE_ENV=production` + `MOCKPAY_ENABLED=true` |
| Credential encryption | AES-256-GCM; `ENCRYPTION_KEY` set on VPS |

---

## Staging topology (ADR-007)

- **Host:** Hetzner VPS (`savdo` SSH alias → `178.104.91.206`), `/opt/savdoos`
- **Compose:** api (+ workers), postgres, redis, minio, caddy — [`infra/compose.staging.yml`](../infra/compose.staging.yml)
- **Public URL:** `https://savdo.sjalolov.dev` (media at `/media/*`)
- **Secrets:** owner-managed `/opt/savdoos/.env`; GitHub `STAGING_HOST` / `STAGING_SSH_USER` / `STAGING_SSH_KEY`
- **Image:** `ghcr.io/sulton-ali/savdo-os-api:<sha>`

---

## Smoke check (2026-07-11)

Performed against live staging (not only local mocks):

1. Health + compose `ps` (all healthy) + critical `.env` keys present
2. Registered clothing seller **Libos Boutique** (self-serve)
3. Connected Mode A bot `@test_jsa_bot` → webhook
   `https://savdo.sjalolov.dev/webhooks/telegram/<bot_id>`
4. Catalog: ayollar ko'ylagi + erkaklar shim
5. Injected inbound customer message + location pin → inbox
6. Draft order (ko'ylak M) → MockPay checkout → order `paid`
7. MockYandex quote + dispatch → order `dispatched`, courier assigned, tracking URL in thread

**Not fully closed:** outbound Telegram to a *synthetic* `chat_id` correctly fails
(`chat not found`). Owner should send one real message to `@test_jsa_bot` from a phone,
then reply from the app, to confirm live outbound.

---

## Mobile app notes

- Seller UI is **Expo Go + Metro** only — no EAS / store build yet (that lands with push work).
- Mode A / Mode B Settings UI shipped in M5 (`SettingsScreen`: “O'z botini ulash”).
  Phones that still show the old Settings need a Metro reload against current `main`.
- Login screen has a **Server** field. For staging use `https://savdo.sjalolov.dev`
  (default is LAN `:3100` for local dev).
- Bot connect UI: Sozlamalar → “O'z botini ulash (Mode A)” — paste BotFather token.

---

## Open gaps (do not confuse with “broken staging”)

| Gap | Notes |
|-----|--------|
| Expo push notifications | **Next slice** — needs EAS + public API |
| M6 + M7 Expo UI on a device | Code shipped; reload Metro on current `main` and walk through on a phone |
| Product photo cleanup | Removing a photo orphans the MinIO object (M7 known issue) |
| Product un-archive | Archive is one-way for now (no restore endpoint) |
| Real Payme / Click | Business-track contract |
| Real Yandex Delivery client | Business-track corporate account |
| Instagram / Phase 5 | Meta App Review |
| SMS OTP on register | Deferred; seam documented |
| Subscription billing | Deferred post-MVP |
| Per-merchant Yandex credentials | Deferred |
| Known: re-tap invoice | Silently reuses pending invoice (CHANGELOG) |
| Known: `bun run simulate` | Does not load root `.env` unless exported |

Protected-path M5 diffs (auth/register, webhooks, `MOCKPAY_ENABLED`) were owner-reviewed
and merged; see CHANGELOG ⚠ entries.

---

## Next session — start here

1. **Implement Expo push** (preferred): EAS project, register device push token with API,
   send on inbound message + payment confirmed; document owner EAS credentials in runbook
   (not in git). **Blocked on owner creating an Expo account / EAS project first** — and
   Expo Go no longer supports remote push (SDK 53+), so this slice includes the first
   EAS dev build.
2. Or pick Phase 6 hardening (observability, tenant-scoping audit, rate limiting,
   backup/restore drill) if push is blocked on EAS account setup.
3. Owner parallel: walk through M6 + M7 UI on a real phone (Metro reload against current
   `main`, Server = staging); send a real message to `@test_jsa_bot` and reply from the
   app; Payme/Click + Yandex applications; rotate any bot token that was pasted into chat.

Do **not** start Instagram until Meta progress exists.

Dev gotcha: stop `bun run dev` before `bun test` — its outbound worker races the
integration tests on the shared local stack (an orphaned `bun run --watch` child can
survive Ctrl-C; check `lsof -iTCP:3100`).

---

## Quick commands

```bash
# local
docker compose up -d
bun install && bun run db:migrate && bun run db:seed
bun run dev          # API + workers + telegram-mock
bun run simulate     # fake customer CLI

# staging checks
curl -fsS https://savdo.sjalolov.dev/health
ssh savdo 'cd /opt/savdoos && docker compose -f compose.staging.yml ps'

# mobile against staging
cd apps/mobile && bun start
# Login → Server: https://savdo.sjalolov.dev
```

Demo merchant (local seed only): `+998901234567` / `demo1234`.
Staging Libos Boutique was created during smoke — use register or the owner’s saved login;
do not commit passwords or bot tokens.