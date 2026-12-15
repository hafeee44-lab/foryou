# Ripple v2: task list

## Phase 1 (parallel agents, stop at 11:35)
- [ ] T1 Engine v2: two-timescale interests, Wilson quality, fatigue, MMR, Thompson exploration, `social` term (`backend/rank.mjs`, `backend/test/rank.test.mjs`)
- [ ] T2 Community + item-item CF (`backend/community.mjs`, `backend/test/community.test.mjs`)
- [ ] T3 Offline eval vs popularity/recency/random baselines (`backend/eval.mjs`, `scripts/eval.mjs`)
- [ ] T4 Observability: EMF metrics, X-Ray, PITR, alarms, CloudWatch dashboard (`backend/obs.mjs`, `ops/*`)

## Checkpoint 1
- [ ] All `node --test backend/test` pass; eval table prints; file ownership respected

## Phase 2 (lead)
- [ ] T5 Integration: engagements log, CF wiring, `/eval`, `/stats`, obs wrapper, extended live tests, deploy

## Checkpoint 2
- [ ] 52+ live checks pass; UI smoke test; commit + push

## Phase 3
- [ ] T6 README v2 (ranking, eval table, ops, research credits)
- [ ] Check in with Hafi before the demo
