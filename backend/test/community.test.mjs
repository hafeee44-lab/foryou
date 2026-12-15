import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_POSTS, PERSONAS } from '../seed.mjs'
import { syntheticEngagements, buildCF, cfForUser } from '../community.mjs'

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0)
const topicsOf = Object.fromEntries(SEED_POSTS.map((p) => [p.id, p.topics]))
const topN = (scores, n) => Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, n).map(([p]) => p)
const user = (o) => ({ userId: 'tester', interests: [], liked: [], shared: [], hidden: [], recent: [], ...o })

test('synthetic engagements: deterministic, valid ids, ~80 fictional users', () => {
  const a = syntheticEngagements(SEED_POSTS, NOW)
  const b = syntheticEngagements(SEED_POSTS, NOW)
  assert.deepEqual(a, b)
  const ids = new Set(SEED_POSTS.map((p) => p.id))
  const users = new Set(a.map((e) => e.u))
  assert.ok(users.size >= 70 && users.size <= 90, `users ${users.size}`)
  for (const pid of PERSONAS.map((p) => p.userId)) assert.ok(!users.has(pid))
  for (const e of a) {
    assert.ok(ids.has(e.p))
    assert.ok([1, 1.5, -0.5, -1].includes(e.w))
    assert.ok(e.ts <= NOW && e.ts >= NOW - 24 * 3600e3)
  }
  // Ignores user-created posts.
  const withUserPost = [{ id: 'u-abc', topics: ['cricket'], likes: 9e9, ageH: 0 }, ...SEED_POSTS]
  assert.ok(!syntheticEngagements(withUserPost, NOW).some((e) => e.p.startsWith('u')))
})

test('model and recommendations are deterministic', () => {
  const run = () => {
    const m = buildCF({ posts: SEED_POSTS, engagements: syntheticEngagements(SEED_POSTS, NOW), now: NOW })
    return [m.neighbours, cfForUser(m, user({ liked: ['p013', 'p015'] }), NOW)]
  }
  assert.deepEqual(run(), run())
})

const model = buildCF({ posts: SEED_POSTS, engagements: syntheticEngagements(SEED_POSTS, NOW), now: NOW })

test('liking cricket posts surfaces cricket/fitness posts, with because → a liked post', () => {
  const liked = ['p013', 'p015']
  const { scores, because } = cfForUser(model, user({ liked }), NOW)
  const top = topN(scores, 10)
  assert.ok(top.length >= 5)
  const hits = top.filter((p) => topicsOf[p].some((t) => t === 'cricket' || t === 'fitness')).length
  assert.ok(hits >= 7, `cricket/fitness in top 10: ${hits} (${top.map((p) => topicsOf[p]).join(' | ')})`)
  assert.equal(Math.max(...Object.values(scores)), 1)
  for (const p of top) assert.ok(liked.includes(because[p]))
  for (const p of liked) assert.ok(!(p in scores))
})

test('cold start with interests [food] → food/travel-heavy scores, no because', () => {
  const { scores, because, source } = cfForUser(model, user({ interests: ['food'] }), NOW)
  assert.equal(source, 'cohort')
  const top = topN(scores, 10)
  const hits = top.filter((p) => topicsOf[p].some((t) => t === 'food' || t === 'travel')).length
  assert.ok(hits >= 7, `food/travel in top 10: ${hits}`)
  assert.deepEqual(because, {})
})

test('no seeds and no interests → empty', () => {
  assert.deepEqual(cfForUser(model, user({}), NOW), { scores: {}, because: {}, source: 'none' })
})

test('hidden posts are excluded', () => {
  const base = cfForUser(model, user({ liked: ['p013', 'p015'] }), NOW)
  const hide = topN(base.scores, 3)
  const r = cfForUser(model, user({ liked: ['p013', 'p015'], hidden: hide }), NOW)
  for (const p of hide) assert.ok(!(p in r.scores))
})

test('model engagements for the userId act as seeds; recent timestamps weight seeds', () => {
  const eng = [...syntheticEngagements(SEED_POSTS, NOW), { u: 'live1', p: 'p013', w: 1, ts: NOW }]
  const m = buildCF({ posts: SEED_POSTS, engagements: eng, now: NOW })
  assert.ok(Object.keys(cfForUser(m, user({ userId: 'live1' }), NOW).scores).length > 0)
  // Fresh cricket like + stale food like → cricket neighbours dominate.
  const r = cfForUser(model, user({
    liked: ['p013', 'p038'],
    recent: [{ type: 'like', postId: 'p013', ts: NOW - 60e3 }, { type: 'like', postId: 'p038', ts: NOW - 72 * 3600e3 }],
  }), NOW)
  assert.equal(r.because[topN(r.scores, 1)[0]], 'p013')
})

test('live engagements change neighbours; later duplicates win; user posts supported', () => {
  assert.ok(!(model.neighbours.p001 || []).some(([p]) => p === 'p050'))
  const live = []
  for (let i = 0; i < 40; i++) {
    live.push({ u: `live-${i}`, p: 'p001', w: 1, ts: NOW - i * 60e3 }, { u: `live-${i}`, p: 'p050', w: 1, ts: NOW - i * 60e3 })
  }
  const posts = [{ id: 'u-1', topics: ['ai'], author: 'x' }, ...SEED_POSTS]
  live.push({ u: 'live-0', p: 'u-1', w: 1, ts: NOW }, { u: 'live-1', p: 'u-1', w: 1, ts: NOW })
  const m = buildCF({ posts, engagements: [...syntheticEngagements(SEED_POSTS, NOW), ...live], now: NOW })
  assert.equal(m.neighbours.p001[0][0], 'p050')
  assert.ok(m.neighbours['u-1'].some(([p]) => p === 'p001'))
  // Later duplicate flips a like into a hide.
  const flip = buildCF({ posts, engagements: [...live, { u: 'live-0', p: 'p050', w: -1, ts: NOW }], now: NOW })
  assert.ok(flip.userNeg['live-0'].has('p050'))
  assert.ok(!flip.userPos['live-0'].some((x) => x.p === 'p050'))
  // Unknown post ids and malformed entries are ignored.
  const junk = buildCF({ posts, engagements: [{ u: 'a', p: 'p999', w: 1 }, null, { u: 'a', p: 'p001', w: 'x' }], now: NOW })
  assert.equal(junk.stats.engagements, 0)
})

test('performance: buildCF + 5000 live < 50 ms, cfForUser < 5 ms', () => {
  const eng = syntheticEngagements(SEED_POSTS, NOW)
  for (let i = 0; i < 5000; i++) {
    eng.push({ u: `live-${i % 400}`, p: SEED_POSTS[(i * 37) % SEED_POSTS.length].id, w: i % 7 ? 1 : -0.5, ts: NOW - i * 1000 })
  }
  buildCF({ posts: SEED_POSTS, engagements: eng, now: NOW }) // warm-up
  let t = performance.now()
  const m = buildCF({ posts: SEED_POSTS, engagements: eng, now: NOW })
  const buildMs = performance.now() - t
  t = performance.now()
  for (let i = 0; i < 100; i++) cfForUser(m, user({ userId: 'live-3', liked: ['p013', 'p015'] }), NOW)
  const userMs = (performance.now() - t) / 100
  console.log(`buildCF ${buildMs.toFixed(1)} ms, cfForUser ${userMs.toFixed(3)} ms`)
  assert.ok(buildMs < 50, `buildCF ${buildMs} ms`)
  assert.ok(userMs < 5, `cfForUser ${userMs} ms`)
})

test('negative CF: hiding a cricket post gives co-engaged cricket posts a negative score; positives unchanged by skips', () => {
  const base = user({ liked: ['p038'] })
  const r = cfForUser(model, user({ liked: ['p038'], hidden: ['p013'] }), NOW)
  const cricketNeg = Object.keys(r.negative).filter((p) => topicsOf[p]?.includes('cricket'))
  assert.ok(cricketNeg.length >= 2, `cricket negatives: ${cricketNeg}`)
  for (const p of cricketNeg) assert.ok(r.negative[p] > 0 && r.negative[p] <= 1 && r.negativeBecause[p] === 'p013')
  assert.ok(!('p013' in r.negative) && !('p013' in r.scores))
  // A skip is weaker than a hide, and negative seeds never change the positive term.
  const s = cfForUser(model, user({ liked: ['p038'], recent: [{ type: 'skip', postId: 'p013', ts: NOW - 60e3 }] }), NOW)
  assert.ok(Math.max(...Object.values(s.negative)) <= 0.5)
  assert.deepEqual(s.scores, cfForUser(model, base, NOW).scores)
  assert.equal(cfForUser(model, base, NOW).negative, undefined)
})

test('content: buildContent is deterministic, fast, and covers user-created posts', async () => {
  const { buildContent, tokenize } = await import('../community.mjs')
  assert.deepEqual(tokenize('The Cover-Drives, and a #T20 over!'), ['cover', 'drive', 't20'])
  const posts = [...SEED_POSTS, { id: 'u-new', author: 'me', text: 'Wrist roll and bat angle: the secret of every cover drive', topics: ['cricket'], tags: [] }]
  const labelled = [...SEED_POSTS, { id: 'u-img', author: 'me', text: 'Look at this', topics: ['food'], labels: ['Pizza', 'Cheese', 'Food'] }]
  assert.deepEqual(buildContent(posts), buildContent(posts))
  const c = buildContent(posts)
  assert.equal(c.neighbours['u-new'][0][0], 'p013')
  assert.ok(c.neighbours.p013.some(([p]) => p === 'u-new'))
  assert.ok(buildContent(labelled).neighbours['u-img'].length > 0)
  const big = Array.from({ length: 150 }, (_, i) => ({ ...SEED_POSTS[i % SEED_POSTS.length], id: `x${i}` }))
  buildContent(big)
  const t = performance.now()
  buildCF({ posts: big, engagements: syntheticEngagements(big, NOW), now: NOW })
  buildContent(big)
  const ms = performance.now() - t
  assert.ok(ms < 60, `buildCF + buildContent ${ms} ms`)
})

test('hybrid: a new user post with no engagement reaches cf.scores via content similarity to a liked post', async () => {
  const { buildContent } = await import('../community.mjs')
  const posts = [...SEED_POSTS, { id: 'u-new', author: 'me', text: 'Wrist roll and bat angle: the secret of every cover drive', topics: ['cricket'], tags: [] }]
  const m = buildCF({ posts, engagements: syntheticEngagements(posts, NOW), now: NOW })
  const content = buildContent(posts)
  assert.ok(!m.neighbours['u-new'])
  const u = user({ liked: ['p013'] })
  assert.ok(!('u-new' in cfForUser(m, u, NOW).scores))
  const r = cfForUser(m, u, NOW, content)
  assert.ok(r.scores['u-new'] > 0, `content score ${r.scores['u-new']}`)
  assert.equal(r.because['u-new'], 'p013')
  assert.equal(r.via['u-new'], 'content')
  // Blend is max(cf, 0.6·content): CF-driven scores never go down.
  const plain = cfForUser(m, u, NOW)
  for (const [p, s] of Object.entries(plain.scores)) assert.ok(r.scores[p] >= s)
  let t = performance.now()
  for (let i = 0; i < 100; i++) cfForUser(m, user({ liked: ['p013', 'p015'], hidden: ['p038'] }), NOW, content)
  assert.ok((performance.now() - t) / 100 < 5)
})
