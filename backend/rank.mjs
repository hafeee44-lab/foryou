// Pure ranking engine: no I/O, so it is deterministic and testable.
//
// score = Σ weight_k · signal_k − penalty
//   interest  explicit interests + implicit topic weights learned from events (decaying)
//   recency   half-life 24 h
//   creator   learned affinity for the author
//   quality   engagement rate (likes + 3·shares per view), NOT raw popularity
//   trending  topic momentum from recent platform activity, weight capped small
// Weights blend from a cold-start mix to a personal mix as confidence grows.
// Then a greedy diversity re-rank caps topics/authors and inserts exploration slots.

export const HALF_LIFE_H = 6 // learned weights fade, so the feed follows changing interests
const RECENCY_HALF_LIFE_H = 24

export const EVENT_EFFECTS = {
  like: { topic: 1.0, author: 0.8 },
  share: { topic: 1.5, author: 1.0 },
  view: { topic: 0.15, author: 0.1 }, // + dwell bonus below
  skip: { topic: -0.4, author: -0.2 },
  hide: { topic: -1.5, author: -1.0 },
}
export const EVENT_TYPES = Object.keys(EVENT_EFFECTS)

const W_COLD = { interest: 0, recency: 0.3, creator: 0, quality: 0.35, trending: 0.35 }
const W_PERSONAL = { interest: 0.55, recency: 0.16, creator: 0.12, quality: 0.07, trending: 0.10 }

export const decayed = (entry, now) =>
  entry ? entry.w * Math.pow(0.5, (now - entry.t) / (HALF_LIFE_H * 3600e3)) : 0

// Apply one event to a learned-weight map {key: {w, t}} (decay first, then add).
export function bump(map, key, delta, now) {
  const w = decayed(map[key], now) + delta
  map[key] = { w: Math.max(-5, Math.min(5, Math.round(w * 1000) / 1000)), t: now }
}

export function dwellBonus(type, dwellMs) {
  if (type !== 'view' || dwellMs == null) return 0
  if (dwellMs < 1500) return -0.1 // bounced
  if (dwellMs >= 8000) return 0.5 // actually read it
  return 0.15
}

export function topicAffinities(user, now) {
  const aff = {}
  for (const t of user.interests || []) aff[t] = (aff[t] || 0) + 0.6
  for (const [t, e] of Object.entries(user.topicW || {})) aff[t] = (aff[t] || 0) + 0.6 * Math.tanh(decayed(e, now) / 2)
  return aff
}

// 0 = brand-new user, 1 = we know them well.
export function confidence(user, now) {
  const learned = Object.values(user.topicW || {}).reduce((s, e) => s + Math.abs(decayed(e, now)), 0)
  return Math.min(1, ((user.interests || []).length * 0.35) + learned * 0.2)
}

const r4 = (x) => Math.round(x * 10000) / 10000
const ageHours = (p, now) => Math.max(0, (now - p.createdAt) / 3600e3)

export function rankFeed({ user, posts, trending, now, limit = 20, offset = 0 }) {
  const muted = new Set(user.muted || [])
  const hidden = new Set(user.hidden || [])
  const engaged = new Set([...(user.liked || []), ...(user.shared || [])])
  const seen = user.seen || {}
  const aff = topicAffinities(user, now)
  const conf = confidence(user, now)
  const W = {}
  for (const k of Object.keys(W_COLD)) W[k] = r4(W_COLD[k] * (1 - conf) + W_PERSONAL[k] * conf)

  // Bayesian prior: new posts start at a typical engagement rate instead of 0, so fresh content can surface.
  const rate = (p) => (p.likes + 3 * p.shares + 4) / (p.views + 50)
  const maxRate = Math.max(...posts.map(rate), 1e-9)

  const scored = []
  for (const p of posts) {
    if (hidden.has(p.id) || p.topics.some((t) => muted.has(t))) continue
    const affs = p.topics.map((t) => aff[t] || 0)
    const best = Math.max(...affs), worst = Math.min(...affs)
    const interest = Math.max(-1, Math.min(1.2, best + (worst < 0 ? worst : 0)))
    const ageH = ageHours(p, now)
    const recency = Math.pow(0.5, ageH / RECENCY_HALF_LIFE_H)
    const creator = Math.tanh(decayed(user.authorW?.[p.author], now) / 2)
    const quality = rate(p) / maxRate
    const trend = Math.max(...p.topics.map((t) => trending[t] || 0))
    let penalty = 0
    if (engaged.has(p.id)) penalty = 0.5
    else if (seen[p.id]) penalty = 0.35
    const parts = {
      interest: r4(W.interest * interest),
      recency: r4(W.recency * recency),
      creator: r4(W.creator * creator),
      quality: r4(W.quality * quality),
      trending: r4(W.trending * trend),
      penalty: r4(-penalty),
    }
    const score = r4(Object.values(parts).reduce((s, x) => s + x, 0))
    scored.push({ p, score, parts, raw: { interest, recency, creator, quality, trend, ageH, affBest: best } })
  }
  // Deterministic order: score, then newer, then id.
  scored.sort((a, b) => b.score - a.score || a.raw.ageH - b.raw.ageH || (a.p.id < b.p.id ? -1 : 1))

  // ── Diversity re-rank (greedy) ──
  const want = Math.min(scored.length, offset + limit)
  const out = []
  const topicCount = {}, authorCount = {}
  const remaining = [...scored]
  const personalised = conf >= 0.3
  const exploreSlots = personalised ? new Set([3, 8, 15]) : new Set()
  const strongTopics = new Set(Object.entries(aff).filter(([, v]) => v > 0.15).map(([t]) => t))
  // Narrow tastes get more room per topic; broad tastes get stricter mixing.
  const topicCap = strongTopics.size <= 1 ? 5 : strongTopics.size === 2 ? 4 : 3

  while (out.length < want && remaining.length) {
    const pos = out.length
    let pickIdx = -1, slot = 'ranked'
    if (exploreSlots.has(pos)) {
      // Best fresh, well-liked post from a topic the user has not shown interest in.
      let bestVal = -Infinity
      remaining.forEach((c, i) => {
        if (c.p.topics.some((t) => strongTopics.has(t)) || seen[c.p.id] || engaged.has(c.p.id)) return
        if (c.p.topics.some((t) => topicCount[t])) return
        const v = c.raw.quality * 0.5 + c.raw.recency * 0.3 + c.raw.trend * 0.2
        if (v > bestVal) { bestVal = v; pickIdx = i }
      })
      if (pickIdx >= 0) slot = 'explore'
    }
    if (pickIdx < 0) {
      let bestVal = -Infinity
      remaining.forEach((c, i) => {
        const t0 = c.p.topics[0]
        const tc = Math.max(...c.p.topics.map((t) => topicCount[t] || 0))
        const ac = authorCount[c.p.author] || 0
        if (pos < 10 && (tc >= topicCap || ac >= 2) && remaining.length > 1) return // hard caps in the first screen
        const v = c.score - 0.06 * tc - 0.05 * ac - (t0 && pos < 4 && tc >= 2 ? 0.05 : 0)
        if (v > bestVal) { bestVal = v; pickIdx = i }
      })
      if (pickIdx < 0) pickIdx = 0
    }
    const [c] = remaining.splice(pickIdx, 1)
    for (const t of c.p.topics) topicCount[t] = (topicCount[t] || 0) + 1
    authorCount[c.p.author] = (authorCount[c.p.author] || 0) + 1
    out.push({ ...c, slot })
  }

  const items = out.slice(offset).map((c, i) => ({
    rank: offset + i + 1,
    id: c.p.id,
    author: c.p.author,
    text: c.p.text,
    topics: c.p.topics,
    tags: c.p.tags,
    createdAt: new Date(c.p.createdAt).toISOString(),
    stats: { views: c.p.views, likes: c.p.likes, shares: c.p.shares },
    score: c.score,
    breakdown: c.parts,
    slot: c.slot,
    reasons: reasons(c, user, aff, conf, now),
    state: { liked: (user.liked || []).includes(c.p.id), shared: (user.shared || []).includes(c.p.id), seen: !!seen[c.p.id] },
  }))
  return { items, weights: W, confidence: r4(conf), affinities: aff, total: scored.length }
}

function reasons(c, user, aff, conf, now) {
  const out = []
  const { p, raw } = c
  if (c.slot === 'explore') out.push(`Exploring something new: #${p.topics[0]}`)
  const explicit = p.topics.find((t) => (user.interests || []).includes(t))
  const learned = p.topics
    .map((t) => [t, decayed(user.topicW?.[t], now)])
    .sort((a, b) => b[1] - a[1])[0]
  if (learned && learned[1] >= 0.5) out.push(`You've been engaging with #${learned[0]}`)
  else if (explicit) out.push(`You follow #${explicit}`)
  if (learned && learned[1] <= -0.5) out.push(`Ranked lower: you skipped #${learned[0]} posts`)
  if (raw.creator > 0.2) out.push(`You liked posts by @${p.author}`)
  if (raw.trend >= 0.85) out.push(`#${p.topics[0]} is trending now`)
  if (raw.ageH < 6) out.push(`Fresh: posted ${raw.ageH < 1 ? 'under an hour' : Math.floor(raw.ageH) + 'h'} ago`)
  if (raw.quality >= 0.7) out.push('High engagement rate')
  if (c.parts.penalty < 0) out.push(c.parts.penalty <= -0.5 ? "Ranked lower: you've already engaged with it" : "Ranked lower: you've seen it")
  if (!out.length) out.push(conf < 0.3 ? 'Popular across Ripple while we learn your taste' : 'Adds variety to your feed')
  return out.slice(0, 3)
}

// Trending: baseline from fresh seed engagement + live activity with a 20-minute half-life.
export function computeTrending({ posts, activity, now, topics }) {
  const raw = {}
  for (const t of topics) raw[t] = 0
  for (const p of posts) {
    const ageH = ageHours(p, now)
    if (ageH > 24) continue
    const v = Math.log1p(p.likes + 2 * p.shares) * Math.pow(0.5, ageH / 12) * 0.15
    for (const t of p.topics) raw[t] = (raw[t] || 0) + v
  }
  const live = {}
  for (const e of activity || []) {
    const age = (now - e.ts) / 60e3
    if (age > 360) continue
    const v = e.w * Math.pow(0.5, age / 20)
    live[e.k] = (live[e.k] || 0) + v
    raw[e.k] = (raw[e.k] || 0) + v
  }
  const max = Math.max(...Object.values(raw), 1e-9)
  const scores = {}
  for (const [t, v] of Object.entries(raw)) scores[t] = r4(Math.max(0, v) / max)
  return { scores, live }
}
