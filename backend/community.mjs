// Community + collaborative filtering. Pure, deterministic, no I/O.
//
// 1. syntheticEngagements: ~80 fictional users in 8 taste cohorts engage with the seed posts,
//    so item-item CF has signal from the first request.
// 2. buildCF: item-item cosine similarity over decayed positive co-engagement, shrunk for low overlap
//    (sim · n / (n + 3)), top 15 neighbours per post.
//    IDF damping (Gorse IDF, gorse dataset/dataset.go; cf. Microsoft SAR, recommenders/models/sar):
//    each co-liking user counts with idf_u = ln(1 + N_items / n_items_liked_by_u), so prolific likers
//    weigh less, and a neighbour's score is scaled by idf_i = ln(1 + N_users / freq_i) (relative to the max),
//    so CF does not just copy popularity.
// 3. cfForUser: "people who liked X also liked Y" scores for one user, with the seed post that explains each.
//    Users with no likes but explicit interests fall back to user-user cohort similarity.

const HOUR = 3600e3
const DECAY_HALF_LIFE_H = 48
const SEED_HALF_LIFE_H = 24
const SHRINK = 3
const TOP_K = 15
const COHORT_NEIGHBOURS = 10

// Taste cohorts: overlaps across topic boundaries are deliberate (that is what CF can find and topics cannot).
export const COHORTS = [
  { name: 'cricket', topics: ['cricket', 'fitness'], size: 10 },
  { name: 'ai', topics: ['ai', 'space', 'design'], size: 10 },
  { name: 'food', topics: ['food', 'travel'], size: 10 },
  { name: 'music', topics: ['music', 'design', 'travel'], size: 10 },
  { name: 'finance', topics: ['finance', 'ai'], size: 10 },
  { name: 'gaming', topics: ['gaming', 'ai', 'design'], size: 10 },
  { name: 'fitness', topics: ['fitness', 'food'], size: 10 },
  { name: 'space', topics: ['space', 'music'], size: 10 },
]

export function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Weighted sample of k distinct items (deterministic for a given rand).
function sample(items, weightOf, k, rand) {
  const pool = items.map((it) => ({ it, w: Math.max(0, weightOf(it)) }))
  const out = []
  while (out.length < k && pool.length) {
    const total = pool.reduce((s, x) => s + x.w, 0)
    if (total <= 0) break
    let r = rand() * total, i = 0
    for (; i < pool.length - 1; i++) { r -= pool[i].w; if (r <= 0) break }
    out.push(pool[i].it)
    pool.splice(i, 1)
  }
  return out
}

export function syntheticEngagements(posts, now) {
  const rand = mulberry32(7)
  const seedPosts = (posts || []).filter((p) => p && typeof p.id === 'string' && !p.id.startsWith('u') && Array.isArray(p.topics))
  if (!seedPosts.length) return []
  // Appeal: favour popular (log likes) and fresh posts, without letting virality dominate.
  const appeal = (p) => (1 + Math.log1p(p.likes || 0) / 4) * (0.4 + Math.pow(0.5, (p.ageH || 0) / 48))
  const out = []
  for (const c of COHORTS) {
    const inTaste = seedPosts.filter((p) => p.topics.some((t) => c.topics.includes(t)))
    const outTaste = seedPosts.filter((p) => !p.topics.some((t) => c.topics.includes(t)))
    for (let k = 1; k <= c.size; k++) {
      const u = `c-${c.name}-${String(k).padStart(2, '0')}`
      // Personal tilt among the cohort's topics, so users in a cohort are similar but not identical.
      const tilt = Object.fromEntries(c.topics.map((t, i) => [t, (i === 0 ? 1.6 : 1) * (0.5 + rand())]))
      const nLikes = 6 + Math.floor(rand() * 9) // 6..14
      const nNoise = Math.round(nLikes * 0.15 * (0.5 + rand()))
      const liked = [
        ...sample(inTaste, (p) => appeal(p) * Math.max(...p.topics.map((t) => tilt[t] || 0.2)), nLikes - nNoise, rand),
        ...sample(outTaste, appeal, nNoise, rand),
      ]
      const nShares = Math.floor(rand() * 3) // 0..2 of the liked posts are shared too
      const shared = new Set(sample(liked, () => 1, nShares, rand).map((p) => p.id))
      for (const p of liked) {
        out.push({ u, p: p.id, w: shared.has(p.id) ? 1.5 : 1, ts: Math.round(now - rand() * 24 * HOUR) })
      }
      const negatives = sample(outTaste.filter((p) => !liked.includes(p)), () => 1, 1 + Math.floor(rand() * 2), rand)
      for (const p of negatives) {
        out.push({ u, p: p.id, w: rand() < 0.6 ? -0.5 : -1, ts: Math.round(now - rand() * 24 * HOUR) })
      }
    }
  }
  return out
}

const decay = (w, ts, now, halfLifeH) => w * Math.pow(0.5, Math.max(0, now - (ts || now)) / (halfLifeH * HOUR))

export function buildCF({ posts, engagements, now }) {
  const postTopics = new Map()
  for (const p of posts || []) if (p && typeof p.id === 'string') postTopics.set(p.id, p.topics || [])

  // Dedup (u, p): later entries in the array win.
  const latest = new Map()
  for (const e of engagements || []) {
    if (!e || typeof e.u !== 'string' || typeof e.p !== 'string' || !postTopics.has(e.p)) continue
    const w = Number(e.w)
    if (!Number.isFinite(w)) continue
    latest.set(e.u + '\u0000' + e.p, { u: e.u, p: e.p, w, ts: Number(e.ts) || now })
  }

  const userPos = {} // u → [{p, w (decayed), ts}]
  const userNeg = {} // u → Set(p)
  for (const { u, p, w, ts } of latest.values()) {
    if (w > 0) (userPos[u] ||= []).push({ p, w: decay(w, ts, now, DECAY_HALF_LIFE_H), ts })
    else if (w < 0) (userNeg[u] ||= new Set()).add(p)
  }

  // Item-item dot products over users' decayed positive weights.
  const ids = [...postTopics.keys()]
  const idx = new Map(ids.map((id, i) => [id, i]))
  const N = ids.length
  const norm2 = new Float64Array(N)
  const pair = new Map() // i*N + j (i < j) → [dot, n]
  const freq = new Float64Array(N)
  const nUsers = Object.keys(userPos).length
  for (const list of Object.values(userPos)) {
    // sqrt(idf_u) on both sides of the product → each user's co-engagement contributes idf_u · w_i · w_j.
    const su = Math.sqrt(Math.log(1 + N / list.length))
    const v = list.map((x) => [idx.get(x.p), x.w * su])
    for (const [i] of v) freq[i]++
    for (const [i, w] of v) norm2[i] += w * w
    for (let a = 0; a < v.length; a++) {
      for (let b = a + 1; b < v.length; b++) {
        let [i, wi] = v[a], [j, wj] = v[b]
        if (i > j) [i, j] = [j, i]
        const key = i * N + j
        const cur = pair.get(key)
        if (cur) { cur[0] += wi * wj; cur[1]++ } else pair.set(key, [wi * wj, 1])
      }
    }
  }

  const idfI = Array.from(freq, (f) => (f ? Math.log(1 + nUsers / f) : 0))
  const idfMax = Math.max(1e-9, ...idfI)
  const cand = Array.from({ length: N }, () => [])
  for (const [key, [dot, n]] of pair) {
    const i = Math.floor(key / N), j = key % N
    const denom = Math.sqrt(norm2[i] * norm2[j])
    if (!denom) continue
    const sim = (dot / denom) * (n / (n + SHRINK))
    if (sim <= 0) continue
    cand[i].push([ids[j], sim * (idfI[j] / idfMax)])
    cand[j].push([ids[i], sim * (idfI[i] / idfMax)])
  }
  const neighbours = {}
  for (let i = 0; i < N; i++) {
    if (!cand[i].length) continue
    cand[i].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    neighbours[ids[i]] = cand[i].slice(0, TOP_K).map(([p, s]) => [p, Math.round(s * 1e4) / 1e4])
  }

  // Per-user liked-topic vectors for the cold-start fallback.
  const userTopics = {}
  for (const [u, list] of Object.entries(userPos)) {
    if (list.length < 3) continue
    const vec = {}
    for (const { p, w } of list) for (const t of postTopics.get(p)) vec[t] = (vec[t] || 0) + w
    const nrm = Math.sqrt(Object.values(vec).reduce((s, x) => s + x * x, 0))
    if (nrm) userTopics[u] = { vec, norm: nrm }
  }

  return { builtAt: now, neighbours, userPos, userNeg, userTopics, stats: { users: Object.keys(userPos).length, engagements: latest.size, posts: N } }
}

const round = (x) => Math.round(x * 1e4) / 1e4

function normalise(raw) {
  const max = Math.max(0, ...Object.values(raw))
  const scores = {}
  if (max > 0) for (const [p, s] of Object.entries(raw)) if (s > 0) scores[p] = round(s / max)
  return scores
}

export function cfForUser(model, user, now) {
  const empty = { scores: {}, because: {}, source: 'none' }
  if (!model || !user) return empty
  const uid = user.userId
  const blocked = new Set([...(user.hidden || []), ...(model.userNeg?.[uid] || [])])

  // Latest timestamp per post from the user's recent like/share events.
  const lastTs = {}
  for (const ev of user.recent || []) {
    if (ev && (ev.type === 'like' || ev.type === 'share') && ev.postId && Number.isFinite(ev.ts)) {
      lastTs[ev.postId] = Math.max(lastTs[ev.postId] || 0, ev.ts)
    }
  }
  const recency = (p, ts) => {
    const t = ts ?? lastTs[p]
    return t == null ? 0.5 : 0.25 + 0.75 * decay(1, t, now, SEED_HALF_LIFE_H)
  }
  const seeds = new Map()
  const addSeed = (p, w) => { if (!blocked.has(p) && w > (seeds.get(p) || 0)) seeds.set(p, w) }
  for (const p of user.liked || []) addSeed(p, recency(p))
  for (const p of user.shared || []) addSeed(p, 1.5 * recency(p))
  for (const { p, w, ts } of model.userPos?.[uid] || []) addSeed(p, w * recency(p, lastTs[p] ?? ts))

  if (seeds.size) {
    const raw = {}, best = {}, because = {}
    for (const [seed, sw] of seeds) {
      for (const [p, sim] of model.neighbours[seed] || []) {
        if (seeds.has(p) || blocked.has(p)) continue
        const c = sw * sim
        raw[p] = (raw[p] || 0) + c
        if (c > (best[p] || 0)) { best[p] = c; because[p] = seed }
      }
    }
    const scores = normalise(raw)
    for (const p of Object.keys(because)) if (!(p in scores)) delete because[p]
    return { scores, because, source: 'items' }
  }

  const interests = (user.interests || []).filter((t) => typeof t === 'string')
  if (!interests.length) return empty
  // Cold start: users whose liked-topic mix best matches the explicit interests.
  const iv = new Set(interests)
  const inorm = Math.sqrt(iv.size)
  const sims = []
  for (const [u, { vec, norm }] of Object.entries(model.userTopics || {})) {
    if (u === uid) continue
    let dot = 0
    for (const t of iv) dot += vec[t] || 0
    if (dot > 0) sims.push([u, dot / (norm * inorm)])
  }
  sims.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const raw = {}
  for (const [u, s] of sims.slice(0, COHORT_NEIGHBOURS)) {
    for (const { p, w } of model.userPos[u]) if (!blocked.has(p)) raw[p] = (raw[p] || 0) + s * w
  }
  return { scores: normalise(raw), because: {}, source: 'cohort' }
}
