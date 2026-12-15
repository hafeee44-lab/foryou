// Offline evaluation, "Beat the Algorithm": simulated users with a hidden taste score each ranking strategy.
// Pure and deterministic: all randomness comes from a seeded PRNG (mulberry32), no I/O, no Date.now().
//
// Protocol per simulated user (identical for every strategy):
//   cold         rank for a brand-new user, score the top 10 against the hidden taste
//   interests    reveal the user's top 1-2 true topics as explicit interests, score the top 10
//   interactive  from cold, 5 rounds of: rank top 10 → like the most relevant shown post (if grade ≥ 2)
//                and skip the least relevant; score after each round (phase value = after round 5)
//   adaptation   then the hidden taste switches to a different topic set; count rounds until ≥ 5 of
//                the top 10 are relevant (grade ≥ 2) to the new taste (cap 10)
import * as R from './rank.mjs'

const TOPICS = ['ai', 'cricket', 'gaming', 'food', 'travel', 'fitness', 'music', 'space', 'finance', 'design']
// Correlated taste cohorts (most real users like clusters of topics, not random sets).
const COHORTS = [
  ['cricket', 'fitness'], ['ai', 'space', 'design'], ['food', 'travel'], ['music', 'design'],
  ['finance', 'ai'], ['gaming', 'ai'], ['space'], ['food'], ['travel', 'music'], ['fitness'],
]
const K = 10
const ROUNDS = 5
const ADAPT_CAP = 10
const ROUND_MS = 2 * 60e3 // simulated time between interaction rounds

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hashStr = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0 }
const r4 = (x) => Math.round(x * 10000) / 10000
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0)

// ── Simulated users ──
function makeTaste(liked, rnd) {
  const taste = {}
  for (const t of TOPICS) taste[t] = liked.includes(t) ? 0.65 + rnd() * 0.35 : rnd() * 0.3
  return taste
}
function pickFavAuthors(posts, liked, rnd) {
  const pool = [...new Set(posts.filter((p) => p.topics.some((t) => liked.includes(t))).map((p) => p.author))].sort()
  const out = []
  while (out.length < 2 && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0])
  return out
}
function pickLikedTopics(rnd, exclude = []) {
  let liked
  if (rnd() < 0.7) liked = [...COHORTS[Math.floor(rnd() * COHORTS.length)]]
  else {
    const n = 1 + Math.floor(rnd() * 3), pool = [...TOPICS]
    liked = []
    while (liked.length < n) liked.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0])
  }
  liked = liked.filter((t) => !exclude.includes(t))
  if (!liked.length) {
    const pool = TOPICS.filter((t) => !exclude.includes(t))
    liked = [pool[Math.floor(rnd() * pool.length)]]
  }
  return liked
}
export function makeUsers(posts, n, seed) {
  const rnd = mulberry32(seed)
  const users = []
  for (let i = 0; i < n; i++) {
    const liked = pickLikedTopics(rnd)
    const taste = makeTaste(liked, rnd)
    const fav = pickFavAuthors(posts, liked, rnd)
    const liked2 = pickLikedTopics(rnd, liked) // taste after the mid-way shift (disjoint topics)
    users.push({
      id: `sim${String(i + 1).padStart(2, '0')}`,
      before: { liked, taste, fav },
      after: { liked: liked2, taste: makeTaste(liked2, rnd), fav: pickFavAuthors(posts, liked2, rnd) },
    })
  }
  return users
}

// Ground truth: max taste over the post's topics (+0.3 for a favourite author), graded 0-3.
export function grade(post, truth) {
  const rel = Math.max(...post.topics.map((t) => truth.taste[t] ?? 0)) + (truth.fav.includes(post.author) ? 0.3 : 0)
  return rel >= 0.9 ? 3 : rel >= 0.6 ? 2 : rel >= 0.35 ? 1 : 0
}

// ── Interaction model: mirrors the live API's event handler (swap here if the engine changes) ──
const FALLBACK_EFFECTS = { like: { topic: 1.0, author: 0.8 }, skip: { topic: -0.4, author: -0.2 } }
const fallbackBump = (map, key, delta, now) => {
  const prev = map[key] ? map[key].w * Math.pow(0.5, (now - map[key].t) / (6 * 3600e3)) : 0
  map[key] = { w: Math.max(-5, Math.min(5, prev + delta)), t: now }
}
export function applyEvent(user, post, type, now) {
  const bump = R.bump || fallbackBump
  const eff = (R.EVENT_EFFECTS || FALLBACK_EFFECTS)[type]
  if (type === 'like') { if (user.liked.includes(post.id)) return; user.liked.push(post.id) }
  for (const t of post.topics) bump(user.topicW, t, eff.topic / post.topics.length ** 0.5, now)
  bump(user.authorW, post.author, eff.author, now)
  user.seen[post.id] = now
  user.recent = [...user.recent, { type, postId: post.id, topics: post.topics, author: post.author, ts: now }].slice(-30)
}
const newUser = (userId, interests = []) => ({
  userId, interests, muted: [], topicW: {}, authorW: {}, seen: {}, hidden: [], liked: [], shared: [], recent: [],
})

// ── Strategies: each returns the top-K post ids for a user ──
function makeStrategies({ posts, rank, cfProvider, trending, seed }) {
  const byId = new Map(posts.map((p) => [p.id, p]))
  const popular = [...posts].sort((a, b) => b.likes - a.likes || (a.id < b.id ? -1 : 1))
  const newest = [...posts].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
  // Non-learning baselines still drop posts the user liked, so they do not re-show them.
  const topOf = (list, user) => list.filter((p) => !user.liked.includes(p.id)).slice(0, K).map((p) => p.id)
  const ripple = (useCf) => (user, now) => {
    let cf
    if (useCf && cfProvider) { try { cf = cfProvider(user, now) } catch { cf = undefined } }
    const r = rank({ user, posts, trending, now, limit: K, offset: 0, cf })
    return r.items.map((it) => it.id)
  }
  return {
    byId,
    strategies: {
      ripple: ripple(true),
      'ripple-no-cf': ripple(false),
      popularity: (user) => topOf(popular, user),
      recency: (user) => topOf(newest, user),
      random: (user, now) => {
        const rnd = mulberry32(seed ^ hashStr(user.userId + ':' + now))
        const a = posts.filter((p) => !user.liked.includes(p.id))
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
        return a.slice(0, K).map((p) => p.id)
      },
    },
  }
}

// ── Metrics on one top-K list ──
function scoreList(ids, byId, truth, user, allPosts) {
  const shown = ids.map((id) => byId.get(id))
  const gains = shown.map((p) => grade(p, truth))
  const dcg = gains.reduce((s, g, i) => s + (2 ** g - 1) / Math.log2(i + 2), 0)
  const ideal = allPosts.filter((p) => !user.liked.includes(p.id)).map((p) => grade(p, truth)).sort((a, b) => b - a).slice(0, K)
  const idcg = ideal.reduce((s, g, i) => s + (2 ** g - 1) / Math.log2(i + 2), 0)
  return {
    ndcg10: idcg > 0 ? dcg / idcg : 0,
    p10: gains.filter((g) => g >= 2).length / K,
    diversity: new Set(shown.flatMap((p) => p.topics)).size,
    relevant: gains.filter((g) => g >= 2).length,
    gains,
  }
}

// One interaction round: like the most relevant shown post (if grade ≥ 2), skip the least relevant.
function interact(user, ids, byId, truth, now) {
  const shown = ids.map((id) => byId.get(id))
  const g = shown.map((p) => grade(p, truth))
  let best = -1, worst = -1
  g.forEach((x, i) => { if (best < 0 || x > g[best]) best = i; if (worst < 0 || x < g[worst]) worst = i })
  if (best >= 0 && g[best] >= 2) applyEvent(user, shown[best], 'like', now)
  if (worst >= 0 && worst !== best) applyEvent(user, shown[worst], 'skip', now + 1000)
}

export function evaluate({ posts, rank, cfProvider, now, seed = 42, users: nUsers = 60, trending = {} }) {
  const t0 = performance.now()
  const sims = makeUsers(posts, nUsers, seed)
  const { byId, strategies } = makeStrategies({ posts, rank, cfProvider, trending, seed })
  const result = {}

  for (const [name, feed] of Object.entries(strategies)) {
    const shownEver = new Set()
    const phase = { cold: [], interests: [], interactive: [] }
    const curve = Array.from({ length: ROUNDS + 1 }, () => [])
    const adapt = []
    const run = (user, at) => { const ids = feed(user, at); ids.forEach((id) => shownEver.add(id)); return ids }

    for (const sim of sims) {
      // (a) cold
      phase.cold.push(scoreList(run(newUser(sim.id), now), byId, sim.before, newUser(sim.id), posts))
      // (b) explicit interests: top 1-2 true topics
      const top = Object.entries(sim.before.taste).sort((a, b) => b[1] - a[1]).slice(0, Math.min(2, sim.before.liked.length)).map(([t]) => t)
      const iu = newUser(sim.id, top)
      phase.interests.push(scoreList(run(iu, now), byId, sim.before, iu, posts))
      // (c) interactive from cold
      const u = newUser(sim.id)
      let clock = now
      let ids = run(u, clock)
      curve[0].push(scoreList(ids, byId, sim.before, u, posts).ndcg10)
      for (let r = 1; r <= ROUNDS; r++) {
        interact(u, ids, byId, sim.before, clock)
        clock += ROUND_MS
        ids = run(u, clock)
        const s = scoreList(ids, byId, sim.before, u, posts)
        curve[r].push(s.ndcg10)
        if (r === ROUNDS) phase.interactive.push(s)
      }
      // (d) adaptation: hidden taste shifts; count rounds until ≥ 5 of the top 10 match the new taste
      let rounds = 0, reached = false
      for (;;) {
        if (scoreList(ids, byId, sim.after, u, posts).relevant >= 5) { reached = true; break }
        if (rounds >= ADAPT_CAP) break
        interact(u, ids, byId, sim.after, clock)
        clock += ROUND_MS
        ids = run(u, clock)
        rounds++
      }
      adapt.push({ rounds, reached })
    }

    const agg = (list) => ({ ndcg10: r4(mean(list.map((s) => s.ndcg10))), p10: r4(mean(list.map((s) => s.p10))), diversity: r4(mean(list.map((s) => s.diversity))) })
    const byPhase = { cold: agg(phase.cold), interests: agg(phase.interests), interactive: agg(phase.interactive) }
    const ph = Object.values(byPhase)
    result[name] = {
      // Headline numbers are the mean over the three phases (cold, interests, interactive).
      ndcg10: r4(mean(ph.map((p) => p.ndcg10))),
      p10: r4(mean(ph.map((p) => p.p10))),
      diversity: r4(mean(ph.map((p) => p.diversity))),
      coverage: r4(shownEver.size / posts.length),
      adaptRounds: r4(mean(adapt.map((a) => a.rounds))), // capped at 10 when never reached
      adaptReached: r4(adapt.filter((a) => a.reached).length / adapt.length),
      byPhase,
      curve: curve.map((c) => r4(mean(c))),
    }
  }
  return { strategies: result, users: sims.length, posts: posts.length, ms: Math.round(performance.now() - t0) }
}
