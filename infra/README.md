# SavdoOS staging runbook

Single Hetzner CX33 VPS running docker compose behind Caddy (ADR-007). Public hostname:
`https://savdo.sjalolov.dev`. Only Caddy publishes ports 80/443; Postgres, Redis, and MinIO
stay on the internal compose network.

## Prerequisites (owner)

1. Hetzner CX33 (or similar) — Ubuntu 24.04, IPv4.
2. DNS A record `savdo.sjalolov.dev` → VPS IP at Spaceship (or your registrar). **Must
   resolve before first `caddy` start** or Let's Encrypt ACME fails (`.dev` is HSTS-preloaded).
3. GitHub repo secrets for [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml):
   - `STAGING_HOST` — VPS IP or hostname
   - `STAGING_SSH_USER` — e.g. `root` or a deploy user with docker rights
   - `STAGING_SSH_KEY` — private ed25519 key (full PEM / OpenSSH private key body)
   - `STAGING_SSH_PORT` — optional, default `22`

## Bootstrap (once)

```bash
# on the VPS as root
apt update && apt install -y docker.io docker-compose-v2 ufw fail2ban
systemctl enable --now docker

ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

mkdir -p /opt/savdoos
# copy compose.staging.yml + Caddyfile here (deploy workflow does this on every push;
# for the first boot, scp them manually or wait for the first green deploy after secrets).
```

Create `/opt/savdoos/.env` (never commit; owner-managed). Minimum:

```bash
NODE_ENV=production
MOCKPAY_ENABLED=true

POSTGRES_PASSWORD=<strong random>
DATABASE_URL=postgres://savdo:<POSTGRES_PASSWORD>@postgres:5432/savdoos
REDIS_URL=redis://redis:6379

JWT_SECRET=<openssl rand -base64 32>
ENCRYPTION_KEY=<openssl rand -base64 32>   # must decode to 32 bytes
MOCKPAY_SIGNING_SECRET=<openssl rand -base64 32>
TELEGRAM_WEBHOOK_SECRET=<openssl rand -hex 16>  # legacy/mock fallback only

S3_ENDPOINT=http://minio:9000
S3_ACCESS_KEY=<minio user>
S3_SECRET_KEY=<minio password>
S3_BUCKET=savdoos-media
S3_PUBLIC_URL=https://savdo.sjalolov.dev/media

PUBLIC_API_URL=https://savdo.sjalolov.dev
TELEGRAM_API_BASE=https://api.telegram.org

# Mode B (Telegram Business) — BotFather bot with Business Mode enabled
PLATFORM_TELEGRAM_BOT_TOKEN=<botfather token>
PLATFORM_TELEGRAM_WEBHOOK_SECRET=<openssl rand -hex 16>
```

After DNS + `.env` are ready, push to `main` (or re-run the Deploy workflow). The workflow:

1. Builds `ghcr.io/sulton-ali/savdo-os-api:<sha>` and tags `:latest`
2. Copies `compose.staging.yml` + `Caddyfile` to `/opt/savdoos`
3. `docker compose pull api` → `run --rm migrate` → `up -d`

Health check: `curl -fsS https://savdo.sjalolov.dev/health`

## Ops profile one-shots

```bash
cd /opt/savdoos
# migrations (also run by deploy)
IMAGE_TAG=latest docker compose -f compose.staging.yml --profile ops run --rm migrate

# demo merchant seed (optional; self-serve registration is the normal path)
IMAGE_TAG=latest docker compose -f compose.staging.yml --profile ops run --rm seed
```

## Platform bot webhook (Mode B)

Once the API is healthy and `PLATFORM_TELEGRAM_*` are set:

```bash
curl -sS "https://api.telegram.org/bot${PLATFORM_TELEGRAM_BOT_TOKEN}/setWebhook" \
  -d "url=https://savdo.sjalolov.dev/webhooks/telegram/platform" \
  -d "secret_token=${PLATFORM_TELEGRAM_WEBHOOK_SECRET}" \
  -d "allowed_updates=[\"message\",\"business_connection\",\"business_message\"]"
```

Mode A bots get `setWebhook` automatically when a seller pastes their BotFather token in the app.

## Rollback

```bash
cd /opt/savdoos
# list recent tags on GHCR, then:
IMAGE_TAG=<previous-sha> docker compose -f compose.staging.yml pull api
IMAGE_TAG=<previous-sha> docker compose -f compose.staging.yml --profile ops run --rm migrate
IMAGE_TAG=<previous-sha> docker compose -f compose.staging.yml up -d
```

Schema migrations are forward-only; do not roll back past a migration that already ran
without a compensating SQL script.

## Spaceship DNS checklist

| Record | Type | Value |
|--------|------|-------|
| `savdo` (or `savdo.sjalolov.dev`) | A | VPS IPv4 |

No proxy/CDN in front of Caddy for the first deploy — ACME HTTP-01 needs direct reachability
on port 80.
