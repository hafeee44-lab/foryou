import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_POSTS, TOPICS } from '../seed.mjs'
import { computeTrending } from '../rank.mjs'
import { computeTrendingV2, cappedTotal, USER_SHARE } from '../trending.mjs'

const NOW = Date.UTC(2026, 11, 15, 6, 30)
const posts = SEED_POSTS.map((p) => ({ ...p, createdAt: NOW - p.ageH * 3600e3 }))
const run = (activity) => computeTrendingV2({ posts, activity, now: NOW, topics: TOPICS })
const top = (scores) => Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0]
const baseline = run([])
// Pick the topic that is least trending without live activity, so any jump is visible.
const target = Object.entries(baseline.scores).sort((a, b) => a[1] - b[1])[0][0]

test('one user spamming 100 likes cannot make a topic trend', () => {
  const spam = Array.from({ length: 100 }, (_, i) => ({ k: target, w: 1, ts: NOW - i * 1000, u: 'spammer' }))
  const r = run(spam)
  assert.notEqual(top(r.scores), target)
  assert.ok(r.live[target] <= 1.0001, `live ${r.live[target]}`)
  // The old algorithm would have let the same spam take #1.
  const old = computeTrending({ posts, activity: spam, now: NOW, topics: TOPICS })
  assert.equal(top(old.scores), target)
})

test('25 distinct users make the topic trend', () => {
  const crowd = Array.from({ length: 25 }, (_, i) => ({ k: target, w: 2, ts: NOW - i * 1000, u: `user${i}` }))
  const r = run(crowd)
  assert.equal(top(r.scores), target)
})

test('surge-style synthetic users still make a topic #1', () => {
  const surge = Array.from({ length: 25 }, (_, i) => ({ k: 'space', w: 2, ts: NOW, u: `surge-space-${i}` }))
  assert.equal(top(run(surge).scores), 'space')
})

test('spammer plus crowd: spammer is capped at 25% of live score', () => {
  const ev = [
    ...Array.from({ length: 200 }, () => ({ k: target, w: 2, ts: NOW, u: 'spammer' })),
    ...Array.from({ length: 10 }, (_, i) => ({ k: target, w: 1, ts: NOW, u: `p${i}` })),
  ]
  const L = run(ev).live[target]
  // crowd contributes 10 * sqrt(1) = 10; spammer at most 25% of the total -> L <= 10 / 0.75
  assert.ok(L <= 10 / (1 - USER_SHARE) + 1e-6, `L ${L}`)
  assert.ok(L > 10)
})

test('backwards compatible: events without u count as one anonymous user each', () => {
  const old = Array.from({ length: 25 }, () => ({ k: target, w: 2, ts: NOW }))
  const r = run(old)
  assert.equal(top(r.scores), target)
  assert.ok(Math.abs(r.live[target] - 25 * Math.sqrt(2)) < 1e-6)
})

test('same shape as computeTrending, empty activity matches it', () => {
  const a = computeTrending({ posts, activity: [], now: NOW, topics: TOPICS })
  assert.deepEqual(baseline.scores, a.scores)
  assert.deepEqual(baseline.live, {})
  assert.deepEqual(run(undefined).scores, a.scores)
})

test('ignores stale, zero-weight and malformed events', () => {
  const r = run([{ k: target, w: 5, ts: NOW - 400 * 60e3, u: 'x' }, { k: target, w: 0, ts: NOW, u: 'y' }, { w: 1, ts: NOW }])
  assert.equal(r.live[target], undefined)
})

test('cappedTotal: lone user floored, equal users uncapped', () => {
  assert.equal(cappedTotal([10]), 1)
  assert.equal(cappedTotal([1, 1, 1, 1]), 4)
  assert.equal(cappedTotal([]), 0)
})
