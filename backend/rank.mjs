// Pure ranking engine v2: no I/O, deterministic (seeded PRNG), testable.
//
// Pipeline (shape borrowed from xai-org/x-algorithm home-mixer and twitter/the-algorithm):
//   1. Hard filters before scoring: hidden posts, muted topics, duplicate ids
//      (XA README "pre-scoring filters"). Already-engaged posts stay, with a penalty.
//   2. Score = Σ weight_k · signal_k + penalty + negative
//      interest  explicit interests + long-term learned topic weights (6 h half-life)
//                + short-term session interest from user.recent (30 min half-life)
//      recency   half-life 24 h
//      creator   learned affinity for the author
//      quality   multi-action value model: 1.0·P(like) + 2.1·P(share), personalised and normalised
//                (XA home-mixer/params/param.rs weights; the-algorithm-ml heavy ranker), with
//                Bayesian-smoothed rates (XA home-mixer/scorers/author_cold_start.rs)
//      trending  topic momentum from platform activity, weight capped small
//      social    collaborative-filtering score ("people who liked what you liked"), optional
//      negative  −60·P(not interested) + feedback fatigue (TA FeedbackFatigueScorer.scala)
//                + out-of-network discount ×0.75 (XA vm-ranker/params.rs OonWeightFactor)
//                − 0.25·conf·cf.negative: negative collaborative filtering, similarity to posts the
//                user hid or skipped ("hide one, see fewer like it")
//      penalty   already engaged / already seen; cold-start min-engagement guardrail
//                (XA new_user_min_engagement_filter.rs)
//   3. Greedy placement with soft diversity multipliers (XA xai-value-model/scoring.rs
//      diversity_multiplier) plus hard caps in the top 10, negative-score offset (XA scoring.rs
//      offset_score), and Thompson-sampling exploration slots (XA author_cold_start.rs).
// Weights blend from a cold-start mix to a personal mix as confidence grows.

export const HALF_LIFE_H = 6 // learned weights fade, so the feed follows changing interests
const RECENCY_HALF_LIFE_H = 24
const SESSION_HALF_LIFE_MIN = 30

export const EVENT_EFFECTS = {
  like: { topic: 1.0, author: 0.8 },
  share: { topic: 1.5, author: 1.0 },
  view: { topic: 0.15, author: 0.1 }, // + dwell bonus below
  skip: { topic: -0.6, author: -0.2 },
  hide: { topic: -1.5, author: -1.0 },
}
export const EVENT_TYPES = Object.keys(EVENT_EFFECTS)

const W_COLD = { interest: 0, recency: 0.3, creator: 0, quality: 0.35, trending: 0.35, social: 0 }
// Personal mix sums to 1 with the social (CF) term; without CF its weight folds back into interest.
const W_PERSONAL = { interest: 0.46, recency: 0.13, creator: 0.10, quality: 0.08, trending: 0.08, social: 0.15 }

// Multi-action value weights (XA param.rs style): reward likes and shares, punish "not interested" hard.
const VALUE_W = { like: 1.0, share: 2.1, notInterested: -60 }
// Soft diversity (XA scoring.rs): mult = (1 − floor)·decay^k + floor
const DIV_AUTHOR = { decay: 0.5, floor: 0.25 }
const DIV_TOPIC = { decay: 0.7, floor: 0.4 }
const OON_FACTOR = 0.75
// Negative CF penalty weight in the personal mix (scaled by confidence like the other personal terms).
const W_NEG_CF = 0.25
const EXPLORE_POSITIONS = [3, 8, 15] // 0-based → ranks 4, 9, 16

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

// Long-term affinities: explicit interests + learned topic weights (unchanged semantics).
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
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// ── Seeded randomness (mulberry32) + Beta sampling via Marsaglia–Tsang gamma ──
function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619)
  return h >>> 0
}
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function normal(rng) {
  const u = Math.max(rng(), 1e-12), v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
function gamma(rng, k) {
  if (k < 1) return gamma(rng, k + 1) * Math.pow(Math.max(rng(), 1e-12), 1 / k)
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d)
  for (let i = 0; i < 100; i++) {
    let x, v
    do { x = normal(rng); v = 1 + c * x } while (v <= 0)
    v = v * v * v
    const u = rng()
    if (u < 1 - 0.0331 * x ** 4 || Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
  }
  return d
}
function beta(rng, a, b) {
  const x = gamma(rng, a), y = gamma(rng, b)
  return x / (x + y || 1)
}

// ── Short-term session signals and feedback fatigue, from user.recent ──
const SESSION_W = { like: 1, share: 1.5, skip: -2, hide: -1.5 }
function sessionSignals(user, now) {
  const topic = {}, likesRecent = {}, author = {}, authorFatigue = {}, topicFatigue = {}, posNeg = {}
  const skipsByTopic = {}
  for (const e of user.recent || []) {
    if (!e || typeof e.ts !== 'number' || e.ts > now) continue
    const ageMs = now - e.ts
    const topics = Array.isArray(e.topics) ? e.topics : []
    let w = SESSION_W[e.type]
    if (e.type === 'view') w = e.dwellMs >= 8000 ? 0.3 : 0
    if (w) {
      const d = w * Math.pow(0.5, ageMs / (SESSION_HALF_LIFE_MIN * 60e3))
      for (const t of topics) topic[t] = (topic[t] || 0) + d / Math.sqrt(topics.length || 1)
      if (e.author) author[e.author] = (author[e.author] || 0) + d
    }
    // Thompson-sampling evidence per topic (positives vs negatives within the recent window).
    for (const t of topics) {
      posNeg[t] = posNeg[t] || { pos: 0, neg: 0 }
      if (e.type === 'like' || e.type === 'share' || (e.type === 'view' && e.dwellMs >= 8000)) posNeg[t].pos++
      if (e.type === 'skip' || e.type === 'hide') posNeg[t].neg++
    }
    if ((e.type === 'like' || e.type === 'share') && ageMs <= SESSION_HALF_LIFE_MIN * 60e3) {
      for (const t of topics) {
        likesRecent[t] = likesRecent[t] || { like: 0, share: 0 }
        likesRecent[t][e.type]++
      }
    }
    // Author fatigue (TA FeedbackFatigueScorer): ×0.2 right after a skip/hide, linear back to 1.0 over 24 h.
    if ((e.type === 'skip' || e.type === 'hide') && e.author && ageMs < 24 * 3600e3) {
      const m = 0.2 + 0.8 * (ageMs / (24 * 3600e3))
      const prev = authorFatigue[e.author]
      if (!prev || m < prev.mult) authorFatigue[e.author] = { mult: m, type: e.type }
    }
    // Topic fatigue is milder: only hides (or 2+ skips) in the last 6 h, ×0.6 back to 1.0.
    if (ageMs < 6 * 3600e3) {
      for (const t of topics) {
        if (e.type === 'hide') {
          const m = 0.6 + 0.4 * (ageMs / (6 * 3600e3))
          if (!topicFatigue[t] || m < topicFatigue[t].mult) topicFatigue[t] = { mult: m, type: 'hide' }
        } else if (e.type === 'skip') {
          (skipsByTopic[t] = skipsByTopic[t] || []).push(ageMs)
        }
      }
    }
  }
  for (const [t, ages] of Object.entries(skipsByTopic)) {
    if (ages.length < 2) continue
    const newest = Math.min(...ages)
    const m = 0.6 + 0.4 * (newest / (6 * 3600e3))
    if (!topicFatigue[t] || m < topicFatigue[t].mult) topicFatigue[t] = { mult: m, type: 'skip' }
  }
  const shortAff = {}
  for (const [t, s] of Object.entries(topic)) shortAff[t] = 0.8 * Math.tanh(s / 1.5) // strong enough to overtake stale long-term weights after 2–3 likes
  return { shortAff, sessionAuthor: author, likesRecent, authorFatigue, topicFatigue, posNeg }
}

export function rankFeed({ user, posts, trending = {}, now, limit = 20, offset = 0, cf }) {
  const muted = new Set(user.muted || [])
  const hidden = new Set(user.hidden || [])
  const interests = new Set(user.interests || [])
  const engaged = new Set([...(user.liked || []), ...(user.shared || [])])
  const seen = user.seen || {}
  const longAff = topicAffinities(user, now)
  const conf = confidence(user, now)
  const sess = sessionSignals(user, now)
  const aff = { ...longAff }
  for (const [t, v] of Object.entries(sess.shortAff)) aff[t] = (aff[t] || 0) + v
  const hasCF = !!(cf && cf.scores)
  const personal = hasCF ? W_PERSONAL : { ...W_PERSONAL, interest: W_PERSONAL.interest + W_PERSONAL.social, social: 0 }
  const W = {}
  for (const k of Object.keys(W_COLD)) W[k] = r4(W_COLD[k] * (1 - conf) + personal[k] * conf)
  const personalised = conf >= 0.3

  // ── 1. Hard filters (before scoring) ──
  const byId = new Set()
  const cands = []
  for (const p of posts) {
    if (!p || byId.has(p.id)) continue
    byId.add(p.id)
    if (hidden.has(p.id) || p.topics.some((t) => muted.has(t))) continue
    cands.push(p)
  }

  // Bayesian-smoothed engagement rates (XA author_cold_start.rs priors).
  const pLikeOf = (p) => (p.likes + 0.75) / (p.views + 50)
  const pShareOf = (p) => (p.shares + 0.1) / (p.views + 50)
  const sortedRates = cands.map(pLikeOf).sort((a, b) => a - b)
  const medianLike = sortedRates.length ? sortedRates[Math.floor(sortedRates.length / 2)] : 0

  // ── 2. Score ──
  const pre = cands.map((p) => {
    const affs = p.topics.map((t) => aff[t] || 0)
    const best = Math.max(...affs), worst = Math.min(...affs)
    const interest = clamp(best + (worst < 0 ? worst : 0), -1, 1.2)
    const ageH = ageHours(p, now)
    const recency = Math.pow(0.5, ageH / RECENCY_HALF_LIFE_H)
    const authorLong = decayed(user.authorW?.[p.author], now)
    const creator = Math.tanh((authorLong + (sess.sessionAuthor[p.author] || 0) * 0.5) / 2)
    const trend = Math.max(0, ...p.topics.map((t) => trending[t] || 0))
    // Personalised action probabilities.
    const f = clamp(1 + 0.5 * clamp(interest, -1, 1) + 0.3 * creator, 0.2, 2)
    const pLike = pLikeOf(p) * f
    const pShare = pShareOf(p) * f
    const negTopic = Math.max(0, ...p.topics.map((t) => Math.max(0, -decayed(user.topicW?.[t], now)) + Math.max(0, -(sess.shortAff[t] || 0)) * 2))
    const negAuthor = Math.max(0, -authorLong) + Math.max(0, -(sess.sessionAuthor[p.author] || 0))
    const pNotInterested = 0.005 * Math.tanh((negTopic + negAuthor) / 1.5)
    const valuePos = VALUE_W.like * pLike + VALUE_W.share * pShare
    return { p, interest, recency, creator, trend, ageH, authorLong, pLike, pShare, pNotInterested, valuePos, best }
  })
  const maxValue = Math.max(1e-9, ...pre.map((c) => c.valuePos))

  const scored = pre.map((c) => {
    const { p } = c
    const quality = c.valuePos / maxValue
    const social = hasCF ? clamp(Number(cf.scores[p.id]) || 0, 0, 1) : 0
    const negCF = hasCF ? clamp(Number(cf.negative?.[p.id]) || 0, 0, 1) : 0
    const parts = {
      interest: W.interest * c.interest,
      recency: W.recency * c.recency,
      creator: W.creator * c.creator,
      quality: W.quality * quality,
      trending: W.trending * c.trend,
      social: W.social * social,
    }
    const positive = Object.values(parts).reduce((s, x) => s + Math.max(0, x), 0)
    // Multipliers on the positive part: feedback fatigue and out-of-network discount.
    const aFat = sess.authorFatigue[p.author]
    const tFat = p.topics.map((t) => [t, sess.topicFatigue[t]]).filter(([, v]) => v).sort((a, b) => a[1].mult - b[1].mult)[0]
    let mult = 1
    if (aFat) mult *= aFat.mult
    if (tFat) mult *= tFat[1].mult
    const inNetwork = p.topics.some((t) => interests.has(t) || decayed(user.topicW?.[t], now) > 0 || (sess.shortAff[t] || 0) > 0) ||
      c.authorLong > 0 || (sess.sessionAuthor[p.author] || 0) > 0
    const oon = personalised && !inNetwork
    if (oon) mult *= OON_FACTOR
    const negCFPart = W_NEG_CF * conf * negCF
    const negative = -(1 - mult) * positive + VALUE_W.notInterested * c.pNotInterested - negCFPart
    let penalty = 0
    if (engaged.has(p.id)) penalty = 0.5
    else if (seen[p.id]) penalty = 0.35
    const guardBelow = !personalised && pLikeOf(p) < medianLike
    if (guardBelow) penalty += 0.1
    const breakdown = {
      interest: r4(parts.interest), recency: r4(parts.recency), creator: r4(parts.creator), quality: r4(parts.quality),
      trending: r4(parts.trending), penalty: r4(-penalty), social: r4(parts.social), negative: r4(negative),
    }
    const score = r4(Object.values(breakdown).reduce((s, x) => s + x, 0))
    return {
      p, score, parts: breakdown,
      raw: { interest: c.interest, recency: c.recency, creator: c.creator, quality, trend: c.trend, ageH: c.ageH, social, affBest: c.best, negCF, negCFPart },
      aFat, tFat, oon, guardBelow,
    }
  })
  // Deterministic base order: score, then newer, then id.
  scored.sort((a, b) => b.score - a.score || a.raw.ageH - b.raw.ageH || (a.p.id < b.p.id ? -1 : 1))

  // ── 3. Exploration samples (Thompson sampling), drawn up front in a fixed order so pages agree ──
  // Seed: userId + hour. (Offset is deliberately NOT in the seed: page 2 must equal items 6–10 of page 1.)
  const rng = mulberry32(hashStr(`${user.userId || 'guest'}|${Math.floor(now / 3600e3)}`))
  // Strong = close to the user's current top topic, so old tastes stop counting once a new one dominates.
  const maxAff = Math.max(0, ...Object.values(aff))
  const strongTopics = new Set(Object.entries(aff).filter(([, v]) => v > Math.max(0.15, 0.6 * maxAff)).map(([t]) => t))
  const topicList = [...new Set(scored.flatMap((c) => c.p.topics))].sort()
  const byIdSorted = [...scored].sort((a, b) => (a.p.id < b.p.id ? -1 : 1))
  const exploreDraws = personalised ? EXPLORE_POSITIONS.map(() => {
    const theta = {}
    for (const t of topicList) {
      const e = sess.posNeg[t] || { pos: 0, neg: 0 }
      theta[t] = beta(rng, 1 + e.pos, 1 + e.neg)
    }
    const phi = {}
    for (const c of byIdSorted) {
      const likes = Math.min(c.p.likes, c.p.views)
      phi[c.p.id] = beta(rng, 0.75 + likes, 49.25 + Math.max(0, c.p.views - likes))
    }
    return { theta, phi }
  }) : []

  // ── 4. Greedy placement with soft diversity, hard caps in the top 10, negative offset ──
  const want = Math.min(scored.length, offset + limit)
  const out = []
  const topicCount = {}, authorCount = {}
  const remaining = [...scored]
  const topicCap = strongTopics.size <= 1 ? 5 : strongTopics.size === 2 ? 4 : 3
  const divMult = (k, d) => (1 - d.floor) * Math.pow(d.decay, k) + d.floor

  while (out.length < want && remaining.length) {
    const pos = out.length
    let pickIdx = -1, slot = 'ranked', exploreTopic = null
    const ei = EXPLORE_POSITIONS.indexOf(pos)
    if (personalised && ei >= 0) {
      const { theta, phi } = exploreDraws[ei]
      let bestVal = -Infinity
      remaining.forEach((c, i) => {
        // Every non-muted topic is a candidate (skipped ones too, via their Beta), except the user's
        // explicit interests and topics already on screen: exploration must be able to re-learn.
        if (c.p.topics.some((t) => interests.has(t) || topicCount[t]) || seen[c.p.id] || engaged.has(c.p.id)) return
        if ((authorCount[c.p.author] || 0) >= 2 || c.aFat) return
        const th = Math.max(...c.p.topics.map((t) => theta[t] ?? 0.5))
        const v = th * phi[c.p.id]
        if (v > bestVal) { bestVal = v; pickIdx = i; exploreTopic = c.p.topics.reduce((a, t) => ((theta[t] ?? 0) > (theta[a] ?? 0) ? t : a), c.p.topics[0]) }
      })
      if (pickIdx >= 0) slot = 'explore'
    }
    if (pickIdx < 0) {
      let bestVal = -Infinity
      const pickBest = (enforceCaps) => {
        remaining.forEach((c, i) => {
          const tc = Math.max(0, ...c.p.topics.map((t) => topicCount[t] || 0))
          const ac = authorCount[c.p.author] || 0
          if (enforceCaps && pos < 10 && (tc >= topicCap || ac >= 2)) return // safety caps on the first screen
          const m = divMult(ac, DIV_AUTHOR) * divMult(tc, DIV_TOPIC)
          // Negative-score offset: every net-negative post sits below every positive one, order kept.
          const v = c.score >= 0 ? c.score * m : c.score / m - 1000
          if (v > bestVal) { bestVal = v; pickIdx = i }
        })
      }
      pickBest(true)
      if (pickIdx < 0) pickBest(false)
    }
    const [c] = remaining.splice(pickIdx, 1)
    for (const t of c.p.topics) topicCount[t] = (topicCount[t] || 0) + 1
    authorCount[c.p.author] = (authorCount[c.p.author] || 0) + 1
    out.push({ ...c, slot, exploreTopic })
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
    factors: Object.entries(c.parts).filter(([, v]) => v !== 0)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || (a[0] < b[0] ? -1 : 1))
      .map(([factor, contribution]) => ({ factor, contribution })),
    slot: c.slot,
    reasons: reasons(c, user, conf, now, sess, cf),
    state: { liked: (user.liked || []).includes(c.p.id), shared: (user.shared || []).includes(c.p.id), seen: !!seen[c.p.id] },
  }))
  return { items, weights: W, confidence: r4(conf), affinities: Object.fromEntries(Object.entries(aff).map(([k, v]) => [k, r4(v)])), total: scored.length }
}

function reasons(c, user, conf, now, sess, cf) {
  const out = []
  const { p, raw } = c
  if (c.slot === 'explore') out.push(`Exploring #${c.exploreTopic || p.topics[0]}`)
  if (c.parts.penalty <= -0.35) out.push(c.parts.penalty <= -0.5 ? "Ranked lower: you've already engaged with it" : "Ranked lower: you've seen it")
  if (c.aFat) out.push(`Fewer posts from @${p.author} for a while: you ${c.aFat.type === 'hide' ? 'hid' : 'skipped'} one`)
  else if (c.tFat) out.push(`Fewer #${c.tFat[0]} posts for a while: you ${c.tFat[1].type === 'hide' ? 'hid one' : 'skipped a few'}`)
  if (raw.negCFPart >= 0.03) {
    const src = cf?.negativeBecause?.[p.id]
    out.push((user.hidden || []).includes(src) ? 'Ranked lower: similar to a post you hid' : 'Ranked lower: similar to posts you skipped')
  }
  const hot = p.topics.map((t) => [t, sess.likesRecent[t]]).filter(([, v]) => v)
    .sort((a, b) => (b[1].like + b[1].share) - (a[1].like + a[1].share))[0]
  if (hot) {
    const n = hot[1].like + hot[1].share
    const verb = hot[1].share > hot[1].like ? 'shared' : 'liked'
    out.push(`You ${verb} ${n} #${hot[0]} post${n > 1 ? 's' : ''} in the last few minutes`)
  }
  if (raw.social > 0.05 && cf?.because?.[p.id]) {
    out.push(cf.via?.[p.id] === 'content' ? 'Similar to a post you liked' : 'Popular with people who liked posts you liked')
  }
  const explicit = p.topics.find((t) => (user.interests || []).includes(t))
  const learned = p.topics
    .map((t) => [t, decayed(user.topicW?.[t], now)])
    .sort((a, b) => b[1] - a[1])[0]
  if (!hot) {
    if (learned && learned[1] >= 0.5) out.push(`You've been engaging with #${learned[0]}`)
    else if (explicit) out.push(`You follow #${explicit}`)
  }
  const worstLearned = p.topics.map((t) => [t, decayed(user.topicW?.[t], now)]).sort((a, b) => a[1] - b[1])[0]
  if (!c.tFat && worstLearned && worstLearned[1] <= -0.5) out.push(`Ranked lower: you skipped #${worstLearned[0]} posts`)
  if (raw.creator > 0.2) out.push(`You liked posts by @${p.author}`)
  if (raw.trend >= 0.85) out.push(`#${p.topics[0]} is trending now`)
  if (raw.ageH < 6) out.push(`Fresh: posted ${raw.ageH < 1 ? 'under an hour' : Math.floor(raw.ageH) + 'h'} ago`)
  if (conf < 0.3 && !c.guardBelow) out.push('Proven post while we learn your taste')
  if (raw.quality >= 0.7) out.push('High engagement rate')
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
