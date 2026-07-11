# SavdoOS — Documentation Index

**SavdoOS** is a local-first, mobile-centric CRM, order manager, and delivery automation
platform for social-commerce sellers in Uzbekistan (Telegram, Instagram, WhatsApp).

This project is built with a **fully AI-agent-driven SDLC**: the owner (Sultonali) acts as
Product Owner / Process Controller and writes no code. All implementation is performed by
a hierarchy of AI agents. See [AI-AGENT-SDLC.md](./AI-AGENT-SDLC.md).

## Documents

| Document | Purpose |
|---|---|
| [ROADMAP.md](./ROADMAP.md) | Master development roadmap: phases, milestones, deliverables, parallel business tracks |
| [AI-AGENT-SDLC.md](./AI-AGENT-SDLC.md) | The agent org chart, model assignments, per-feature workflow, quality gates |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture, tech stack decisions, monorepo layout |
| [DATA-MODEL.md](./DATA-MODEL.md) | Core relational schema (PostgreSQL + Drizzle) |
| [INTEGRATIONS.md](./INTEGRATIONS.md) | Third-party integration notes: Telegram, Payme/Click, Yandex Delivery, Instagram |
| [DECISIONS.md](./DECISIONS.md) | Architecture Decision Records (ADR log) |

## Locked-in decisions (2026-07-03)

1. **MVP channel:** Telegram first; Instagram in a later phase (Meta review runs in parallel).
2. **Backend stack:** Bun + Fastify + Drizzle ORM + PostgreSQL + Redis.
3. **Seller UI:** Expo (React Native) mobile app with local-first SQLite from the start.
4. **Delivery model:** part-time human oversight; AI agents perform 100% of implementation.

## Current development status (2026-07-11)

**Shipped on `main`:** M0–M4.1 + **M5** (staging Docker/Caddy/deploy workflow, self-serve
registration, Mode A own-bot + Mode B Telegram Business connect, credential encryption).
HEAD tip after Actions bump: see git log / [ROADMAP.md](./ROADMAP.md) status header.

**Owner checklist (live staging):** Hetzner + DNS + `/opt/savdoos/.env` + GitHub `STAGING_*`
secrets → green Deploy → `https://savdo.sjalolov.dev/health`. Runbook: [infra/README.md](../infra/README.md).

**Next code (pick one when staging is up):** Expo push (EAS), catalog edit/delete + low-stock,
Phase 6 hardening, or Phase 5 Instagram when Meta allows. Real Payme/Yandex stay business-gated.
