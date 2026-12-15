import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_POSTS, PERSONAS, TOPICS } from '../seed.mjs'
import { rankFeed, computeTrending, bump, EVENT_EFFECTS } from '../rank.mjs'

const NOW = Date.UTC(2026, 11, 15, 6, 30)
const posts = SEED_POSTS.map((p) => ({ ...p, createdAt: NOW - p.ageH * 3600e3 }))
const { scores: trending } = computeTrending({ posts, activity: [], now: NOW, topics: TOPICS })
const byId = new Map(posts.map((p) => [p.id, p]))

const newUser = (userId, extra = {}) => ({
  userId, interests: [], muted: [], topicW: {}, authorW: {}, seen: {}, hidden: [], liked: [], shared: [], recent: [], ...extra,
})
const persona = (id) => newUser(id, { interests: [...PERSONAS.find((p) => p.userId === id).interests], muted: [...PERSONAS.find((p) => p.userId === id).muted] })
// Same bookkeeping as POST /events in index.mjs.
function apply(u, postId, type, ts) {
  const p = byId.get(postId)
  const list = { like: 'liked', share: 'shared', hide: 'hidden' }[type]
  if (list) u[list].push(p.id)
  for (const t of p.topics) bump(u.topicW, t, EVENT_EFFECTS[type].topic / p.topics.length ** 0.5, ts)
  bump(u.authorW, p.author, EVENT_EFFECTS[type].author, ts)
  u.seen[p.id] = ts
  u.recent.push({ type, postId: p.id, topics: p.topics, author: p.author, ts })
}
const feed = (user, opts = {}) => rankFeed({ user, posts, trending, now: NOW, limit: 10, offset: 0, ...opts })
const countTopic = (items, t, n = 10) => items.slice(0, n).filter((i) => i.topics.includes(t)).length

test('cold start is diverse and explained', () => {
  const r = feed(newUser('newbie'))
  assert.equal(r.items.length, 10)
  assert.ok(new Set(r.items.flatMap((i) => i.topics)).size >= 6)
  for (const i of r.items) {
    assert.ok(i.reasons.length >= 1 && i.reasons.length <= 3 && i.reasons.every((s) => typeof s === 'string'))
    for (const k of ['interest', 'recency', 'creator', 'quality', 'trending', 'penalty', 'social', 'negative']) assert.equal(typeof i.breakdown[k], 'number')
    assert.equal(i.slot, 'ranked')
  }
})

test('persona top 10 leans to their interests, with caps', () => {
  const r = feed(persona('ayesha'))
  const hits = r.items.flatMap((i) => i.topics).filter((t) => ['ai', 'space', 'design'].includes(t)).length
  assert.ok(hits >= 5, `hits ${hits}`)
  const authors = {}
  for (const i of r.items) authors[i.author] = (authors[i.author] || 0) + 1
  assert.ok(Object.values(authors).every((n) => n <= 2))
  for (const t of TOPICS) assert.ok(countTopic(feed(persona('bilal')).items, t) <= 3, t)
})

test('two likes in cricket lift cricket on the very next call (short-term)', () => {
  const u = newUser('st', { interests: ['finance'] })
  const before = countTopic(feed(u).items, 'cricket')
  const cricket = posts.filter((p) => p.topics.includes('cricket'))
  apply(u, cricket[0].id, 'like', NOW - 60e3)
  apply(u, cricket[1].id, 'like', NOW - 30e3)
  const r = feed(u)
  assert.ok(countTopic(r.items, 'cricket') > before, `${before} -> ${countTopic(r.items, 'cricket')}`)
  assert.ok(r.items.some((i) => i.reasons.some((s) => /You liked 2 #cricket posts/.test(s))))
  // Liked posts stay, but ranked lower.
  assert.ok(!r.items.slice(0, 3).some((i) => i.id === cricket[0].id || i.id === cricket[1].id))
  // Session signal alone (no long-term bump) also lifts the topic.
  const s = newUser('st2', { interests: ['finance'], recent: [0, 1].map((k) => ({ type: 'like', postId: cricket[k].id, topics: ['cricket'], author: cricket[k].author, ts: NOW - 60e3 })) })
  assert.ok(countTopic(feed(s).items, 'cricket') > before)
})

test('hidden post never returned; muted topic excluded', () => {
  const u = persona('ayesha')
  const top = feed(u).items[0].id
  apply(u, top, 'hide', NOW - 1000)
  u.muted = ['space']
  const r = feed(u, { limit: 200 })
  assert.ok(!r.items.some((i) => i.id === top))
  assert.ok(r.items.every((i) => !i.topics.includes('space')))
  assert.equal(r.total, posts.filter((p) => p.id !== top && !p.topics.includes('space')).length)
})

test('skip on an author suppresses them, then recovers after 24 h', () => {
  const base = persona('bilal')
  const target = feed(base).items.find((i) => i.slot === 'ranked')
  const other = posts.find((p) => p.author === target.author && p.id !== target.id)
  const skipped = persona('bilal')
  skipped.recent.push({ type: 'skip', postId: other.id, topics: other.topics, author: other.author, ts: NOW })
  const scoreOf = (u, now) => rankFeed({ user: u, posts, trending, now, limit: 200 }).items.find((i) => i.id === target.id)
  const s0 = scoreOf(skipped, NOW), b0 = scoreOf(base, NOW)
  assert.ok(s0.score < b0.score - 0.2, `${s0.score} vs ${b0.score}`)
  assert.ok(s0.rank > b0.rank)
  assert.ok(s0.reasons.some((r) => r.startsWith(`Fewer posts from @${target.author}`)))
  const later = NOW + 24 * 3600e3 + 1000
  const s1 = scoreOf(skipped, later), b1 = scoreOf(base, later)
  assert.ok(Math.abs(s1.score - b1.score) < 0.01, `${s1.score} vs ${b1.score}`)
})

test('deterministic and pagination-consistent', () => {
  const u = persona('zara')
  const a = feed(u).items.map((i) => i.id).join()
  const b = feed(structuredClone(u)).items.map((i) => i.id).join()
  assert.equal(a, b)
  const page1 = feed(u, { limit: 10, offset: 0 }).items.map((i) => i.id)
  const page2 = feed(u, { limit: 5, offset: 5 }).items.map((i) => i.id)
  assert.deepEqual(page2, page1.slice(5))
  const big = feed(u, { limit: 20, offset: 0 }).items.map((i) => i.id)
  assert.deepEqual(feed(u, { limit: 4, offset: 14 }).items.map((i) => i.id), big.slice(14, 18))
  assert.equal(feed(u, { offset: 9999 }).items.length, 0)
})

test('cf adds a social term and an honest reason', () => {
  const u = persona('omar')
  const plain = feed(u, { limit: 200 })
  const target = plain.items[20]
  const r = feed(u, { limit: 200, cf: { scores: { [target.id]: 1 }, because: { [target.id]: 'p001' } } })
  const it = r.items.find((i) => i.id === target.id)
  assert.ok(it.breakdown.social > 0)
  assert.ok(it.rank < target.rank)
  assert.ok(it.reasons.includes('Popular with people who liked posts you liked'))
  assert.ok(plain.items.every((i) => i.breakdown.social === 0))
})

test('exploration slot for personalised users, not for cold start', () => {
  const r = feed(persona('bilal'))
  const ex = r.items.filter((i) => i.slot === 'explore')
  assert.ok(ex.length >= 1)
  assert.ok(ex.every((i) => !i.topics.some((t) => ['cricket', 'fitness', 'gaming'].includes(t))))
  assert.ok(ex[0].reasons[0].startsWith('Exploring #'))
})

test('viral off-interest post stays out of a finance/ai top 5', () => {
  assert.ok(posts.find((p) => p.id === 'p086').views >= 40000)
  assert.ok(!feed(persona('omar'), { limit: 5 }).items.some((i) => i.id === 'p086'))
})

test('net-negative posts rank below all positive ones', () => {
  const u = persona('sana')
  for (const p of posts.filter((x) => x.topics.includes('gaming')).slice(0, 3)) apply(u, p.id, 'skip', NOW - 1000)
  const r = feed(u, { limit: 200 })
  const firstNeg = r.items.findIndex((i) => i.score < 0)
  if (firstNeg >= 0) assert.ok(r.items.slice(firstNeg).every((i) => i.score < 0))
})

test('fresh post in a followed topic surfaces', () => {
  const fresh = { id: 'n1', author: 'qa_bot', text: 'rocket launch', topics: ['space'], tags: [], createdAt: NOW - 5000, views: 0, likes: 0, shares: 0 }
  const u = newUser('fresh', { interests: ['space'] })
  const r = rankFeed({ user: u, posts: [...posts, fresh], trending, now: NOW, limit: 10 })
  assert.ok(r.items.some((i) => i.id === 'n1'))
})

test('negative CF: hiding a cricket post lowers other cricket posts and explains why', async () => {
  const { syntheticEngagements, buildCF, cfForUser } = await import('../community.mjs')
  const model = buildCF({ posts, engagements: syntheticEngagements(posts, NOW), now: NOW })
  const u = newUser('neg', { interests: ['cricket', 'food'], liked: ['p038'] })
  const before = rankFeed({ user: u, posts, trending, now: NOW, limit: 120, cf: cfForUser(model, u, NOW) })
  const hidden = { ...u, hidden: ['p013'] }
  const cf = cfForUser(model, hidden, NOW)
  const after = rankFeed({ user: hidden, posts, trending, now: NOW, limit: 120, cf })
  const negCricket = Object.keys(cf.negative).filter((p) => byId.get(p)?.topics.includes('cricket'))
  assert.ok(negCricket.length >= 2)
  assert.ok(!after.items.some((i) => i.id === 'p013'))
  const rankOf = (r, id) => r.items.find((i) => i.id === id)
  let lowered = 0
  for (const p of negCricket) {
    const a = rankOf(before, p), b = rankOf(after, p)
    assert.ok(b.breakdown.negative < a.breakdown.negative, `${p} negative ${a.breakdown.negative} → ${b.breakdown.negative}`)
    assert.ok(b.score < a.score)
    if (b.rank > a.rank) lowered++
  }
  assert.ok(lowered >= 1, 'at least one similar cricket post drops in rank')
  const strongest = negCricket.sort((x, y) => cf.negative[y] - cf.negative[x])[0]
  assert.ok(rankOf(after, strongest).reasons.some((r) => r.includes('similar to a post you hid')))
})
