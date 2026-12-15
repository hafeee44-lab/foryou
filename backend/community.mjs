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
//    Hybrid (optional `content` from buildContent): score = max(cf, 0.6 · content similarity to a seed),
//    so brand-new posts with no co-engagement can still be recommended.
//    Negative CF: `negative` {postId: 0..1} = similarity to hidden/skipped posts, kept separate from
//    `scores` so negative seeds never boost the positive term.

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

// ── Content similarity (item cold start) ──
// TF-IDF over lowercase word tokens of text + tags + topics (×2) + optional Rekognition `labels`,
// stopwords removed, light plural stemming, sublinear tf, smooth idf, cosine similarity.
// Neighbour lists are the top 10 per post, unioned with reverse links so a brand-new post
// (no co-engagement yet) is reachable from the posts it resembles.
const CONTENT_TOP_K = 10
const CONTENT_BLEND = 0.6
const STOPWORDS = new Set(('a about above after again against all am an and any are as at be because been before being below between both but by ' +
  'can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its ' +
  'just me more most my no nor not now of off on once only or other our ours out over own same she should so some such than that the their ' +
  'theirs them then there these they this those through to too under until up very was we were what when where which while who whom why will ' +
  'with you your yours im its dont cant wont thats youre ive get got one two also like just really still even every much many make way new ' +
  'yes via per amp').split(' '))

export function tokenize(str) {
  const out = []
  for (let w of String(str || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 2 || STOPWORDS.has(w)) continue
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
    if (!STOPWORDS.has(w)) out.push(w)
  }
  return out
}

function termCounts(p) {
  const tf = new Map()
  const add = (toks, w) => { for (const t of toks) tf.set(t, (tf.get(t) || 0) + w) }
  add(tokenize(p.text), 1)
  for (const tag of Array.isArray(p.tags) ? p.tags : []) add(tokenize(tag), 1)
  for (const tp of Array.isArray(p.topics) ? p.topics : []) add(tokenize(tp), 2)
  for (const l of Array.isArray(p.labels) ? p.labels : []) add(tokenize(typeof l === 'string' ? l : l?.name), 1)
  return tf
}

export function buildContent(posts) {
  const list = []
  const seen = new Set()
  for (const p of posts || []) {
    if (!p || typeof p.id !== 'string' || seen.has(p.id)) continue
    seen.add(p.id)
    list.push({ id: p.id, tf: termCounts(p) })
  }
  const N = list.length
  const df = new Map()
  for (const { tf } of list) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1)
  const idf = (t) => Math.log((1 + N) / (1 + df.get(t))) + 1
  // L2-normalised TF-IDF vectors, as postings: term → [[i, w]].
  const postings = new Map()
  for (let i = 0; i < N; i++) {
    const vec = []
    let n2 = 0
    for (const [t, c] of list[i].tf) { const w = (1 + Math.log(c)) * idf(t); vec.push([t, w]); n2 += w * w }
    const nrm = Math.sqrt(n2)
    if (!nrm) continue
    for (const [t, w] of vec) {
      let pl = postings.get(t)
      if (!pl) postings.set(t, (pl = []))
      pl.push([i, w / nrm])
    }
  }
  const dot = new Map() // i*N + j (i < j) → cosine
  for (const pl of postings.values()) {
    for (let a = 0; a < pl.length; a++) {
      for (let b = a + 1; b < pl.length; b++) {
        const key = pl[a][0] * N + pl[b][0]
        dot.set(key, (dot.get(key) || 0) + pl[a][1] * pl[b][1])
      }
    }
  }
  const cand = Array.from({ length: N }, () => [])
  for (const [key, s] of dot) {
    if (s <= 1e-6) continue
    const i = Math.floor(key / N), j = key % N
    cand[i].push([j, s]); cand[j].push([i, s])
  }
  const cmp = (x, y) => y[1] - x[1] || (list[x[0]].id < list[y[0]].id ? -1 : 1)
  const linked = Array.from({ length: N }, () => new Map())
  for (let i = 0; i < N; i++) {
    cand[i].sort(cmp)
    for (const [j, s] of cand[i].slice(0, CONTENT_TOP_K)) { linked[i].set(j, s); linked[j].set(i, s) }
  }
  const neighbours = {}
  for (let i = 0; i < N; i++) {
    if (!linked[i].size) continue
    neighbours[list[i].id] = [...linked[i]].sort(cmp).map(([j, s]) => [list[j].id, round(s)])
  }
  return { neighbours, stats: { posts: N, terms: df.size } }
}

// Similarity-weighted spread from seeds over a neighbour map → {raw, best, because}.
function spread(neighbourMap, seeds, skip) {
  const raw = {}, best = {}, because = {}
  if (!neighbourMap) return { raw, because }
  for (const [seed, sw] of seeds) {
    for (const [p, sim] of neighbourMap[seed] || []) {
      if (skip(p)) continue
      const c = sw * sim
      raw[p] = (raw[p] || 0) + c
      if (c > (best[p] || 0)) { best[p] = c; because[p] = seed }
    }
  }
  return { raw, because }
}

// Content score: max over seeds of (seed weight / max seed weight) · cosine. Honest 0..1, not rescaled.
function contentScores(content, seeds, skip) {
  const out = {}, because = {}
  if (!content?.neighbours || !seeds.size) return { scores: out, because }
  const maxW = Math.max(...seeds.values())
  for (const [seed, sw] of seeds) {
    for (const [p, sim] of content.neighbours[seed] || []) {
      if (skip(p)) continue
      const c = (sw / maxW) * sim
      if (c > (out[p] || 0)) { out[p] = c; because[p] = seed }
    }
  }
  return { scores: out, because }
}

// Negative CF ("hide one, see fewer like it"): posts similar to the user's hidden and skipped posts.
// Scaled by the amount of negative evidence: one skip caps at 0.5, a hide (or two skips) at 1.
function negativeFor(model, user, now, content, posSeeds, recency) {
  const uid = user.userId
  const neg = new Map()
  const add = (p, w) => { if (typeof p === 'string' && w > (neg.get(p) || 0)) neg.set(p, w) }
  for (const p of user.hidden || []) add(p, 1)
  for (const p of model.userNeg?.[uid] || []) add(p, 1)
  for (const ev of user.recent || []) {
    if (ev && ev.type === 'skip' && ev.postId && Number.isFinite(ev.ts) && ev.ts <= now) add(ev.postId, 0.5 * recency(ev.postId, ev.ts))
  }
  const negative = {}, negativeBecause = {}
  if (!neg.size) return { negative, negativeBecause }
  const skip = (p) => neg.has(p) || posSeeds.has(p)
  const cf = spread(model.neighbours, neg, skip)
  const cfn = normalise(cf.raw)
  const cn = contentScores(content, neg, skip)
  const strength = Math.min(1, [...neg.values()].reduce((s, w) => s + w, 0))
  for (const p of new Set([...Object.keys(cfn), ...Object.keys(cn.scores)])) {
    const a = cfn[p] || 0, b = CONTENT_BLEND * (cn.scores[p] || 0)
    const v = round(Math.max(a, b) * strength)
    if (v <= 0) continue
    negative[p] = v
    negativeBecause[p] = a >= b ? cf.because[p] : cn.because[p]
  }
  return { negative, negativeBecause }
}

export function cfForUser(model, user, now, content) {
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

  const { negative, negativeBecause } = negativeFor(model, user, now, content, seeds, recency)
  const withNeg = (r) => (Object.keys(negative).length ? { ...r, negative, negativeBecause } : r)

  if (seeds.size) {
    const skip = (p) => seeds.has(p) || blocked.has(p)
    const { raw, because } = spread(model.neighbours, seeds, skip)
    const scores = normalise(raw)
    for (const p of Object.keys(because)) if (!(p in scores)) delete because[p]
    // Hybrid: item-item CF blended with content similarity, score = max(cf, 0.6 · content).
    const cs = contentScores(content, seeds, skip)
    const via = {}
    for (const p of Object.keys(scores)) via[p] = 'cf'
    for (const [p, c] of Object.entries(cs.scores)) {
      const v = round(CONTENT_BLEND * c)
      if (v > 0 && v > (scores[p] || 0)) { scores[p] = v; because[p] = cs.because[p]; via[p] = 'content' }
    }
    return withNeg(content ? { scores, because, source: 'items', via } : { scores, because, source: 'items' })
  }

  const interests = (user.interests || []).filter((t) => typeof t === 'string')
  if (!interests.length) return withNeg(empty)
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
  return withNeg({ scores: normalise(raw), because: {}, source: 'cohort' })
}
