// Sybil-resistant trending: live activity counts distinct people, not raw clicks.
//  - each user's decayed weight on a topic is summed, then square-rooted (diminishing returns);
//  - no single user may supply more than USER_SHARE of a topic's live score
//    (a lone user is capped at MIN_CAP, roughly one like's worth);
//  - events without `u` (logged before v3) count as one anonymous user each.
// Same return shape as computeTrending in rank.mjs: { scores, live }.

export const USER_SHARE = 0.25
export const MIN_CAP = 1
const HALF_LIFE_MIN = 20
const WINDOW_MIN = 360
const r4 = (x) => Math.round(x * 1e4) / 1e4

// Largest L with L = sum(min(c, max(share * L, floor))): water-filling by fixed-point iteration.
export function cappedTotal(contribs, share = USER_SHARE, floor = MIN_CAP) {
  let L = contribs.reduce((s, c) => s + c, 0)
  for (let i = 0; i < 100; i++) {
    const cap = Math.max(share * L, floor)
    const next = contribs.reduce((s, c) => s + Math.min(c, cap), 0)
    if (Math.abs(next - L) < 1e-9) return next
    L = next
  }
  return L
}

export function computeTrendingV2({ posts, activity, now, topics }) {
  const raw = {}
  for (const t of topics) raw[t] = 0
  for (const p of posts) {
    const ageH = (now - p.createdAt) / 3600e3
    if (ageH > 24) continue
    const v = Math.log1p((p.likes || 0) + 2 * (p.shares || 0)) * Math.pow(0.5, Math.max(0, ageH) / 12) * 0.15
    for (const t of p.topics) raw[t] = (raw[t] || 0) + v
  }
  // topic -> user -> summed decayed weight
  const perTopic = {}
  let anon = 0
  for (const e of activity || []) {
    const age = (now - e.ts) / 60e3
    if (!(age <= WINDOW_MIN) || !(e.w > 0) || typeof e.k !== 'string') continue
    const v = e.w * Math.pow(0.5, Math.max(0, age) / HALF_LIFE_MIN)
    const who = typeof e.u === 'string' && e.u ? `u:${e.u}` : `anon:${anon++}`
    const m = (perTopic[e.k] ||= new Map())
    m.set(who, (m.get(who) || 0) + v)
  }
  const live = {}
  for (const [k, m] of Object.entries(perTopic)) {
    const L = cappedTotal([...m.values()].map(Math.sqrt))
    live[k] = L
    raw[k] = (raw[k] || 0) + L
  }
  const max = Math.max(...Object.values(raw), 1e-9)
  const scores = {}
  for (const [t, v] of Object.entries(raw)) scores[t] = r4(Math.max(0, v) / max)
  return { scores, live }
}
