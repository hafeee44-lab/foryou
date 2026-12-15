import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, DeleteCommand, ScanCommand } from '@aws-sdk/lib-dynamodb'
import { SEED_POSTS, PERSONAS, TOPICS, TOPIC_KEYWORDS } from './seed.mjs'
import { rankFeed, bump, dwellBonus, EVENT_EFFECTS, EVENT_TYPES, topicAffinities, decayed, confidence } from './rank.mjs'
import { syntheticEngagements, buildCF, cfForUser, buildContent } from './community.mjs'
import { evaluate } from './eval.mjs'
import { withObservability, emitMetric } from './obs.mjs'
import { computeTrendingV2 } from './trending.mjs'
import media from './media.json' with { type: 'json' }

const TABLE = process.env.TABLE_NAME
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } })

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra }
}
const json = (status, body) => ({ status, body })

// ── helpers ──
const USER_RE = /^[a-z0-9_-]{1,32}$/
const TOPIC_RE = /^[a-z][a-z0-9-]{1,23}$/
const AUTHOR_RE = /^[a-z0-9_]{2,30}$/

function cleanUserId(v, field = 'userId') {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${field} is required`)
  const id = v.trim().toLowerCase()
  if (!USER_RE.test(id)) throw new HttpError(400, `${field} must be 1-32 chars: letters, digits, _ or -`)
  return id
}
function cleanTopics(v, field, max = 10) {
  if (v === undefined) return undefined
  if (!Array.isArray(v)) throw new HttpError(400, `${field} must be an array of topic strings`)
  if (v.length > max) throw new HttpError(400, `${field} can have at most ${max} entries`)
  const out = []
  for (const raw of v) {
    if (typeof raw !== 'string') throw new HttpError(400, `${field} must contain only strings`)
    const t = raw.trim().toLowerCase().replace(/^#/, '')
    if (!TOPIC_RE.test(t)) throw new HttpError(400, `"${raw}" in ${field} is not a valid topic (2-24 chars, letters/digits/-)`)
    if (!out.includes(t)) out.push(t)
  }
  return out
}
function parseIntParam(v, def, min, max) {
  const n = Number.parseInt(v, 10)
  if (!Number.isFinite(n)) return def
  return Math.max(min, Math.min(max, n))
}

// ── posts (seed in code + user posts in DynamoDB, cached briefly per container) ──
let postCache = { at: 0, posts: [] }
// media.json: postId -> {src, w, h, alt, labels[], credit, sourceUrl, license} (Rekognition labels feed content similarity).
function withMedia(p) {
  const m = media?.[p.id]
  if (!m || typeof m.src !== 'string') return p
  const labels = Array.isArray(m.labels) ? m.labels.filter((l) => typeof l === 'string') : []
  return { ...p, labels: [...new Set([...(p.labels || []), ...labels])], media: { src: m.src, w: m.w, h: m.h, alt: m.alt || '', labels, credit: m.credit || '' } }
}
const hourNow = () => Math.floor(Date.now() / 3600e3) * 3600e3
async function getPosts() {
  if (Date.now() - postCache.at < 5000) return postCache.posts
  const anchor = hourNow()
  const seeded = SEED_POSTS.map((p) => withMedia({ ...p, createdAt: anchor - p.ageH * 3600e3 }))
  const extra = []
  let ExclusiveStartKey
  do {
    const r = await db.send(new ScanCommand({ TableName: TABLE, FilterExpression: 'begins_with(id, :p)', ExpressionAttributeValues: { ':p': 'post#' }, ExclusiveStartKey }))
    extra.push(...r.Items.map((p) => ({ ...p, id: p.id.slice(5) })))
    ExclusiveStartKey = r.LastEvaluatedKey
  } while (ExclusiveStartKey)
  postCache = { at: Date.now(), posts: [...extra, ...seeded] }
  return postCache.posts
}

// ── users ──
function blankUser(userId) {
  const persona = PERSONAS.find((p) => p.userId === userId)
  return {
    userId, name: persona?.name || userId, bio: persona?.bio || '', interests: persona?.interests || [], muted: persona?.muted || [],
    topicW: {}, authorW: {}, seen: {}, hidden: [], liked: [], shared: [], recent: [], version: 0, isNew: !persona, persona: !!persona,
  }
}
async function loadUser(userId) {
  const r = await db.send(new GetCommand({ TableName: TABLE, Key: { id: `user#${userId}` } }))
  if (r.Item) { const { id, ...u } = r.Item; return { ...blankUser(userId), ...u, isNew: false } }
  return blankUser(userId)
}
// Optimistic concurrency: retry read-modify-write if another request updated the user meanwhile.
async function mutateUser(userId, fn) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const u = await loadUser(userId)
    const result = fn(u)
    const prev = u.version || 0
    const { isNew, ...item } = u
    item.version = prev + 1
    item.updatedAt = Date.now()
    try {
      await db.send(new PutCommand({
        TableName: TABLE, Item: { id: `user#${userId}`, ...item },
        ConditionExpression: 'attribute_not_exists(id) OR version = :v', ExpressionAttributeValues: { ':v': prev },
      }))
      return { user: item, result }
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e
    }
  }
  throw new HttpError(409, 'Too many concurrent updates for this user, retry')
}

async function getMeta() {
  // Two parallel GetItems (keeps the IAM policy to the kit's standard action set).
  const [a, t] = await Promise.all(['meta#activity', 'meta#trending'].map((id) => db.send(new GetCommand({ TableName: TABLE, Key: { id } }))))
  return { activity: a.Item?.events || [], snapshot: t.Item }
}
async function appendActivity(events) {
  if (!events.length) return
  await db.send(new UpdateCommand({
    TableName: TABLE, Key: { id: 'meta#activity' },
    UpdateExpression: 'SET events = list_append(if_not_exists(events, :e), :n)', ExpressionAttributeValues: { ':e': [], ':n': events },
  }))
}

// Per-user engagement log {u, p, w, ts}: feeds item-item collaborative filtering.
const ENGAGEMENT_W = { like: 1, share: 1.5, skip: -0.5, hide: -1 }
async function appendEngagement(list) {
  if (!list.length) return
  await db.send(new UpdateCommand({
    TableName: TABLE, Key: { id: 'meta#engagements' },
    UpdateExpression: 'SET events = list_append(if_not_exists(events, :e), :n)', ExpressionAttributeValues: { ':e': [], ':n': list },
  }))
}
async function getEngagements() {
  const r = await db.send(new GetCommand({ TableName: TABLE, Key: { id: 'meta#engagements' } }))
  return r.Item?.events || []
}

function allTopics(posts) {
  return [...new Set([...TOPICS, ...posts.flatMap((p) => p.topics)])]
}
async function trendingNow(posts) {
  const now = Date.now()
  const { activity, snapshot } = await getMeta()
  const { scores, live } = computeTrendingV2({ posts, activity, now, topics: allTopics(posts) })
  const ordered = Object.entries(scores).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const prevRanks = snapshot?.ranks || {}
  const list = ordered.map(([topic, score], i) => ({
    topic, score, rank: i + 1, prevRank: prevRanks[topic] ?? null,
    movement: prevRanks[topic] ? prevRanks[topic] - (i + 1) : 0, liveActivity: Math.round((live[topic] || 0) * 100) / 100,
  }))
  return { scores, list, snapshotAt: snapshot?.computedAt ? new Date(snapshot.computedAt).toISOString() : null }
}

// ── routes ──
// Collaborative-filtering model: synthetic community + live engagements, rebuilt when the log changes.
let cfCache = { key: '', model: null }
let synthetic = { anchor: 0, list: [] }
function cfModel(posts, live) {
  const anchor = hourNow()
  if (synthetic.anchor !== anchor) synthetic = { anchor, list: syntheticEngagements(posts.filter((p) => p.seed), anchor) }
  const key = `${anchor}:${posts.length}:${live.length}:${live.at(-1)?.ts || 0}`
  if (cfCache.key !== key) cfCache = { key, model: buildCF({ posts, engagements: [...synthetic.list, ...live], now: Date.now() }) }
  return cfCache.model
}
// Content model (TF-IDF over text, tags, topics and Rekognition labels): lets brand-new posts reach the right users.
let contentCache = { key: '', model: null }
function contentModel(posts) {
  const key = `${posts.length}:${posts.at(-1)?.id}`
  if (contentCache.key !== key) contentCache = { key, model: buildContent(posts) }
  return contentCache.model
}

async function getFeed(q) {
  const t0 = Date.now()
  const userId = cleanUserId(q.userId ?? 'guest')
  const limit = parseIntParam(q.limit, 20, 1, 50)
  const offset = parseIntParam(q.offset, 0, 0, 500)
  const [user, posts, live] = await Promise.all([loadUser(userId), getPosts(), getEngagements()])
  const { scores } = await trendingNow(posts)
  const now = Date.now()
  let cf
  try { cf = cfForUser(cfModel(posts, live), user, now, contentModel(posts)) } catch (e) { console.error('cf failed', e) } // degrade gracefully
  const r = rankFeed({ user, posts, trending: scores, now, limit, offset, cf })
  const postsById = new Map(posts.map((p) => [p.id, p]))
  r.items = r.items.map((it) => { const m = postsById.get(it.id)?.media; return m ? { ...it, media: m } : it })
  if (r.confidence === 0) emitMetric('ColdStartFeeds', 1)
  const known = new Set(allTopics(posts))
  const unmatched = (user.interests || []).filter((t) => !known.has(t))
  const mode = r.confidence === 0 ? 'cold-start' : r.confidence < 0.6 ? 'warming-up' : 'personalised'
  return json(200, {
    userId, isNewUser: !!user.isNew, mode, confidence: r.confidence, weights: r.weights,
    interests: user.interests, muted: user.muted, unmatchedInterests: unmatched,
    note: r.total === 0 ? 'Nothing left to show: every post is hidden or in a muted topic. Unmute a topic or reset this user.'
      : unmatched.length ? `No posts yet for ${unmatched.map((t) => '#' + t).join(', ')}; showing a diverse mix instead.` : undefined,
    limit, offset, total: r.total, hasMore: offset + r.items.length < r.total,
    items: r.items, generatedAt: new Date(now).toISOString(), tookMs: Date.now() - t0,
  })
}

function profileView(user, now = Date.now()) {
  const aff = topicAffinities(user, now)
  const learned = Object.fromEntries(Object.entries(user.topicW || {}).map(([t, e]) => [t, Math.round(decayed(e, now) * 1000) / 1000]))
  const creators = Object.entries(user.authorW || {}).map(([a, e]) => [a, Math.round(decayed(e, now) * 1000) / 1000])
    .filter(([, w]) => Math.abs(w) > 0.05).sort((a, b) => b[1] - a[1]).slice(0, 5)
  return {
    userId: user.userId, name: user.name, bio: user.bio, interests: user.interests, muted: user.muted,
    isNewUser: !!user.isNew, persona: !!user.persona, confidence: Math.round(confidence(user, now) * 1000) / 1000,
    affinities: Object.fromEntries(Object.entries(aff).map(([t, v]) => [t, Math.round(v * 1000) / 1000]).sort((a, b) => b[1] - a[1])),
    learnedTopicWeights: learned, topCreators: creators.map(([author, weight]) => ({ author, weight })),
    counts: { seen: Object.keys(user.seen || {}).length, liked: (user.liked || []).length, shared: (user.shared || []).length, hidden: (user.hidden || []).length },
    recent: (user.recent || []).slice(-15).reverse(),
  }
}

async function listUsers() {
  const items = []
  let ExclusiveStartKey
  do {
    const r = await db.send(new ScanCommand({ TableName: TABLE, FilterExpression: 'begins_with(id, :p)', ExpressionAttributeValues: { ':p': 'user#' }, ProjectionExpression: 'userId, #n, bio, interests', ExpressionAttributeNames: { '#n': 'name' }, ExclusiveStartKey }))
    items.push(...r.Items)
    ExclusiveStartKey = r.LastEvaluatedKey
  } while (ExclusiveStartKey)
  const personas = PERSONAS.map((p) => ({ ...p, ...(items.find((i) => i.userId === p.userId) || {}), persona: true }))
  const others = items.filter((i) => !PERSONAS.some((p) => p.userId === i.userId)).map((i) => ({ ...i, persona: false }))
    .sort((a, b) => (a.userId < b.userId ? -1 : 1))
  return json(200, { users: [...personas, ...others] })
}

function applyProfileFields(u, body) {
  const interests = cleanTopics(body.interests, 'interests')
  const muted = cleanTopics(body.muted, 'muted')
  if (interests) u.interests = interests
  if (muted) u.muted = muted
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 40) throw new HttpError(400, 'name must be 1-40 characters')
    u.name = body.name.trim()
  }
  const clash = (u.interests || []).filter((t) => (u.muted || []).includes(t))
  if (clash.length) throw new HttpError(400, `A topic cannot be both an interest and muted: ${clash.join(', ')}`)
}

async function createUser(body) {
  const userId = cleanUserId(body.userId)
  const existing = await db.send(new GetCommand({ TableName: TABLE, Key: { id: `user#${userId}` } }))
  if (existing.Item || PERSONAS.some((p) => p.userId === userId)) throw new HttpError(409, `User ${userId} already exists; use PUT /users/${userId}`)
  const { user } = await mutateUser(userId, (u) => { applyProfileFields(u, body); u.createdAt = Date.now() })
  return json(201, profileView(user))
}
async function updateUser(userId, body) {
  if (body.interests === undefined && body.muted === undefined && body.name === undefined) throw new HttpError(400, 'Send at least one of: interests, muted, name')
  const { user } = await mutateUser(userId, (u) => applyProfileFields(u, body))
  return json(200, profileView(user))
}
async function resetUser(userId) {
  const persona = PERSONAS.find((p) => p.userId === userId)
  await db.send(new DeleteCommand({ TableName: TABLE, Key: { id: `user#${userId}` } }))
  return json(200, { ok: true, userId, message: persona ? 'Persona restored to its starting profile' : 'User history cleared' })
}

// ── events: validation, rate limit, idempotency, and the pure per-event mutation ──
export const RATE_LIMIT = 60 // events per rolling minute per user
const EVENT_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/
const KEEP_EVENT_IDS = 200

function validateEvent(e, postsById) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw new HttpError(400, 'event must be an object')
  if (typeof e.postId !== 'string' || !e.postId.trim()) throw new HttpError(400, 'postId is required')
  if (typeof e.type !== 'string' || !EVENT_TYPES.includes(e.type.toLowerCase()))
    throw new HttpError(400, `type must be one of: ${EVENT_TYPES.join(', ')}`)
  const type = e.type.toLowerCase()
  let dwellMs
  if (e.dwellMs !== undefined && e.dwellMs !== null) {
    dwellMs = Number(e.dwellMs)
    if (!Number.isFinite(dwellMs) || dwellMs < 0 || dwellMs > 3600e3) throw new HttpError(400, 'dwellMs must be a number between 0 and 3600000')
  }
  let eventId
  if (e.eventId !== undefined && e.eventId !== null) {
    if (typeof e.eventId !== 'string' || !EVENT_ID_RE.test(e.eventId)) throw new HttpError(400, 'eventId must be a string of 1-64 chars: letters, digits, _ . : -')
    eventId = e.eventId
  }
  const post = postsById.get(e.postId.trim())
  if (!post) throw new HttpError(404, `Post ${e.postId} not found`)
  return { post, type, dwellMs, eventId }
}

// Mutates the user object for one engagement. Returns { duplicate } (true when a like/share/hide repeats).
export function applyEvent(u, { post, type, dwellMs }, now) {
  const list = type === 'like' ? 'liked' : type === 'share' ? 'shared' : type === 'hide' ? 'hidden' : null
  if (list && u[list].includes(post.id)) return { duplicate: true }
  if (list) u[list].push(post.id)
  const eff = EVENT_EFFECTS[type]
  const td = eff.topic + dwellBonus(type, dwellMs)
  for (const t of post.topics) bump(u.topicW, t, td / post.topics.length ** 0.5, now)
  bump(u.authorW, post.author, eff.author, now)
  u.seen[post.id] = now
  // Keep the user item small: cap seen map and recent list.
  const seenIds = Object.entries(u.seen).sort((a, b) => b[1] - a[1])
  if (seenIds.length > 400) u.seen = Object.fromEntries(seenIds.slice(0, 400))
  u.recent = [...(u.recent || []), { type, postId: post.id, topics: post.topics, author: post.author, ts: now, ...(dwellMs != null ? { dwellMs } : {}) }].slice(-30)
  return { duplicate: false }
}

// Rolling-minute limiter kept on the user item (rl = recent event timestamps).
function takeRateBudget(u, n, now) {
  u.rl = (u.rl || []).filter((ts) => now - ts < 60e3)
  if (u.rl.length + n > RATE_LIMIT) {
    const oldest = u.rl[Math.max(0, u.rl.length + n - RATE_LIMIT - 1)] ?? now
    const retryAfterSec = Math.max(1, Math.ceil((oldest + 60e3 - now) / 1000))
    throw new HttpError(429, 'Too many events, slow down', { retryAfterSec, limitPerMinute: RATE_LIMIT })
  }
  for (let i = 0; i < n; i++) u.rl.push(now)
  u.rl = u.rl.slice(-RATE_LIMIT)
}
function rememberEventId(u, eventId) {
  if (!eventId) return
  u.eids = [...(u.eids || []), eventId].slice(-KEEP_EVENT_IDS)
}

// Side effects after a successful write: trending activity (with user id) + CF engagement log + metrics.
async function publishEvents(userId, applied, now) {
  if (!applied.length) return
  const activity = [], engagements = [], byType = {}
  for (const { post, type, dwellMs } of applied) {
    byType[type] = (byType[type] || 0) + 1
    const w = { like: 1, share: 2, view: 0.3, skip: 0, hide: 0 }[type]
    if (w) activity.push(...post.topics.map((k) => ({ k, w, ts: now, u: userId })))
    const ew = type === 'view' ? (dwellMs >= 8000 ? 0.3 : 0) : ENGAGEMENT_W[type]
    if (ew) engagements.push({ u: userId, p: post.id, w: ew, ts: now })
  }
  for (const [type, n] of Object.entries(byType)) emitMetric('Events', n, 'Count', { Type: type })
  await Promise.all([appendActivity(activity), appendEngagement(engagements)])
}

async function recordEvent(body) {
  const userId = cleanUserId(body.userId)
  const posts = await getPosts()
  const ev = validateEvent(body, new Map(posts.map((p) => [p.id, p])))
  const now = Date.now()
  const { user, result } = await mutateUser(userId, (u) => {
    if (ev.eventId && (u.eids || []).includes(ev.eventId)) return { duplicate: true, replay: true }
    takeRateBudget(u, 1, now)
    rememberEventId(u, ev.eventId)
    return applyEvent(u, ev, now)
  })
  if (!result.duplicate) await publishEvents(userId, [ev], now)
  return json(result.duplicate ? 200 : 201, {
    ok: true, duplicate: result.duplicate, ...(result.replay ? { reason: 'eventId already processed' } : {}),
    event: { userId, postId: ev.post.id, type: ev.type, dwellMs: ev.dwellMs, eventId: ev.eventId }, profile: profileView(user, now),
  })
}

// POST /events/batch {userId, events: [{postId, type, dwellMs?, eventId?}]}: one read-modify-write for 1-50 events.
async function recordBatch(body) {
  const userId = cleanUserId(body.userId)
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 50)
    throw new HttpError(400, 'events must be an array of 1-50 events')
  const posts = await getPosts()
  const postsById = new Map(posts.map((p) => [p.id, p]))
  const rejected = [], valid = []
  body.events.forEach((e, index) => {
    try { valid.push({ index, ...validateEvent(e, postsById) }) } catch (err) {
      if (!(err instanceof HttpError)) throw err
      rejected.push({ index, error: err.message })
    }
  })
  const now = Date.now()
  const { user, result } = await mutateUser(userId, (u) => {
    const seenIds = new Set(u.eids || [])
    const fresh = []
    let duplicates = 0
    for (const ev of valid) {
      if (ev.eventId && seenIds.has(ev.eventId)) { duplicates++; continue }
      if (ev.eventId) seenIds.add(ev.eventId)
      fresh.push(ev)
    }
    if (fresh.length) takeRateBudget(u, fresh.length, now)
    const applied = []
    for (const ev of fresh) {
      rememberEventId(u, ev.eventId)
      if (applyEvent(u, ev, now).duplicate) duplicates++
      else applied.push(ev)
    }
    return { applied, duplicates }
  })
  await publishEvents(userId, result.applied, now)
  return json(result.applied.length ? 201 : 200, {
    ok: true, userId, received: body.events.length, accepted: result.applied.length, duplicates: result.duplicates, rejected,
    profile: profileView(user, now),
  })
}

function autoTag(text) {
  const lower = ` ${text.toLowerCase()} `
  const hits = Object.entries(TOPIC_KEYWORDS)
    .map(([t, words]) => [t, words.filter((w) => new RegExp(`[^a-z]${w}[^a-z]`).test(lower)).length])
    .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => t)
  return hits
}

async function createPost(body) {
  const author = typeof body.author === 'string' ? body.author.trim().toLowerCase().replace(/^@/, '') : ''
  if (!AUTHOR_RE.test(author)) throw new HttpError(400, 'author is required: 2-30 chars, lowercase letters, digits or _')
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (text.length < 3 || text.length > 280) throw new HttpError(400, 'text is required: 3-280 characters')
  let topics = cleanTopics(body.topics, 'topics', 3)
  let tagging = 'provided'
  if (!topics || !topics.length) {
    topics = autoTag(text)
    tagging = 'auto-keywords'
    if (!topics.length) throw new HttpError(400, `Could not infer a topic from the text; pass topics (e.g. one of ${TOPICS.join(', ')})`)
  }
  const now = Date.now()
  const id = `u${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`
  const post = { id, author, text, topics, tags: [], createdAt: now, views: 0, likes: 0, shares: 0, seed: false }
  await db.send(new PutCommand({ TableName: TABLE, Item: { ...post, id: `post#${id}` } }))
  postCache.at = 0
  return json(201, { ...post, createdAt: new Date(now).toISOString(), tagging })
}

async function listPosts(q) {
  const posts = await getPosts()
  const topic = q.topic ? String(q.topic).toLowerCase().replace(/^#/, '') : null
  const limit = parseIntParam(q.limit, 50, 1, 200)
  const list = posts.filter((p) => !topic || p.topics.includes(topic)).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
  return json(200, { total: list.length, posts: list.slice(0, limit).map((p) => ({ ...p, createdAt: new Date(p.createdAt).toISOString() })) })
}

async function surge(body) {
  const topic = cleanTopics([body.topic ?? ''], 'topic', 1)[0]
  const posts = await getPosts()
  if (!allTopics(posts).includes(topic)) throw new HttpError(404, `No posts in #${topic}; trending only tracks topics that have posts`)
  const strength = parseIntParam(body.strength, 25, 1, 100)
  const now = Date.now()
  // Distinct synthetic users, so the Sybil-resistant trending counts the burst as a crowd.
  await appendActivity(Array.from({ length: strength }, (_, i) => ({ k: topic, w: 2, ts: now, u: `surge-${topic}-${i}` })))
  await snapshotTrending(posts, true)
  return json(201, { ok: true, topic, strength, message: `Simulated a burst of ${strength} shares in #${topic}`, trending: (await trendingNow(posts)).list.slice(0, 5) })
}

// Scheduled (EventBridge, every minute): snapshot trending ranks for movement arrows, compact the activity log.
async function snapshotTrending(posts, keepRanks = false) {
  posts = posts || await getPosts()
  const now = Date.now()
  const { activity, snapshot } = await getMeta()
  const { scores } = computeTrendingV2({ posts, activity, now, topics: allTopics(posts) })
  const ranks = Object.fromEntries(Object.entries(scores).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([t], i) => [t, i + 1]))
  await db.send(new PutCommand({ TableName: TABLE, Item: { id: 'meta#trending', ranks: keepRanks && snapshot?.ranks ? snapshot.ranks : ranks, scores, computedAt: now } }))
  const fresh = activity.filter((e) => now - e.ts < 6 * 3600e3).slice(-2000)
  if (fresh.length < activity.length) {
    await db.send(new PutCommand({ TableName: TABLE, Item: { id: 'meta#activity', events: fresh } }))
  }
  // Keep the engagement log bounded (most recent 5000 entries).
  const eng = await getEngagements()
  if (eng.length > 5000) await db.send(new PutCommand({ TableName: TABLE, Item: { id: 'meta#engagements', events: eng.slice(-5000) } }))
  return { ranks, pruned: activity.length - fresh.length }
}

async function resetAll() {
  const ids = []
  let ExclusiveStartKey
  do {
    const r = await db.send(new ScanCommand({ TableName: TABLE, ProjectionExpression: 'id', ExclusiveStartKey }))
    ids.push(...r.Items.map((i) => i.id).filter((id) => id.startsWith('user#') || id.startsWith('meta#')))
    ExclusiveStartKey = r.LastEvaluatedKey
  } while (ExclusiveStartKey)
  await Promise.all(ids.map((id) => db.send(new DeleteCommand({ TableName: TABLE, Key: { id } }))))
  return json(200, { ok: true, cleared: ids.length, message: 'All users and activity reset; posts kept' })
}

// Offline evaluation vs baselines, computed once per container (deterministic).
let evalCache = null
async function getEval() {
  if (evalCache) return evalCache
  const posts = (await getPosts()).filter((p) => p.seed)
  const now = hourNow()
  const model = buildCF({ posts, engagements: syntheticEngagements(posts, now), now })
  const res = evaluate({ posts, rank: rankFeed, cfProvider: (u) => cfForUser(model, u, now, contentModel(posts)), now })
  evalCache = { ...res, computedAt: new Date().toISOString() }
  return evalCache
}

async function getStats() {
  const [posts, live, meta] = await Promise.all([getPosts(), getEngagements(), getMeta()])
  const byType = {}
  for (const e of live) { const k = e.w > 0 ? 'positive' : 'negative'; byType[k] = (byType[k] || 0) + 1 }
  const users = new Set(live.map((e) => e.u))
  return json(200, {
    posts: posts.length, userCreatedPosts: posts.filter((p) => !p.seed).length, topics: allTopics(posts).length,
    liveEngagements: live.length, engagementsBySign: byType, activeUsers: users.size,
    activityEvents: meta.activity.length, trendingSnapshotAt: meta.snapshot?.computedAt ? new Date(meta.snapshot.computedAt).toISOString() : null,
    syntheticCommunityEngagements: synthetic.list.length || null,
  })
}

const ROUTES = [
  'GET  /feed?userId=&limit=&offset=', 'GET  /users', 'POST /users', 'GET  /users/{id}', 'PUT  /users/{id}', 'POST /users/{id}/reset',
  'POST /events', 'POST /events/batch', 'GET  /posts?topic=&limit=', 'POST /posts', 'GET  /trending', 'POST /trending/surge', 'GET  /eval', 'GET  /stats', 'GET  /health',
]

async function route(method, path, q, body) {
  const seg = path.split('/').filter(Boolean)
  const [a, b, c] = seg
  if (method === 'GET' && !a) return json(200, { name: 'Ripple For You API', description: 'Personalised, explainable, adaptive feed ranking', topics: TOPICS, personas: PERSONAS.map((p) => p.userId), routes: ROUTES })
  if (a === 'eval' && !b && method === 'GET') return json(200, await getEval())
  if (a === 'stats' && !b && method === 'GET') return getStats()
  if (a === 'health' && method === 'GET') return json(200, { ok: true, time: new Date().toISOString() })
  if (a === 'feed' && !b && method === 'GET') return getFeed(q)
  if (a === 'users' && !b && method === 'GET') return listUsers()
  if (a === 'users' && !b && method === 'POST') return createUser(body())
  if (a === 'users' && b && !c && method === 'GET') return json(200, profileView(await loadUser(cleanUserId(b, 'user id'))))
  if (a === 'users' && b && !c && method === 'PUT') return updateUser(cleanUserId(b, 'user id'), body())
  if (a === 'users' && b && c === 'reset' && !seg[3] && method === 'POST') return resetUser(cleanUserId(b, 'user id'))
  if (a === 'events' && !b && method === 'POST') return recordEvent(body())
  if (a === 'events' && b === 'batch' && !c && method === 'POST') return recordBatch(body())
  if (a === 'posts' && !b && method === 'GET') return listPosts(q)
  if (a === 'posts' && !b && method === 'POST') return createPost(body())
  if (a === 'trending' && !b && method === 'GET') { const posts = await getPosts(); const t = await trendingNow(posts); return json(200, { topics: t.list, snapshotAt: t.snapshotAt }) }
  if (a === 'trending' && b === 'surge' && method === 'POST') return surge(body())
  if (a === 'admin' && b === 'reset' && method === 'POST') return resetAll()
  const known = ['', 'health', 'feed', 'users', 'events', 'posts', 'trending', 'admin'].includes(a || '')
  if (known) throw new HttpError(405, `${method} is not supported on /${seg.join('/')}`, { routes: ROUTES })
  throw new HttpError(404, `No route for ${method} /${seg.join('/')}`, { routes: ROUTES })
}

export const handler = withObservability(async (event) => {
  if (event.source === 'aws.events' || event['detail-type'] === 'Scheduled Event') {
    const r = await snapshotTrending()
    console.log('trending snapshot', JSON.stringify(r))
    return r
  }
  const method = event.requestContext?.http?.method || 'GET'
  const path = event.rawPath || '/'
  const q = event.queryStringParameters || {}
  const body = () => {
    let raw = event.body
    if (raw == null || raw === '') throw new HttpError(400, 'Request body is required (JSON)')
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8')
    if (raw.length > 10000) throw new HttpError(413, 'Body too large (max 10 KB)')
    let parsed
    try { parsed = JSON.parse(raw) } catch { throw new HttpError(400, 'Body is not valid JSON') }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'Body must be a JSON object')
    return parsed
  }
  let res
  try {
    res = await route(method, path, q, body)
  } catch (e) {
    if (e instanceof HttpError) res = json(e.status, { error: e.message, ...(e.extra || {}) })
    else { console.error('Unhandled', e); res = json(500, { error: 'Internal error, please retry' }) }
  }
  return { statusCode: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(res.body) }
})
