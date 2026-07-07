# AI-Agent-Driven SDLC — Operating Model

SavdoOS is implemented **entirely by AI agents**. The owner (Sultonali) is Product Owner and
Process Controller: he sets direction, approves plans, reviews demos, and merges — he does
not write code. This document is the operating contract for that process.

---

## 1. Agent org chart

```
                        ┌──────────────────────────┐
                        │   OWNER (human, part-time)│
                        │   Product Owner / Control  │
                        └────────────┬─────────────┘
                                     │ approves plans, ADRs, releases,
                                     │ all money-path merges
                        ┌────────────▼─────────────┐
                        │   ORCHESTRATOR AGENT       │
                        │   Fable 5 / Opus-class     │
                        │   reasoning, planning,     │
                        │   task decomposition,      │
                        │   progress control         │
                        └──────┬──────────┬─────────┘
               ┌───────────────┤          ├────────────────┐
               ▼               ▼          ▼                ▼
     ┌─────────────────┐ ┌──────────────────┐ ┌─────────────────────┐
     │ SOFTWARE         │ │ STAFF/LEAD        │ │ QA & REVIEW AGENTS   │
     │ ARCHITECT AGENT  │ │ FULL-STACK        │ │ (adversarial review, │
     │ (Fable 5 /       │ │ ENGINEER AGENT    │ │  test authoring,     │
     │  Opus 4.8)       │ │ (Fable 5/Opus 4.8)│ │  Sonnet-class)       │
     │ system design,   │ │ hard features,    │ └─────────────────────┘
     │ ADRs, schemas,   │ │ integrations,     │
     │ design review    │ │ code review of    │
     └─────────────────┘ │ execution agents  │
                          └────────┬──────────┘
                                   ▼
                    ┌──────────────────────────────┐
                    │ EXECUTION SUBAGENTS (routine) │
                    │ Sonnet 5 / Composer 2.5 /     │
                    │ Codex-class / Haiku            │
                    │ CRUD endpoints, UI screens,    │
                    │ tests, migrations, docs, chores│
                    └──────────────────────────────┘
```

## 2. Roles, models, and responsibilities

| Role | Preferred models | Owns | Never does |
|---|---|---|---|
| **Owner (human)** | — | Vision, priorities, acceptance, external accounts/contracts, production secrets, final merge on protected paths | Writing code |
| **Orchestrator** | Fable 5, Opus 4.8 | Sprint planning, decomposing phases into issues, assigning tasks to the right tier, tracking status, escalating decisions to owner, batching questions | Implementing features itself; making product decisions reserved for owner |
| **Software Architect** | Fable 5, Opus 4.8 | ADRs, data model, API contracts, integration designs (payments, Yandex, Meta), design review of risky PRs | Rubber-stamping; writing routine code |
| **Staff/Lead Full-Stack Engineer** | Fable 5, Opus 4.8 | Complex implementation (webhook pipeline, sync engine, payment adapter), reviewing execution-agent PRs, unblocking failed tasks | Merging own money-path code without second review |
| **Execution subagents** | Sonnet 5, Composer 2.5, Codex-class, Haiku (chores) | Well-specified routine tasks: CRUD, UI screens from specs, unit tests, migrations, lint fixes, documentation | Architectural choices; touching payment/webhook-verification code; expanding scope beyond the issue |
| **QA / Reviewer agents** | Sonnet 5 (review), Fable/Opus (adversarial pass on money paths) | Test plans, E2E scenarios, adversarial code review, regression checks | Approving their own fixes |

**Model routing rule of thumb:** *reasoning-heavy, ambiguous, or irreversible → frontier model
(Fable 5 / Opus 4.8); well-specified and reversible → efficient model (Sonnet 5 / Composer /
Codex); mechanical chores → Haiku.* Escalate one tier after a failed attempt, don't retry
at the same tier more than twice.

## 3. Per-feature workflow (the loop every task follows)

```
1. SPEC        Orchestrator writes/refines the issue: user story, acceptance criteria,
               out-of-scope list, task tier (routine / complex / risky).
2. DESIGN      (risky or cross-cutting only) Architect produces a short design note or ADR.
               Owner approves ADRs asynchronously.
3. IMPLEMENT   Assigned agent works on a branch; small PRs (< ~400 lines diff target);
               must include tests; must pass CI locally before PR.
4. REVIEW      Every PR reviewed by an agent one tier up (execution → Lead; Lead → Architect
               or a second frontier pass). Money-path PRs additionally get an adversarial
               review with an explicit attacker mindset (idempotency, replay, tampering).
5. QA          QA agent runs/extends the E2E scenario for the feature on staging.
6. ACCEPT      Owner sees a demo note (what to tap, expected result) and approves.
               Protected paths (payments, webhooks, auth, migrations touching money tables)
               require explicit owner merge. Everything else: Orchestrator may merge on
               green CI + approved review.
7. RECORD      Orchestrator updates the issue, changelog, and (if a decision was made) ADR log.
```

## 4. Quality gates (non-negotiable)

- **CI must be green to merge.** Typecheck, lint, unit tests, migration check. No overrides.
- **Tests are part of the task**, not a follow-up. Bug fixes must add a regression test first.
- **Protected paths** — `apps/api/src/payments/**`, webhook signature verification, auth,
  and any migration on `orders/invoices/payments/stock_movements`: two reviews (one frontier-
  model adversarial) + owner merge.
- **Money is integers.** All UZS amounts in tiyin, `bigint`. Any float in a money path is an
  automatic PR rejection.
- **Idempotency by default** for every webhook consumer and every external API call with
  side effects (idempotency keys stored, duplicates logged and dropped).
- **No secret ever enters the repo or an agent prompt log.** Agents get sandbox/test
  credentials only; production secrets live only in the deploy environment, set by owner.
- **Scope discipline.** An agent that discovers adjacent problems files an issue; it does not
  fix them in the same PR.

## 5. Cadence & ceremonies (async, owner-friendly)

| Ritual | Frequency | Format |
|---|---|---|
| Sprint plan | Weekly | Orchestrator proposes next batch of issues + decisions needed; owner approves/edits in one sitting |
| Demo digest | End of each phase milestone | Short written demo script + screenshots/video; owner runs it on staging |
| Decision queue | Continuous | Orchestrator batches non-urgent questions into a single list instead of interrupting |
| Retro / drift check | Bi-weekly | Orchestrator audits: PR sizes, review findings, reverted merges, test coverage trend; adjusts agent instructions (`CLAUDE.md`) |

## 6. Artifacts agents must maintain

- `docs/DECISIONS.md` — ADR log (numbered, dated, status: proposed/accepted/superseded).
- `docs/` specs — one short spec per integration and per risky feature, updated when behavior changes.
- `CHANGELOG.md` — human-readable, per merged PR.
- `agents/*.md` — the living role charters and coding standards (this file governs them).
- Issue tracker — the single source of truth for work status; no "invisible" work.

## 7. Failure & escalation policy

- Execution agent fails twice → escalate to Lead Engineer agent with the failure context.
- Lead agent blocked on ambiguity → Orchestrator formulates a concrete question with a
  recommended default → owner decision queue.
- Production incident (post-pilot): freeze feature merges, Lead agent drafts incident
  timeline + fix, owner approves hotfix path, retro entry added.
- If agent output quality drifts (retro signal), Orchestrator tightens specs and moves the
  affected task class one model tier up — cost is cheaper than rework.
