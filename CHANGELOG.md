# Changelog

Human-readable, per merged change. Protected-path (money/auth/webhook) entries are marked ⚠
and require owner review.

## Unreleased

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
