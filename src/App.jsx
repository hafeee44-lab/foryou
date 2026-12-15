import { useCallback, useEffect, useRef, useState } from 'react'
import { Heart, Repeat2, ThumbsDown, EyeOff, RefreshCw, Sparkles, Flame, RotateCcw, ChevronDown, ArrowUp, ArrowDown, Compass, UserPlus, Code2, Loader2, AlertTriangle, Users, Gauge, ScanSearch } from 'lucide-react'
import { api, API, sendViewBatch } from './api'

const TOPICS = ['ai', 'cricket', 'gaming', 'food', 'travel', 'fitness', 'music', 'space', 'finance', 'design']
const TOPIC_HUE = { ai: 250, cricket: 145, gaming: 290, food: 40, travel: 200, fitness: 15, music: 330, space: 230, finance: 95, design: 60 }
const hue = (t) => TOPIC_HUE[t] ?? 50
// Muted dot colour per topic: the only hue in a monochrome chip.
const dot = (t) => `oklch(0.68 0.07 ${hue(t)})`
// Score components, solid shades of the espresso family.
const PARTS = [
  ['interest', 'Your interests', '#c8875a'],
  ['social', 'People like you', '#a8744f'],
  ['creator', 'Creator affinity', '#8c6446'],
  ['quality', 'Engagement value', '#d9b89a'],
  ['recency', 'Freshness', '#8a7f75'],
  ['trending', 'Trending boost', '#6e645b'],
]
const DWELL_MIN_MS = 1000
const FLUSH_EVERY_MS = 8000

function ago(iso) {
  const h = (Date.now() - new Date(iso).getTime()) / 3600e3
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`
  if (h < 24) return `${Math.floor(h)}h`
  return `${Math.floor(h / 24)}d`
}
const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))

// Implicit feedback: how long each post was actually on screen (>= 60% visible).
// Queues one 'view' per post per session, flushes every 8 s and on pagehide.
function useDwell(userId) {
  const sessionStart = useRef(Date.now())
  const user = useRef(userId)
  const queue = useRef([])
  const counted = useRef(new Set())
  const open = useRef(new Map()) // element -> visible-since (performance.now)
  const watched = useRef(new Set())
  const obs = useRef(null)
  const off = useRef(false)
  const [learned, setLearned] = useState(0)
  const [enabled, setEnabled] = useState(true)

  const close = useCallback((el, now) => {
    const start = open.current.get(el)
    if (start == null) return
    open.current.delete(el)
    const postId = el.dataset.postId
    const dwellMs = Math.round(now - start)
    const key = `${user.current}:${postId}`
    if (!postId || dwellMs < DWELL_MIN_MS || counted.current.has(key)) return
    counted.current.add(key)
    queue.current.push({ postId, type: 'view', dwellMs, eventId: `${postId}-${sessionStart.current}` })
  }, [])

  const closeAll = useCallback(() => {
    const now = performance.now()
    for (const el of [...open.current.keys()]) close(el, now)
  }, [close])

  const flush = useCallback(() => {
    if (off.current) { queue.current = []; return }
    const uid = user.current
    while (queue.current.length) {
      const events = queue.current.splice(0, 25)
      sendViewBatch(uid, events).then((r) => {
        if (r === 'unsupported') { off.current = true; queue.current = []; setEnabled(false) }
        else if (r === 'ok' && uid === user.current) setLearned((n) => n + events.length)
      })
    }
  }, [])

  const getObserver = useCallback(() => {
    if (obs.current || typeof IntersectionObserver === 'undefined') return obs.current
    obs.current = new IntersectionObserver((entries) => {
      const now = performance.now()
      for (const e of entries) {
        // Tall cards may never reach 60% of themselves; count them once they fill 60% of the viewport.
        const fills = e.rootBounds && e.intersectionRect.height >= 0.6 * e.rootBounds.height
        const visible = e.isIntersecting && (e.intersectionRatio >= 0.6 || fills)
        if (visible) { if (!open.current.has(e.target) && document.visibilityState === 'visible') open.current.set(e.target, now) }
        else close(e.target, now)
      }
    }, { threshold: [0, 0.3, 0.6, 0.8, 1] })
    return obs.current
  }, [close])

  // Stable ref callback for cards (React 19 ref cleanup).
  const track = useCallback((el) => {
    if (!el) return
    const o = getObserver()
    if (!o) return
    o.observe(el); watched.current.add(el)
    return () => { close(el, performance.now()); o.unobserve(el); watched.current.delete(el) }
  }, [getObserver, close])

  useEffect(() => {
    const iv = setInterval(() => { flush() }, FLUSH_EVERY_MS)
    const onHide = () => { closeAll(); flush() }
    const onVis = () => {
      if (document.visibilityState === 'hidden') { onHide(); return }
      // Re-observe so cards still on screen restart their timers.
      const o = obs.current
      if (o) for (const el of watched.current) { o.unobserve(el); o.observe(el) }
    }
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(iv); window.removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onVis) }
  }, [flush, closeAll])

  const switchUser = useCallback((uid) => {
    closeAll(); flush()
    user.current = uid
    setLearned(0)
  }, [closeAll, flush])

  return { track, learned, enabled, switchUser }
}

function TopicChip({ t }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-char-2 px-2.5 py-0.5 text-xs font-medium text-muted">
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: dot(t) }} />
      {t}
    </span>
  )
}

function Avatar({ name, size = 40 }) {
  const h = 20 + ([...name].reduce((s, c) => s + c.charCodeAt(0), 0) % 50) // warm hues only
  return (
    <div aria-hidden className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{ width: size, height: size, fontSize: size * 0.4, color: '#1a120c', background: `oklch(0.72 0.06 ${h})` }}>
      {name.replace(/[^a-z]/gi, '')[0]?.toUpperCase() || '?'}
    </div>
  )
}

function Panel({ title, sub, icon: Icon, children, className = '' }) {
  return (
    <section className={`surface rounded-[18px] p-5 ${className}`}>
      <div className="flex items-center gap-2">
        {Icon && <Icon size={15} className="text-muted" />}
        <h2 className="text-[15px] font-semibold">{title}</h2>
      </div>
      {sub && <p className="mt-0.5 mb-4 text-xs leading-relaxed text-muted">{sub}</p>}
      {children}
    </section>
  )
}

export default function App() {
  const [users, setUsers] = useState([])
  const [userId, setUserId] = useState(() => { try { return localStorage.getItem('ripple:user') || 'ayesha' } catch { return 'ayesha' } })
  const [feed, setFeed] = useState(null)
  const [profile, setProfile] = useState(null)
  const [trending, setTrending] = useState([])
  const [evalData, setEvalData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [moves, setMoves] = useState({})
  const [prevAff, setPrevAff] = useState({})
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState({})
  const [liked, setLiked] = useState({}) // optimistic likes, cleared once the server agrees
  const [hiding, setHiding] = useState({}) // optimistic hides, card collapses immediately
  const [loadingMore, setLoadingMore] = useState(false)
  const ranksRef = useRef({})
  const profileRef = useRef(null)
  const toastTimer = useRef(0)
  const dwell = useDwell(userId)

  const refresh = useCallback(async (uid, { track = false } = {}) => {
    const [f, p, t] = await Promise.all([
      api('GET', `/feed?userId=${encodeURIComponent(uid)}&limit=20`),
      api('GET', `/users/${encodeURIComponent(uid)}`),
      api('GET', '/trending'),
    ])
    const m = {}
    if (track) for (const i of f.items) { const before = ranksRef.current[i.id]; m[i.id] = before ? before - i.rank : 'new' }
    setMoves(m)
    ranksRef.current = Object.fromEntries(f.items.map((i) => [i.id, i.rank]))
    setPrevAff(track && profileRef.current ? profileRef.current.affinities : {})
    profileRef.current = p
    setFeed(f); setProfile(p); setTrending(t.topics)
  }, [])

  const load = useCallback(async (uid, opts) => {
    setError('')
    try { await refresh(uid, opts) } catch (e) { setError(e.message) } finally { setLoading(false) }
  }, [refresh])

  useEffect(() => {
    api('GET', '/users').then((d) => setUsers(d.users), () => {})
    api('GET', '/eval').then(setEvalData, () => {})
    refresh(userId).catch((e) => setError(e.message)).finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function flash(msg) { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 3500) }

  function switchUser(uid) {
    if (uid === userId) return
    dwell.switchUser(uid)
    setUserId(uid); try { localStorage.setItem('ripple:user', uid) } catch { /* private mode */ }
    setLoading(true); setFeed(null); setLiked({}); setHiding({}); ranksRef.current = {}; profileRef.current = null
    load(uid)
  }

  const drop = (setter, id) => setter((o) => { const n = { ...o }; delete n[id]; return n })

  async function act(item, type) {
    if (busy[item.id]) return
    setBusy((b) => ({ ...b, [item.id]: type }))
    if (type === 'like') setLiked((l) => ({ ...l, [item.id]: true }))
    if (type === 'hide') setHiding((h) => ({ ...h, [item.id]: true }))
    try {
      const r = await api('POST', '/events', { userId, postId: item.id, type })
      const verb = { like: 'Liked', share: 'Shared', skip: 'Showing less like', hide: 'Hid' }[type]
      flash(r.duplicate ? 'Already counted. No change' : `${verb} a #${item.topics[0]} post. Feed re-ranked`)
      await refresh(userId, { track: true })
      drop(setLiked, item.id)
    } catch (e) {
      // Roll back the optimistic state.
      if (type === 'like') drop(setLiked, item.id)
      if (type === 'hide') drop(setHiding, item.id)
      flash(e.message)
    } finally { setBusy((b) => ({ ...b, [item.id]: null })) }
  }

  async function saveTopics(interests, muted) {
    try { await api('PUT', `/users/${encodeURIComponent(userId)}`, { interests, muted }); await refresh(userId, { track: true }); flash('Interests updated. Feed re-ranked') } catch (e) { flash(e.message) }
  }
  async function resetUser() {
    try { await api('POST', `/users/${encodeURIComponent(userId)}/reset`); await refresh(userId); flash('History cleared') } catch (e) { flash(e.message) }
  }
  async function newUser() {
    const uid = `guest-${Math.random().toString(36).slice(2, 7)}`
    try {
      await api('POST', '/users', { userId: uid, name: 'New visitor', interests: [] })
      const d = await api('GET', '/users'); setUsers(d.users)
      switchUser(uid); flash('New user: cold start, no history yet')
    } catch (e) { flash(e.message) }
  }
  async function surge(topic) {
    try { await api('POST', '/trending/surge', { topic }); await refresh(userId, { track: true }); flash(`#${topic} is surging across Ripple`) } catch (e) { flash(e.message) }
  }
  async function loadMore() {
    setLoadingMore(true)
    try {
      const f = await api('GET', `/feed?userId=${encodeURIComponent(userId)}&limit=20&offset=${feed.items.length}`)
      setFeed((old) => ({ ...old, items: [...old.items, ...f.items], hasMore: f.hasMore }))
    } catch (e) { flash(e.message) } finally { setLoadingMore(false) }
  }

  const current = users.find((u) => u.userId === userId)

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/70 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            <span className="display text-[17px] font-semibold">Ripple</span>
          </div>
          <div className="hidden items-center gap-2 rounded-full border border-line bg-char px-3 py-1 text-xs text-muted md:flex">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-up" />
            Live on AWS · Sydney
          </div>
          <a href={`${API}/`} target="_blank" rel="noreferrer" className="btn btn-ghost inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3 text-sm font-medium">
            <Code2 size={15} /> API
          </a>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1280px] gap-6 px-4 py-6 lg:grid-cols-[264px_minmax(0,1fr)_312px] lg:py-8">
        {/* Left rail: who you are + what you follow */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          <section className="surface rounded-[18px] p-3">
            <h2 className="px-2 pt-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Viewing as</h2>
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto p-0.5 lg:flex-col lg:overflow-visible">
              {users.filter((u) => u.persona || u.userId === userId).map((u) => {
                const on = u.userId === userId
                return (
                  <button key={u.userId} onClick={() => switchUser(u.userId)} aria-pressed={on} aria-label={`View feed as ${u.name}`}
                    className={`btn flex min-w-[180px] items-center gap-3 rounded-[12px] px-2.5 py-2 text-left lg:min-w-0 ${on ? 'btn-on' : 'btn-quiet'}`}>
                    <Avatar name={u.name} size={34} />
                    <span className="min-w-0">
                      <span className={`block text-sm font-medium ${on ? 'text-accent' : 'text-ink/90'}`}>{u.name}</span>
                      <span className="block truncate text-xs text-muted">{u.persona ? u.bio : `@${u.userId}`}</span>
                    </span>
                  </button>
                )
              })}
              <button onClick={newUser} className="btn btn-quiet flex min-w-[160px] items-center gap-2 rounded-[12px] border-dashed !border-line-2 px-3 py-2.5 text-sm lg:min-w-0">
                <UserPlus size={16} /> New user · cold start
              </button>
            </div>
          </section>
          {profile && <InterestEditor key={userId} profile={profile} onSave={saveTopics} onReset={resetUser} />}
        </aside>

        {/* Feed */}
        <section aria-label="For You feed" className="min-w-0">
          <div className="mb-5 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted">{current ? `Ranked for ${current.name}` : 'Your feed'}</p>
              <h1 className="display mt-1 text-[34px] leading-none font-bold">For You</h1>
              {feed && <ModeLine feed={feed} />}
            </div>
            <button onClick={() => { setLoading(true); load(userId, { track: true }) }} disabled={loading} aria-label="Refresh feed" title="Refresh feed"
              className="btn btn-ghost grid h-9 w-9 shrink-0 place-items-center rounded-[10px]">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>

          {feed?.note && <p className="surface mb-4 rounded-[14px] px-4 py-3 text-sm text-muted">{feed.note}</p>}

          {error ? (
            <div role="alert" className="card rounded-[20px] p-10 text-center">
              <AlertTriangle className="mx-auto mb-3 text-down" />
              <p className="font-medium">Couldn't load the feed</p>
              <p className="mt-1 text-sm text-muted">{error}</p>
              <button onClick={() => { setLoading(true); load(userId) }} disabled={loading} className="btn btn-primary mt-5 h-10 rounded-[10px] px-5 text-sm">Try again</button>
            </div>
          ) : !feed ? (
            <div className="space-y-3" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="card h-40 animate-pulse rounded-[20px]" />)}</div>
          ) : feed.items.length === 0 ? (
            <div className="card rounded-[20px] p-12 text-center">
              <p className="display text-lg font-semibold">Nothing left to show</p>
              <p className="mt-1 text-sm text-muted">You've hidden or muted everything. Reset this user to start over.</p>
              <button onClick={resetUser} className="btn btn-primary mt-5 h-10 rounded-[10px] px-5 text-sm">Reset user</button>
            </div>
          ) : (
            <ol>
              {feed.items.map((item) => (
                <PostCard key={item.id} item={item} move={moves[item.id]} busy={busy[item.id]} onAct={act}
                  liked={liked[item.id] ?? item.state.liked} hiding={!!hiding[item.id]} track={dwell.track} />
              ))}
            </ol>
          )}
          {feed?.hasMore && feed.items.length > 0 && (
            <button onClick={loadMore} disabled={loadingMore} className="btn btn-ghost mt-1 inline-flex h-12 w-full items-center justify-center gap-2 rounded-[12px] text-sm font-medium">
              {loadingMore ? <><Loader2 size={15} className="animate-spin" /> Loading…</> : 'Keep scrolling'}
            </button>
          )}
        </section>

        {/* Right rail: taste, trending, scorecard */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          {profile && <TastePanel profile={profile} prev={prevAff} learned={dwell.learned} tracking={dwell.enabled} />}
          <TrendingPanel topics={trending} onSurge={surge} />
          {evalData?.strategies && <Scorecard data={evalData} />}
        </aside>
      </main>

      <div aria-live="polite" className={`glass fixed bottom-6 left-1/2 z-40 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-[12px] px-4 py-2.5 text-sm font-medium text-ink transition duration-300 ${toast ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'}`}>
        {toast}
      </div>
    </div>
  )
}

function ModeLine({ feed }) {
  const label = { 'cold-start': 'Cold start', 'warming-up': 'Learning your taste', personalised: 'Personalised' }[feed.mode]
  const badge = 'rounded-full border border-line bg-char-2 px-2.5 py-0.5 tabular'
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span className={`rounded-full px-2.5 py-0.5 font-semibold ${feed.mode === 'personalised' ? 'bg-accent-soft text-accent' : 'border border-line bg-char-2 text-ink/85'}`}>{label}</span>
      <span className={badge}>{Math.round(feed.confidence * 100)}% confidence</span>
      <span className={badge}>{feed.total} posts ranked in {feed.tookMs} ms</span>
    </div>
  )
}

function Media({ media }) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!media?.src || failed) return null
  const r = Number(media.w) / Number(media.h)
  const ratio = Number.isFinite(r) && r > 0 ? Math.min(16 / 9, Math.max(4 / 3, r)) : 16 / 9
  const labels = Array.isArray(media.labels) ? media.labels.slice(0, 3) : []
  return (
    <figure className="mt-3">
      <div className={`relative overflow-hidden rounded-[14px] border border-line bg-char-2 ${loaded ? '' : 'animate-pulse'}`} style={{ aspectRatio: ratio }}>
        <img src={media.src} alt={media.alt || ''} loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={() => setFailed(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`} />
      </div>
      {(labels.length > 0 || media.credit) && (
        <figcaption className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-faint">
          {labels.length > 0 && <span className="inline-flex items-center gap-1"><ScanSearch size={12} aria-hidden /> AWS Rekognition: {labels.join(' · ')}</span>}
          {media.credit && <span className="ml-auto truncate">{media.credit}</span>}
        </figcaption>
      )}
    </figure>
  )
}

function PostCard({ item, move, busy, onAct, liked, hiding, track }) {
  const [open, setOpen] = useState(false)
  const [pop, setPop] = useState(false)
  const max = 0.5
  const whyId = `why-${item.id}`
  function like() { if (busy) return; if (!liked) setPop(true); onAct(item, 'like') }
  return (
    <li ref={track} data-post-id={item.id} aria-hidden={hiding || undefined}
      className="reveal" style={{ gridTemplateRows: hiding ? '0fr' : '1fr', opacity: hiding ? 0 : 1, transitionDuration: '200ms' }}>
      <div>
        <div className="rise pb-3">
          <article className={`card rounded-[20px] p-5 ${move === 'new' || move > 0 ? 'moved' : ''}`}>
            <div className="flex gap-3.5">
              <Avatar name={item.author} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-semibold">@{item.author}</span>
                  <span className="text-faint">{ago(item.createdAt)}</span>
                  {item.slot === 'explore' && <span className="inline-flex items-center gap-1 rounded-full border border-line bg-char-2 px-2 py-0.5 text-[11px] font-medium text-muted"><Compass size={11} /> Exploring</span>}
                  <span className="ml-auto flex items-center gap-2"><Move move={move} /><span className="tabular font-mono text-xs text-faint">#{item.rank}</span></span>
                </div>
                <p className="mt-2 text-[16px] leading-relaxed text-ink/95">{item.text}</p>
                {item.media && <Media media={item.media} />}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {item.topics.map((t) => <TopicChip key={t} t={t} />)}
                  <span className="ml-1 text-xs text-faint tabular">{fmt(item.stats.likes)} likes · {fmt(item.stats.shares)} shares</span>
                </div>
                <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ink/80"><Sparkles size={13} className="shrink-0 text-accent" /><span className="truncate">{item.reasons[0]}</span></p>
                <div className="mt-3.5 flex items-center gap-2">
                  <button onClick={like} aria-label={liked ? 'Liked' : 'Like'} aria-pressed={!!liked} title="Like"
                    className={`btn grid h-9 w-9 place-items-center rounded-[10px] ${liked ? 'btn-on' : 'btn-ghost'}`}>
                    <Heart size={15} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} className={pop ? 'pop' : ''} onAnimationEnd={() => setPop(false)} />
                  </button>
                  <IconBtn label="Share" icon={Repeat2} active={item.state.shared} busy={busy === 'share'} disabled={!!busy} onClick={() => onAct(item, 'share')} />
                  <IconBtn label="Show less" icon={ThumbsDown} busy={busy === 'skip'} disabled={!!busy} onClick={() => onAct(item, 'skip')} />
                  <IconBtn label="Hide" icon={EyeOff} disabled={!!busy} onClick={() => onAct(item, 'hide')} />
                  <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={whyId}
                    className="btn btn-ghost ml-auto inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-xs font-medium">
                    Why<span className="hidden sm:inline">&nbsp;this post</span>? <ChevronDown size={13} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
                  </button>
                </div>
                <div id={whyId} className="reveal" style={{ gridTemplateRows: open ? '1fr' : '0fr' }}>
                  <div inert={!open}>
                    <div className="pt-4">
                      <div className="rounded-[14px] border border-line bg-char-2 p-4">
                        <ul className="mb-4 space-y-1.5 text-sm text-ink/90">{item.reasons.map((r) => <li key={r} className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent" />{r}</li>)}</ul>
                        <div className="space-y-2">
                          {PARTS.map(([k, label, color]) => (item.breakdown[k] ?? 0) !== 0 && (
                            <div key={k} className="grid grid-cols-[118px_1fr_52px] items-center gap-3 text-xs">
                              <span className="text-muted">{label}</span>
                              <div className="h-1.5 overflow-hidden rounded-full bg-char-3"><div className="h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, (Math.abs(item.breakdown[k]) / max) * 100))}%`, background: color }} /></div>
                              <span className="tabular text-right font-mono text-ink/90">{item.breakdown[k] >= 0 ? '+' : ''}{item.breakdown[k].toFixed(3)}</span>
                            </div>
                          ))}
                          {(item.breakdown.negative ?? 0) < 0 && (
                            <div className="grid grid-cols-[118px_1fr_52px] gap-3 text-xs"><span className="text-muted">Not-for-you risk</span><span /><span className="tabular text-right font-mono text-down">{item.breakdown.negative.toFixed(3)}</span></div>
                          )}
                          {item.breakdown.penalty < 0 && (
                            <div className="grid grid-cols-[118px_1fr_52px] gap-3 text-xs"><span className="text-muted">Already seen</span><span /><span className="tabular text-right font-mono text-down">{item.breakdown.penalty.toFixed(3)}</span></div>
                          )}
                          <div className="grid grid-cols-[118px_1fr_52px] gap-3 border-t border-line pt-2 text-xs font-semibold">
                            <span>Final score</span><span /><span className="tabular text-right font-mono text-accent">{item.score.toFixed(3)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </li>
  )
}

function Move({ move }) {
  if (move === undefined || move === 0) return null
  if (move === 'new') return <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold tracking-wide text-accent">NEW</span>
  return move > 0
    ? <span className="inline-flex items-center text-xs font-semibold text-up"><ArrowUp size={12} />{move}</span>
    : <span className="inline-flex items-center text-xs font-medium text-down"><ArrowDown size={12} />{-move}</span>
}

function IconBtn({ label, icon: Icon, onClick, active, busy, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active === undefined ? undefined : !!active} title={label}
      className={`btn grid h-9 w-9 place-items-center rounded-[10px] ${active ? 'btn-on' : 'btn-ghost'}`}>
      {busy ? <Loader2 size={15} className="animate-spin" /> : <Icon size={15} strokeWidth={2} />}
    </button>
  )
}

function InterestEditor({ profile, onSave, onReset }) {
  const [saving, setSaving] = useState(false)
  const state = (t) => (profile.interests.includes(t) ? 'on' : profile.muted.includes(t) ? 'muted' : 'off')
  async function cycle(t) {
    const s = state(t)
    const interests = profile.interests.filter((x) => x !== t)
    const muted = profile.muted.filter((x) => x !== t)
    if (s === 'off') interests.push(t)
    else if (s === 'on') muted.push(t)
    setSaving(true); await onSave(interests, muted); setSaving(false)
  }
  return (
    <section className="surface rounded-[18px] p-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Interests</h2>
        {saving && <Loader2 size={13} className="animate-spin text-muted" />}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {TOPICS.map((t) => {
          const s = state(t)
          return (
            <button key={t} onClick={() => cycle(t)} disabled={saving} aria-label={`${t}: ${s === 'on' ? 'following' : s === 'muted' ? 'muted' : 'not following'}`}
              className={`btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${s === 'on' ? 'btn-on' : s === 'muted' ? 'btn-ghost !text-faint line-through' : 'btn-ghost'}`}>
              <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: s === 'on' ? 'currentColor' : dot(t), opacity: s === 'muted' ? 0.5 : 1 }} />
              {t}
            </button>
          )
        })}
      </div>
      <p className="mt-3 px-1 text-xs leading-relaxed text-faint">Tap to follow · again to mute · again to clear</p>
      <button onClick={onReset} className="btn btn-quiet mt-2 inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-xs font-medium"><RotateCcw size={12} /> Reset this user's history</button>
    </section>
  )
}

function TastePanel({ profile, prev, learned, tracking: dwellOn }) {
  const entries = Object.entries(profile.affinities).filter(([, v]) => Math.abs(v) >= 0.01).slice(0, 7)
  const max = Math.max(0.6, ...entries.map(([, v]) => Math.abs(v)))
  const tracking = Object.keys(prev).length > 0
  return (
    <Panel title="Your taste, live" sub="Follows plus what you engage with. Session signals fade in ~30 min, learned ones in ~6 h." icon={Gauge}>
      {entries.length === 0 ? (
        <p className="text-sm text-muted">No signals yet. Like, share or skip a post and watch this move.</p>
      ) : (
        <ul className="space-y-2.5">
          {entries.map(([t, v]) => {
            const d = tracking ? v - (prev[t] ?? 0) : 0
            return (
              <li key={t} className="grid grid-cols-[70px_1fr_50px] items-center gap-2.5 text-xs">
                <span className="truncate font-medium text-ink/90">{t}</span>
                <div className="h-2 overflow-hidden rounded-full bg-char-3">
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${(Math.abs(v) / max) * 100}%`, background: v >= 0 ? '#c8875a' : '#4a423c' }} />
                </div>
                <span className="tabular text-right font-mono">
                  {Math.abs(d) >= 0.01 ? <span className={d > 0 ? 'text-up' : 'text-down'}>{d > 0 ? '+' : ''}{d.toFixed(2)}</span> : <span className="text-muted">{v.toFixed(2)}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {profile.topCreators.some((c) => c.weight > 0) && (
        <p className="mt-4 text-xs text-muted">Creators you like: <span className="text-ink/85">{profile.topCreators.filter((c) => c.weight > 0).map((c) => '@' + c.author).join(', ')}</span></p>
      )}
      <p className="mt-2 text-xs text-faint tabular">{profile.counts.liked} liked · {profile.counts.shared} shared · {profile.counts.hidden} hidden</p>
      {dwellOn && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted tabular" aria-live="polite">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />
          {learned > 0 ? <>Learning from <span className="font-semibold text-accent">{learned}</span> {learned === 1 ? 'post' : 'posts'} you read</> : 'Posts you read for a second count as a signal'}
        </p>
      )}
    </Panel>
  )
}

function TrendingPanel({ topics, onSurge }) {
  const [surging, setSurging] = useState('')
  return (
    <Panel title="Trending on Ripple" sub="Live activity with a 20-minute half-life. Ranks snapshot every minute." icon={Flame}>
      {topics.length === 0 ? <p className="text-sm text-muted">Loading…</p> : (
        <ol className="space-y-1">
          {topics.slice(0, 6).map((t) => (
            <li key={t.topic} className="flex items-center gap-2.5 px-1.5 py-1.5 text-sm">
              <span className="w-4 text-xs text-faint tabular">{t.rank}</span>
              <span className="font-medium">#{t.topic}</span>
              {t.movement > 0 && <span className="inline-flex items-center text-xs font-semibold text-up"><ArrowUp size={11} />{t.movement}</span>}
              {t.movement < 0 && <span className="inline-flex items-center text-xs text-down"><ArrowDown size={11} />{-t.movement}</span>}
              <span className="ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-char-3"><span className="block h-full rounded-full bg-accent" style={{ width: `${t.score * 100}%` }} /></span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4 border-t border-line pt-4">
        <p className="mb-2.5 text-xs text-muted">Simulate breaking news</p>
        <div className="flex flex-wrap gap-1.5">
          {TOPICS.map((t) => (
            <button key={t} onClick={async () => { setSurging(t); await onSurge(t); setSurging('') }} disabled={!!surging} aria-label={`Simulate surge in ${t}`}
              className="btn btn-ghost inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs">
              {surging === t ? <Loader2 size={11} className="animate-spin" /> : <Flame size={11} className="text-muted" />}{t}
            </button>
          ))}
        </div>
      </div>
    </Panel>
  )
}

function Scorecard({ data }) {
  const r = data.strategies.ripple, p = data.strategies.popularity
  const rows = [
    ['Relevance (nDCG@10)', r.ndcg10, p.ndcg10, (v) => v.toFixed(2)],
    ['Catalogue shown', r.coverage, p.coverage, (v) => `${Math.round(v * 100)}%`],
    ['Adapts to a new taste', r.adaptReached, p.adaptReached, (v) => `${Math.round(v * 100)}%`],
  ]
  return (
    <Panel title="Beats the popularity feed" sub="Offline test on 60 simulated users with hidden tastes, served live from /eval." icon={Users}>
      <div className="space-y-3.5">
        {rows.map(([label, a, b, f]) => (
          <div key={label}>
            <div className="mb-1.5 flex justify-between text-xs"><span className="text-muted">{label}</span><span className="tabular font-mono"><span className="font-semibold text-accent">{f(a)}</span><span className="text-faint"> vs {f(b)}</span></span></div>
            <div className="space-y-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-char-3"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, a * 100)}%` }} /></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-char-3"><div className="h-full rounded-full bg-[#5a514a]" style={{ width: `${Math.min(100, b * 100)}%` }} /></div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-3 text-[11px] text-faint"><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-3 rounded-full bg-accent" />Ripple</span><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-3 rounded-full bg-[#5a514a]" />Most popular first</span></p>
    </Panel>
  )
}
