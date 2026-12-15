import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate } from '../eval.mjs'
import { rankFeed, computeTrending } from '../rank.mjs'
import { SEED_POSTS, TOPICS } from '../seed.mjs'

const now = Date.UTC(2026, 11, 15, 6, 0, 0)
const posts = SEED_POSTS.map((p) => ({ ...p, createdAt: now - p.ageH * 3600e3 }))
const trending = computeTrending({ posts, activity: [], now, topics: TOPICS }).scores
const run = (seed = 42) => evaluate({ posts, rank: rankFeed, now, seed, trending })

test('evaluate is deterministic for the same seed', () => {
  const a = run(), b = run()
  assert.deepEqual(a.strategies, b.strategies)
  assert.equal(a.users, 60)
  assert.equal(a.posts, posts.length)
})

test('different seeds give different simulated users', () => {
  assert.notDeepEqual(run(42).strategies.ripple, run(7).strategies.ripple)
})

test('returns every strategy with metrics in range', () => {
  const { strategies } = run()
  assert.deepEqual(Object.keys(strategies), ['ripple', 'ripple-no-cf', 'popularity', 'recency', 'random'])
  for (const s of Object.values(strategies)) {
    for (const k of ['ndcg10', 'p10', 'coverage']) assert.ok(s[k] >= 0 && s[k] <= 1, k)
    assert.ok(s.diversity >= 1 && s.diversity <= 10)
    assert.ok(s.adaptRounds >= 0 && s.adaptRounds <= 10)
    for (const ph of ['cold', 'interests', 'interactive']) assert.ok(s.byPhase[ph].ndcg10 >= 0)
  }
})

test('cfProvider is passed through and a throwing provider does not break the run', () => {
  let calls = 0
  const res = evaluate({ posts, rank: rankFeed, now, trending, users: 5, cfProvider: () => { calls++; throw new Error('boom') } })
  assert.ok(calls > 0)
  assert.ok(res.strategies.ripple.ndcg10 >= 0)
})

test('finishes in under 3 s', () => {
  const t0 = performance.now()
  run()
  assert.ok(performance.now() - t0 < 3000, `took ${Math.round(performance.now() - t0)} ms`)
})
