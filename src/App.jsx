import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Heart, Repeat2, ThumbsDown, EyeOff, RefreshCw, Sparkles, Flame, RotateCcw, ArrowUp, ArrowDown, Compass, UserPlus,
  Code2, Loader2, AlertTriangle, ScanSearch, ChevronUp, ChevronDown, X, ChartNoAxesColumn, Gauge,
} from 'lucide-react'
import { api, API, sendViewBatch } from './api'

const TOPICS = ['ai', 'cricket', 'gaming', 'food', 'travel', 'fitness', 'music', 'space', 'finance', 'design']
const TOPIC_HUE = { ai: 250, cricket: 145, gaming: 290, food: 40, travel: 200, fitness: 15, music: 330, space: 230, finance: 95, design: 60 }
const hue = (t) => TOPIC_HUE[t] ?? 50
// Text-only posts fill the frame with a field tinted by their topic.
const field = (t) => {
  const h = hue(t)
  return `radial-gradient(130% 80% at 8% 0%, oklch(0.55 0.12 ${h}) 0%, transparent 65%), radial-gradient(120% 90% at 100% 100%, oklch(0.38 0.11 ${h + 45}) 0%, transparent 70%), oklch(0.21 0.04 ${h})`
}
// Score components: sand for the main signal, white tints for the rest.
const PARTS = [
  ['interest', 'Your interests', '#d9c3a5'],
  ['social', 'People like you', 'rgb(238 240 243 / .7)'],
  ['creator', 'Creator affinity', 'rgb(238 240 243 / .7)'],
  ['quality', 'Engagement value', 'rgb(238 240 243 / .7)'],
  ['recency', 'Freshness', 'rgb(238 240 243 / .45)'],
  ['trending', 'Trending boost', 'rgb(238 240 243 / .45)'],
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
const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

function useMedia(query) {
  const [on, setOn] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const f = () => setOn(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [query])
  return on
}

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
        // Tall pages may never reach 60% of themselves; count them once they fill 60% of the viewport.
        const fills = e.rootBounds && e.intersectionRect.height >= 0.6 * e.rootBounds.height
        const visible = e.isIntersecting && (e.intersectionRatio >= 0.6 || fills)
        if (visible) { if (!open.current.has(e.target) && document.visibilityState === 'visible') open.current.set(e.target, now) }
        else close(e.target, now)
      }
    }, { threshold: [0, 0.3, 0.6, 0.8, 1] })
    return obs.current
  }, [close])

  // Stable ref callback for pages (React 19 ref cleanup).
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

// Rows slide to their new position when the ranking changes (FLIP).
function useFlip(ref, dep) {
  const prev = useRef(new Map())
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const next = new Map()
    for (const c of el.children) {
      const id = c.dataset.id
      if (!id) continue
      const top = c.offsetTop
      next.set(id, top)
      const before = prev.current.get(id)
      if (before != null && before !== top && !reducedMotion() && c.animate) {
        c.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)' })
      }
    }
    prev.current = next
  }, [ref, dep])
}

function Avatar({ name, size = 40, ring = false }) {
  const h = ([...name].reduce((s, c) => s + c.charCodeAt(0), 0) * 47) % 360
  return (
    <div aria-hidden className={`grid shrink-0 place-items-center rounded-full font-semibold ${ring ? 'ring-2 ring-sand ring-offset-2 ring-offset-ink' : ''}`}
      style={{ width: size, height: size, fontSize: size * 0.42, color: `oklch(0.93 0.04 ${h})`, background: `oklch(0.36 0.05 ${h})` }}>
      {name.replace(/[^a-z]/gi, '')[0]?.toUpperCase() || '?'}
    </div>
  )
}

function Move({ move, big = false }) {
  if (move === undefined || move === 0) return null
  const cls = big ? 'text-[13px]' : 'text-[11px]'
  if (move === 'new') return <span className={`${cls} font-semibold text-up`}>New</span>
  return move > 0
    ? <span className={`${cls} inline-flex items-center gap-0.5 font-semibold text-up`}><ArrowUp size={big ? 13 : 11} strokeWidth={2.5} />{move}</span>
    : <span className={`${cls} inline-flex items-center gap-0.5 font-medium text-down`}><ArrowDown size={big ? 13 : 11} strokeWidth={2.5} />{-move}</span>
}

export default function App() {
  const desktop = useMedia('(min-width: 1024px)')
  const [users, setUsers] = useState([])
  const [userId, setUserId] = useState(() => { try { return localStorage.getItem('kurio:user') || 'ayesha' } catch { return 'ayesha' } })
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
  const [hiding, setHiding] = useState({}) // optimistic hides
  const [loadingMore, setLoadingMore] = useState(false)
  const [active, setActive] = useState(0)
  const [engineOpen, setEngineOpen] = useState(false)
  const ranksRef = useRef({})
  const profileRef = useRef(null)
  const toastTimer = useRef(0)
  const stageRef = useRef(null)
  const holdRef = useRef(null) // post to keep in view after a re-rank
  const dwell = useDwell(userId)

  const refresh = useCallback(async (uid, { track = false, keep = null } = {}) => {
    const [f, p, t] = await Promise.all([
      api('GET', `/feed?userId=${encodeURIComponent(uid)}&limit=20`),
      api('GET', `/users/${encodeURIComponent(uid)}`),
      api('GET', '/trending'),
    ])
    const m = {}
    if (track) for (const i of f.items) { const before = ranksRef.current[i.id]; m[i.id] = before ? before - i.rank : 'new' }
    setMoves(m)
    ranksRef.current = Object.fromEntries(f.items.map((i) => [i.id, i.rank]))
    // The post you just reacted to stays on screen even when the engine ranks it out of your top 20.
    if (keep && !f.items.some((i) => i.id === keep.item.id)) {
      const at = Math.min(keep.index, f.items.length)
      f.items = [...f.items.slice(0, at), { ...keep.item, kept: true, state: { ...keep.item.state, ...keep.state } }, ...f.items.slice(at)]
    }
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

  // Keep the post you reacted to on screen while everything around it re-ranks.
  useLayoutEffect(() => {
    const el = stageRef.current
    const id = holdRef.current
    if (!el || !feed || !id) return
    holdRef.current = null
    const i = feed.items.findIndex((x) => x.id === id)
    if (i >= 0) { el.scrollTo({ top: i * el.clientHeight, behavior: 'instant' }); setActive(i) }
  }, [feed])

  const onScroll = useCallback(() => {
    const el = stageRef.current
    if (!el || !el.clientHeight) return
    const i = Math.round(el.scrollTop / el.clientHeight)
    setActive((a) => (a === i ? a : i))
  }, [])

  const goTo = useCallback((i) => {
    const el = stageRef.current
    if (!el) return
    el.scrollTo({ top: i * el.clientHeight, behavior: reducedMotion() ? 'instant' : 'smooth' })
  }, [])

  const count = feed?.items.length ?? 0
  // Keyboard: arrows, PageUp/PageDown, j/k move one post.
  useEffect(() => {
    function onKey(e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.target.closest?.('input, textarea, select, [role="tablist"]')) return
      if (e.key === 'Escape') { setEngineOpen(false); return }
      const next = ['ArrowDown', 'PageDown', 'j'].includes(e.key)
      const prev = ['ArrowUp', 'PageUp', 'k'].includes(e.key)
      if (!next && !prev) return
      e.preventDefault()
      const el = stageRef.current
      const cur = el ? Math.round(el.scrollTop / Math.max(1, el.clientHeight)) : 0
      goTo(Math.max(0, Math.min(count, cur + (next ? 1 : -1))))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goTo, count])

  function flash(msg) { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 3500) }

  function switchUser(uid) {
    if (uid === userId) return
    dwell.switchUser(uid)
    setUserId(uid); try { localStorage.setItem('kurio:user', uid) } catch { /* private mode */ }
    setLoading(true); setFeed(null); setLiked({}); setHiding({}); setMoves({}); ranksRef.current = {}; profileRef.current = null
    setActive(0); stageRef.current?.scrollTo({ top: 0, behavior: 'instant' })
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
      let keep = null
      if (type !== 'hide') {
        holdRef.current = item.id
        const index = feed.items.findIndex((x) => x.id === item.id)
        keep = { item, index, state: type === 'like' ? { liked: true } : type === 'share' ? { shared: true } : {} }
      }
      await refresh(userId, { track: true, keep })
      drop(setLiked, item.id)
    } catch (e) {
      if (type === 'like') drop(setLiked, item.id)
      if (type === 'hide') drop(setHiding, item.id)
      flash(e.message)
    } finally { setBusy((b) => ({ ...b, [item.id]: null })) }
  }

  async function saveTopics(interests, muted) {
    try { await api('PUT', `/users/${encodeURIComponent(userId)}`, { interests, muted }); await refresh(userId, { track: true }); flash('Interests updated. Feed re-ranked') } catch (e) { flash(e.message) }
  }
  async function resetUser() {
    try { await api('POST', `/users/${encodeURIComponent(userId)}/reset`); await refresh(userId); flash('History cleared'); goTo(0) } catch (e) { flash(e.message) }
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
    try { await api('POST', '/trending/surge', { topic }); await refresh(userId, { track: true }); flash(`#${topic} is surging across Kurio`) } catch (e) { flash(e.message) }
  }
  const loadMore = useCallback(async () => {
    setLoadingMore(true)
    try {
      const f = await api('GET', `/feed?userId=${encodeURIComponent(userId)}&limit=20&offset=${feed.items.length}`)
      setFeed((old) => ({ ...old, items: [...old.items, ...f.items], hasMore: f.hasMore }))
    } catch (e) { flash(e.message) } finally { setLoadingMore(false) }
  }, [userId, feed])

  // Infinite: fetch the next page three posts before the end.
  useEffect(() => {
    if (feed?.hasMore && !loadingMore && count > 0 && active >= count - 3) loadMore()
  }, [active, count, feed?.hasMore, loadingMore, loadMore])

  const current = users.find((u) => u.userId === userId)
  const personas = users.filter((u) => u.persona || u.userId === userId)
  const refreshFeed = () => { setLoading(true); load(userId, { track: true }) }

  const stage = (
    <Stage stageRef={stageRef} onScroll={onScroll} feed={feed} error={error} loading={loading} desktop={desktop}
      moves={moves} busy={busy} liked={liked} hiding={hiding} onAct={act} track={dwell.track} who={current?.name}
      onRetry={() => { setLoading(true); load(userId) }} onReset={resetUser} onTop={() => goTo(0)} loadingMore={loadingMore} />
  )
  const engine = (mobile) => (
    <EnginePanel feed={feed} active={active} moves={moves} who={current?.name} profile={profile} prevAff={prevAff} dwell={dwell}
      trending={trending} onSurge={surge} evalData={evalData} onGo={(i) => { goTo(i); if (mobile) setEngineOpen(false) }}
      loading={loading} onRefresh={refreshFeed} mobile={mobile} toast={mobile ? '' : toast}
      interests={mobile && profile ? <InterestEditor key={userId} profile={profile} onSave={saveTopics} onReset={resetUser} /> : null} />
  )

  return (
    <>
      {desktop ? (
        <div className="grid h-dvh grid-cols-[248px_minmax(0,1fr)_340px] overflow-hidden xl:grid-cols-[280px_minmax(0,1fr)_380px]">
          <aside className="flex min-h-0 flex-col overflow-y-auto border-r border-line bg-ink">
            <div className="px-5 pt-6 pb-5">
              <div className="flex items-center gap-2.5">
                <img src="/favicon.svg" alt="" className="h-7 w-7" />
                <span className="display text-[30px] leading-none font-bold tracking-[0.06em]">KURIO</span>
              </div>
              <p className="mt-2 text-[13px] leading-snug text-faint">A For You feed that shows its reasoning.</p>
            </div>
            <section className="px-3">
              <h2 className="px-2 pb-2 text-[13px] font-semibold text-soft">Viewing as</h2>
              <ul className="space-y-0.5">
                {personas.map((u) => {
                  const on = u.userId === userId
                  return (
                    <li key={u.userId}>
                      <button onClick={() => switchUser(u.userId)} aria-pressed={on} aria-label={`View feed as ${u.name}`}
                        className={`btn flex w-full items-center gap-3 rounded-[14px] px-2.5 py-2 text-left ${on ? 'bg-slate' : 'hover:bg-slate/60'}`}>
                        <Avatar name={u.name} size={36} ring={on} />
                        <span className="min-w-0">
                          <span className={`block text-[15px] ${on ? 'font-semibold text-text' : 'font-medium text-soft'}`}>{u.name}</span>
                          <span className="block truncate text-xs text-faint">{u.persona ? u.bio : `@${u.userId}`}</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <button onClick={newUser} className="btn btn-outline mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] text-sm font-medium">
                <UserPlus size={16} /> New user · cold start
              </button>
            </section>
            {profile && <div className="mt-6 px-5"><InterestEditor key={userId} profile={profile} onSave={saveTopics} onReset={resetUser} /></div>}
            <div className="mt-auto flex items-center justify-between gap-2 px-5 pt-6 pb-5 text-xs text-faint">
              <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-up" />Live on AWS · Sydney</span>
              <a href={`${API}/`} target="_blank" rel="noreferrer" className="btn btn-quiet inline-flex h-8 items-center gap-1 rounded-[8px] px-2 font-medium"><Code2 size={13} /> API</a>
            </div>
          </aside>

          <main className="relative min-w-0">
            {stage}
            <div className="absolute top-1/2 right-5 flex -translate-y-1/2 flex-col gap-2">
              <button onClick={() => goTo(Math.max(0, active - 1))} disabled={active === 0} aria-label="Previous post" title="Previous (↑ or k)"
                className="btn btn-outline grid h-11 w-11 place-items-center rounded-full bg-ink"><ChevronUp size={20} /></button>
              <button onClick={() => goTo(Math.min(count, active + 1))} disabled={!feed || active >= count} aria-label="Next post" title="Next (↓ or j)"
                className="btn btn-outline grid h-11 w-11 place-items-center rounded-full bg-ink"><ChevronDown size={20} /></button>
            </div>
          </main>

          <aside className="min-h-0 overflow-y-auto border-l border-line bg-ink">{engine(false)}</aside>
        </div>
      ) : (
        <div className="fixed inset-0">
          {stage}
          <header className="scrim-top pointer-events-none fixed inset-x-0 top-0 z-20 pt-[env(safe-area-inset-top)]">
            <div className="pointer-events-auto flex items-center gap-2 px-3 pt-2">
              <span className="display text-[22px] leading-none font-bold tracking-[0.06em]">KURIO</span>
              <div className="no-scrollbar -my-1 flex min-w-0 flex-1 gap-1 overflow-x-auto py-1">
                {personas.map((u) => {
                  const on = u.userId === userId
                  return (
                    <button key={u.userId} onClick={() => switchUser(u.userId)} aria-pressed={on} aria-label={`View feed as ${u.name}`}
                      className={`btn shrink-0 rounded-full px-3 py-1.5 text-[14px] ${on ? 'bg-white/16 font-semibold text-white' : 'font-medium text-white/75'}`}>
                      {u.name}
                    </button>
                  )
                })}
                <button onClick={newUser} className="btn shrink-0 rounded-full px-3 py-1.5 text-[14px] font-medium text-white/75">New user · cold start</button>
              </div>
              <button onClick={() => setEngineOpen(true)} aria-label="Open the ranking engine" aria-expanded={engineOpen}
                className="btn grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/12 text-white"><Gauge size={19} /></button>
            </div>
          </header>
          <div onClick={() => setEngineOpen(false)} aria-hidden
            className={`fixed inset-0 z-30 bg-black/50 transition-opacity duration-300 ${engineOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />
          <section role="dialog" aria-modal="true" aria-label="Ranking engine" inert={!engineOpen}
            className={`fixed inset-x-0 bottom-0 z-40 flex h-[82dvh] flex-col rounded-t-[22px] bg-ink shadow-[0_-12px_40px_rgb(0_0_0/.5)] transition-transform duration-[400ms] ease-[cubic-bezier(.16,1,.3,1)] ${engineOpen ? 'translate-y-0' : 'translate-y-full'}`}>
            <div className="flex items-center justify-between px-4 pt-3">
              <span aria-hidden className="mx-auto h-1 w-10 rounded-full bg-mist" />
            </div>
            <button onClick={() => setEngineOpen(false)} aria-label="Close" className="btn btn-quiet absolute top-3 right-3 grid h-9 w-9 place-items-center rounded-full"><X size={18} /></button>
            <div className="min-h-0 flex-1 overflow-y-auto">{engine(true)}</div>
          </section>
        </div>
      )}

      {!desktop && (
        <div aria-live="polite" className={`sheet fixed top-[calc(env(safe-area-inset-top)+60px)] left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border border-line px-4 py-2 text-[13px] font-medium text-text shadow-[0_8px_30px_rgb(0_0_0/.45)] transition duration-300 ${toast ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'}`}>
          {toast}
        </div>
      )}
    </>
  )
}

function Stage({ stageRef, onScroll, feed, error, loading, desktop, moves, busy, liked, hiding, onAct, track, who, onRetry, onReset, onTop, loadingMore }) {
  const frame = `relative overflow-hidden bg-ink ${desktop ? 'h-full max-h-[940px] aspect-[10/16] max-w-full rounded-[24px] shadow-[0_24px_60px_rgb(0_0_0/.5)]' : 'h-full w-full'}`
  const page = `page flex h-dvh items-center justify-center ${desktop ? 'p-4' : ''}`
  const state = (children) => (
    <div className="stage h-dvh overflow-hidden"><div className={page}><div className={frame}>{children}</div></div></div>
  )
  if (error) return state(
    <div role="alert" className="field grid h-full place-items-center p-8 text-center" style={{ background: field('fitness') }}>
      <div>
        <AlertTriangle className="mx-auto mb-3 text-down" />
        <p className="text-lg font-semibold">Couldn't load the feed</p>
        <p className="mt-1 text-sm text-soft">{error}</p>
        <button onClick={onRetry} disabled={loading} className="btn btn-primary mt-6 h-11 rounded-full px-6 text-sm">Try again</button>
      </div>
    </div>
  )
  if (!feed) return state(
    <div aria-busy="true" className="skeleton relative h-full">
      <div className="absolute inset-x-6 bottom-8 space-y-3">
        <div className="h-4 w-32 rounded-full bg-mist" /><div className="h-4 w-4/5 rounded-full bg-mist" /><div className="h-4 w-3/5 rounded-full bg-mist" />
      </div>
      <p className="absolute top-1/2 left-0 w-full -translate-y-1/2 text-center text-sm text-soft">Ranking 120 posts{who ? ` for ${who}` : ''}…</p>
    </div>
  )
  if (feed.items.length === 0) return state(
    <div className="field grid h-full place-items-center p-8 text-center" style={{ background: field('space') }}>
      <div>
        <p className="display text-[40px] leading-none font-bold">Nothing left</p>
        <p className="mt-2 text-sm text-soft">You've hidden or muted everything. Reset this user to start over.</p>
        <button onClick={onReset} className="btn btn-primary mt-6 h-11 rounded-full px-6 text-sm">Reset user</button>
      </div>
    </div>
  )
  return (
    <ol ref={stageRef} onScroll={onScroll} aria-label="For You feed" className="stage h-dvh overflow-y-auto">
      {feed.items.map((item) => (
        <li key={item.id} ref={track} data-post-id={item.id} className={page}>
          <PostFrame item={item} frame={frame} desktop={desktop} move={moves[item.id]} busy={busy[item.id]} onAct={onAct}
            liked={liked[item.id] ?? item.state.liked} hiding={!!hiding[item.id]} who={who} />
        </li>
      ))}
      <li className={page}>
        <div className={`${frame} field grid place-items-center p-8 text-center`} style={{ background: field('travel') }}>
          {feed.hasMore || loadingMore ? (
            <p className="inline-flex items-center gap-2 text-sm text-soft"><Loader2 size={16} className="animate-spin" /> Ranking more posts…</p>
          ) : (
            <div>
              <p className="display text-[44px] leading-none font-bold">You're all caught up</p>
              <p className="mt-2 text-sm text-soft">{feed.items.length} posts ranked for {who || 'you'}.</p>
              <button onClick={onTop} className="btn btn-outline mt-6 h-11 rounded-full px-6 text-sm font-medium">Back to the top</button>
            </div>
          )}
        </div>
      </li>
    </ol>
  )
}

function PostFrame({ item, frame, desktop, move, busy, onAct, liked, hiding, who }) {
  const [why, setWhy] = useState(false)
  const [pop, setPop] = useState(false)
  const [imgFailed, setImgFailed] = useState(false)
  const whyId = `why-${item.id}`
  const media = item.media?.src && !imgFailed ? item.media : null
  const wide = media ? Number(media.w) / Number(media.h) > 1.05 : false
  const labels = media && Array.isArray(media.labels) ? media.labels.slice(0, 3) : []
  function like() { if (busy) return; if (!liked) setPop(true); onAct(item, 'like') }

  return (
    <article aria-label={`Post ${item.rank} by @${item.author}`} className={frame}>
      {/* Media fills the frame whatever its aspect; text-only posts become a tinted field. */}
      {media ? (
        <>
          {wide && <img src={media.src} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl" loading="lazy" decoding="async" />}
          <img src={media.src} alt={media.alt || ''} loading="lazy" decoding="async" onError={() => setImgFailed(true)}
            className={`absolute inset-0 h-full w-full ${wide ? 'object-contain' : 'object-cover'}`} />
        </>
      ) : (
        <div className="field absolute inset-0 flex items-center px-7 pr-20 pb-40 pt-28" style={{ background: field(item.topics[0]) }}>
          <p className={`font-semibold tracking-[-0.02em] text-balance text-white ${item.text.length > 140 ? 'text-[24px] leading-[1.25]' : 'text-[29px] leading-[1.2]'}`}>{item.text}</p>
        </div>
      )}

      {/* Rank: the signature numeral. Rolls to its new value after every re-rank. */}
      <div className={`scrim-top absolute inset-x-0 top-0 h-36 ${desktop ? '' : 'pt-[calc(env(safe-area-inset-top)+52px)]'}`}>
        <div className="flex items-end gap-3 px-5 pt-4">
          <span key={item.kept ? 'kept' : item.rank} className={`display roll glyph text-[68px] leading-[0.85] font-semibold ${item.kept ? 'text-white/45 line-through decoration-[3px]' : 'text-white'}`}>
            <span className="mr-0.5 align-top text-[30px] font-medium text-white/70">#</span>{item.rank}
          </span>
          <span className="glyph mb-1 flex flex-col gap-0.5 text-[12px] font-medium text-white/85">
            {item.kept ? (
              <span className="rise max-w-[220px] leading-snug">Moved out of your top 20 so you see something new</span>
            ) : (
              <>
                {move !== undefined && move !== 0 && <span className="rise"><Move move={move} big /> <span className="text-white/75">{move === 'new' ? 'to the top 20' : 'since your last action'}</span></span>}
                {item.slot === 'explore' && <span className="inline-flex items-center gap-1"><Compass size={12} /> Exploring a new topic</span>}
                {move === undefined && item.slot !== 'explore' && <span>for {who || 'you'}</span>}
              </>
            )}
          </span>
        </div>
      </div>

      {/* Caption, anchored low. */}
      <div className="scrim absolute inset-x-0 bottom-0 px-5 pt-24 pb-6 pr-20">
        <div className="flex items-center gap-2.5">
          <Avatar name={item.author} size={34} />
          <span className="glyph text-[15px] font-semibold text-white">@{item.author}</span>
          <span className="glyph text-[13px] text-white/70">· {ago(item.createdAt)}</span>
        </div>
        {media && <p className="glyph mt-2.5 line-clamp-3 text-[15px] leading-[1.45] text-white">{item.text}</p>}
        <p className="glyph mt-2.5 flex items-start gap-1.5 text-[13px] font-medium text-sand-hi">
          <Sparkles size={14} className="mt-[2px] shrink-0" aria-hidden /><span className="line-clamp-2">{item.reasons[0]}</span>
        </p>
        <p className="glyph mt-2 text-[12px] text-white/70 tabular">
          {item.topics.map((t) => `#${t}`).join('  ')}<span className="mx-1.5">·</span>{fmt(item.stats.likes)} likes · {fmt(item.stats.shares)} shares
        </p>
        {labels.length > 0 && (
          <p className="glyph mt-1.5 flex items-center gap-1 text-[11px] text-white/65"><ScanSearch size={12} aria-hidden /> AWS Rekognition: {labels.join(' · ')}</p>
        )}
        {media?.credit && <p className="glyph mt-0.5 truncate text-[11px] text-white/50">{media.credit}</p>}
      </div>

      {/* Action rail. */}
      <div className="absolute right-2.5 bottom-6 flex flex-col items-center gap-2.5">
        <RailBtn label={liked ? 'Liked' : 'Like'} pressed={!!liked} on={!!liked} onClick={like} text={fmt(item.stats.likes)}>
          <Heart size={28} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} className={pop ? 'pop' : ''} onAnimationEnd={() => setPop(false)} />
        </RailBtn>
        <RailBtn label="Share" pressed={!!item.state.shared} on={!!item.state.shared} disabled={!!busy} onClick={() => onAct(item, 'share')} text={fmt(item.stats.shares)}>
          {busy === 'share' ? <Loader2 size={26} className="animate-spin" /> : <Repeat2 size={28} strokeWidth={2} />}
        </RailBtn>
        <RailBtn label="Show less" disabled={!!busy} onClick={() => onAct(item, 'skip')} text="Less">
          {busy === 'skip' ? <Loader2 size={26} className="animate-spin" /> : <ThumbsDown size={26} strokeWidth={2} />}
        </RailBtn>
        <RailBtn label="Hide" disabled={!!busy} onClick={() => onAct(item, 'hide')} text="Hide">
          <EyeOff size={26} strokeWidth={2} />
        </RailBtn>
        <button onClick={() => setWhy((o) => !o)} aria-expanded={why} aria-controls={whyId}
          className={`rail-btn btn flex flex-col items-center gap-0.5 ${why ? 'on' : ''}`}>
          <span className="disc grid h-12 w-12 place-items-center rounded-full"><ChartNoAxesColumn size={27} strokeWidth={2.2} className="glyph" /></span>
          <span className="glyph text-[11px] font-semibold">Why</span>
        </button>
      </div>

      {/* Why sheet: the caption expands in place into the real score. */}
      <div id={whyId} inert={!why} className={`sheet absolute inset-x-0 bottom-0 z-10 max-h-[78%] overflow-y-auto rounded-t-[20px] border-t border-white/10 px-5 pt-4 pb-6 transition-transform duration-[420ms] ease-[cubic-bezier(.16,1,.3,1)] ${why ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold">Why #{item.rank} for {who || 'you'}</h3>
            <p className="mt-0.5 text-xs text-faint">Each signal, weighted for how well Kurio knows this person.</p>
          </div>
          <div className="text-right">
            <span className="display text-[38px] leading-none font-semibold text-sand">{item.score.toFixed(3)}</span>
            <span className="block text-[11px] text-faint">final score</span>
          </div>
        </div>
        <ul className="mt-4 space-y-1.5 text-[13px] text-soft">
          {item.reasons.map((r) => <li key={r} className="flex gap-2"><span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-sand" />{r}</li>)}
        </ul>
        <div className="mt-4 space-y-2.5">
          {PARTS.map(([k, label, color]) => (item.breakdown[k] ?? 0) !== 0 && (
            <div key={k} className="grid grid-cols-[112px_1fr_50px] items-center gap-3 text-xs">
              <span className="text-soft">{label}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full transition-[width] duration-700" style={{ width: why ? `${Math.max(2, Math.min(100, (Math.abs(item.breakdown[k]) / 0.5) * 100))}%` : '0%', background: color }} /></div>
              <span className="tabular text-right font-mono text-text">{item.breakdown[k] >= 0 ? '+' : ''}{item.breakdown[k].toFixed(3)}</span>
            </div>
          ))}
          {(item.breakdown.negative ?? 0) < 0 && (
            <div className="grid grid-cols-[112px_1fr_50px] gap-3 text-xs"><span className="text-soft">Not-for-you risk</span><span /><span className="tabular text-right font-mono text-down">{item.breakdown.negative.toFixed(3)}</span></div>
          )}
          {item.breakdown.penalty < 0 && (
            <div className="grid grid-cols-[112px_1fr_50px] gap-3 text-xs"><span className="text-soft">Already seen</span><span /><span className="tabular text-right font-mono text-down">{item.breakdown.penalty.toFixed(3)}</span></div>
          )}
        </div>
        <button onClick={() => setWhy(false)} className="btn btn-outline mt-5 h-10 w-full rounded-full text-sm font-medium">Close</button>
      </div>

      {/* Hidden: the post cancels rather than vanishing, until the feed re-ranks. */}
      <div aria-hidden={!hiding} className={`absolute inset-0 z-20 grid place-items-center bg-void/85 p-8 text-center transition-opacity duration-300 ${hiding ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div>
          <EyeOff className="mx-auto mb-3 text-soft" />
          <p className="font-semibold">Hidden</p>
          <p className="mt-1 text-sm text-soft">Posts like this one are being ranked lower.</p>
        </div>
      </div>
    </article>
  )
}

function RailBtn({ label, pressed, on, disabled, onClick, text, children }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={pressed} title={label}
      className={`rail-btn btn flex flex-col items-center gap-0.5 ${on ? 'on' : ''}`}>
      <span className="disc glyph grid h-12 w-12 place-items-center rounded-full">{children}</span>
      <span className="glyph text-[11px] font-semibold tabular">{text}</span>
    </button>
  )
}

function EnginePanel({ feed, active, moves, who, profile, prevAff, dwell, trending, onSurge, evalData, onGo, loading, onRefresh, mobile, interests, toast }) {
  const tabs = [['live', 'Live'], ['trending', 'Trending'], ['results', 'Results'], ...(interests ? [['interests', 'Interests']] : [])]
  const [tab, setTab] = useState('live')
  const label = feed && { 'cold-start': 'Cold start', 'warming-up': 'Learning your taste', personalised: 'Personalised' }[feed.mode]
  function onTabKey(e) {
    const i = tabs.findIndex(([k]) => k === tab)
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = tabs[(i + d + tabs.length) % tabs.length][0]
    setTab(n); document.getElementById(`tab-${n}`)?.focus()
  }
  return (
    <div className={`px-5 ${mobile ? 'pt-2 pb-8' : 'pt-6 pb-6'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="display text-[26px] leading-none font-bold tracking-[0.02em]">The engine</h2>
          {feed ? (
            <p className="mt-2 text-[12px] text-faint tabular">
              <span className={feed.mode === 'personalised' ? 'font-semibold text-up' : 'font-semibold text-soft'}>{label}</span>
              {' · '}{Math.round(feed.confidence * 100)}% confidence · {feed.total} ranked in {feed.tookMs} ms
            </p>
          ) : <p className="mt-2 text-[12px] text-faint">Ranking…</p>}
        </div>
        {!mobile && (
          <button onClick={onRefresh} disabled={loading} aria-label="Refresh feed" title="Refresh feed"
            className="btn btn-quiet grid h-9 w-9 shrink-0 place-items-center rounded-full"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
        )}
      </div>

      {!mobile && (
        <div aria-live="polite" className="reveal" style={{ gridTemplateRows: toast ? '1fr' : '0fr' }}>
          <div>
            <p className="mt-4 flex items-center gap-2 rounded-[12px] bg-sand/12 px-3.5 py-2.5 text-[13px] font-medium text-sand-hi">
              <Sparkles size={14} aria-hidden className="shrink-0" />{toast}
            </p>
          </div>
        </div>
      )}

      <div role="tablist" aria-label="Engine views" onKeyDown={onTabKey} className="mt-5 flex gap-1 rounded-full border border-line p-1">
        {tabs.map(([k, name]) => (
          <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls={`panel-${k}`} tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)} className="tab btn h-8 flex-1 rounded-full text-[13px] font-medium">{name}</button>
        ))}
      </div>

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="mt-5">
        {tab === 'live' && (
          <>
            {feed?.note && <p className="mb-4 rounded-[12px] bg-slate px-3.5 py-2.5 text-[13px] leading-snug text-soft">{feed.note}</p>}
            <UpNext feed={feed} active={active} moves={moves} who={who} onGo={onGo} />
            {profile && <Taste profile={profile} prev={prevAff} learned={dwell.learned} tracking={dwell.enabled} />}
          </>
        )}
        {tab === 'trending' && <Trending topics={trending} onSurge={onSurge} />}
        {tab === 'results' && (evalData?.strategies ? <Scorecard data={evalData} /> : <p className="text-sm text-soft">Loading the offline evaluation…</p>)}
        {tab === 'interests' && interests}
      </div>
    </div>
  )
}

function UpNext({ feed, active, moves, who, onGo }) {
  const listRef = useRef(null)
  const items = feed ? feed.items.slice(active + 1, active + 7) : []
  useFlip(listRef, items.map((i) => i.id).join())
  return (
    <section>
      <h3 className="text-[13px] font-semibold text-soft">Up next for {who || 'you'}</h3>
      {!feed ? (
        <div className="mt-3 space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-14 rounded-[12px]" />)}</div>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-faint">That's the end of this page.</p>
      ) : (
        <ol ref={listRef} className="mt-2 -mx-2">
          {items.map((item) => {
            const i = feed.items.indexOf(item)
            const mv = moves[item.id]
            return (
              <li key={item.id} data-id={item.id} className={typeof mv === 'number' && mv > 0 ? 'flash-up rounded-[12px]' : ''}>
                <button onClick={() => onGo(i)} className="btn flex w-full items-center gap-3 rounded-[12px] px-2 py-1.5 text-left hover:bg-slate">
                  <span className="display w-7 shrink-0 text-right text-[24px] leading-none font-semibold text-soft">{item.rank}</span>
                  <span aria-hidden className="field relative h-12 w-9 shrink-0 overflow-hidden rounded-[6px]" style={item.media?.src ? undefined : { background: field(item.topics[0]) }}>
                    {item.media?.src && <img src={item.media.src} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-text">@{item.author}</span>
                    <span className="block truncate text-[12px] text-faint">{item.text}</span>
                  </span>
                  <span className="w-9 shrink-0 text-right"><Move move={mv} /></span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

function Taste({ profile, prev, learned, tracking: dwellOn }) {
  const entries = Object.entries(profile.affinities).filter(([, v]) => Math.abs(v) >= 0.01).slice(0, 7)
  const max = Math.max(0.6, ...entries.map(([, v]) => Math.abs(v)))
  const tracking = Object.keys(prev).length > 0
  return (
    <section className="mt-7 border-t border-line pt-5">
      <h3 className="text-[13px] font-semibold text-soft">Your taste, live</h3>
      <p className="mt-1 text-xs leading-snug text-faint">Session signals fade in about 30 minutes, learned ones in about 6 hours.</p>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-soft">No signals yet. Like, share or skip a post and watch this move.</p>
      ) : (
        <ul className="mt-3.5 space-y-2.5">
          {entries.map(([t, v]) => {
            const d = tracking ? v - (prev[t] ?? 0) : 0
            return (
              <li key={t} className="grid grid-cols-[64px_1fr_46px] items-center gap-2.5 text-xs">
                <span className="truncate font-medium text-text">#{t}</span>
                <div className="h-1.5 overflow-hidden rounded-full bg-slate">
                  <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${(Math.abs(v) / max) * 100}%`, background: v >= 0 ? 'var(--color-sand)' : 'var(--color-mist)' }} />
                </div>
                <span className="tabular text-right font-mono">
                  {Math.abs(d) >= 0.01 ? <span className={d > 0 ? 'text-up' : 'text-down'}>{d > 0 ? '+' : ''}{d.toFixed(2)}</span> : <span className="text-faint">{v.toFixed(2)}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {profile.topCreators.some((c) => c.weight > 0) && (
        <p className="mt-4 text-xs text-faint">Creators you like: <span className="text-soft">{profile.topCreators.filter((c) => c.weight > 0).map((c) => '@' + c.author).join(', ')}</span></p>
      )}
      <p className="mt-2 text-xs text-faint tabular">{profile.counts.liked} liked · {profile.counts.shared} shared · {profile.counts.hidden} hidden</p>
      {dwellOn && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-faint tabular" aria-live="polite">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-up" />
          {learned > 0 ? <>Learning from <span className="font-semibold text-text">{learned}</span> {learned === 1 ? 'post' : 'posts'} you read</> : 'Posts you read for a second count as a signal'}
        </p>
      )}
    </section>
  )
}

function Trending({ topics, onSurge }) {
  const [surging, setSurging] = useState('')
  const top = topics[0]?.score || 1
  return (
    <section>
      <h3 className="text-[13px] font-semibold text-soft">Trending on Kurio</h3>
      <p className="mt-1 text-xs leading-snug text-faint">Counts distinct people, not clicks. 20-minute half-life, re-ranked every minute.</p>
      {topics.length === 0 ? <p className="mt-3 text-sm text-faint">Loading…</p> : (
        <ol className="mt-3">
          {topics.slice(0, 8).map((t) => (
            <li key={t.topic} className="flex items-center gap-3 py-1.5">
              <span className="display w-6 text-right text-[22px] leading-none font-semibold text-soft">{t.rank}</span>
              <span className="text-[14px] font-medium">#{t.topic}</span>
              <span className="w-7"><Move move={t.movement || undefined} /></span>
              <span className="ml-auto h-1.5 w-20 overflow-hidden rounded-full bg-slate"><span className="block h-full rounded-full bg-soft transition-[width] duration-700" style={{ width: `${(t.score / top) * 100}%` }} /></span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-6 border-t border-line pt-5">
        <h3 className="text-[13px] font-semibold text-soft">Simulate breaking news</h3>
        <p className="mt-1 mb-3 text-xs text-faint">Sends a burst of activity from many accounts.</p>
        <div className="flex flex-wrap gap-1.5">
          {TOPICS.map((t) => (
            <button key={t} onClick={async () => { setSurging(t); await onSurge(t); setSurging('') }} disabled={!!surging} aria-label={`Simulate surge in ${t}`}
              className="chip btn inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium">
              {surging === t ? <Loader2 size={12} className="animate-spin" /> : <Flame size={12} aria-hidden />}{t}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

function Scorecard({ data }) {
  const r = data.strategies.kurio, p = data.strategies.popularity
  if (!r || !p) return <p className="text-sm text-soft">The evaluation is being recomputed. Check back in a minute.</p>
  const rows = [
    ['Relevance', 'nDCG@10', r.ndcg10, p.ndcg10, (v) => v.toFixed(2)],
    ['Catalogue shown', 'coverage', r.coverage, p.coverage, (v) => `${Math.round(v * 100)}%`],
    ['Adapts to a new taste', 'within 10 actions', r.adaptReached, p.adaptReached, (v) => `${Math.round(v * 100)}%`],
  ]
  return (
    <section>
      <h3 className="text-[13px] font-semibold text-soft">Kurio vs a popularity feed</h3>
      <p className="mt-1 text-xs leading-snug text-faint">Offline test on 60 simulated users with hidden tastes, served live from /eval.</p>
      <div className="mt-5 space-y-6">
        {rows.map(([label, unit, a, b, f]) => (
          <div key={label}>
            <span className="text-[13px] text-text">{label} <span className="text-faint">· {unit}</span></span>
            <div className="mt-2 flex items-end gap-4">
              <span className="display text-[44px] leading-none font-semibold text-sand">{f(a)}</span>
              <span className="mb-1 text-[13px] text-faint tabular">vs {f(b)} popular-first</span>
            </div>
            <div className="mt-2 space-y-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-slate"><div className="h-full rounded-full bg-sand" style={{ width: `${Math.min(100, a * 100)}%` }} /></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate"><div className="h-full rounded-full bg-faint/60" style={{ width: `${Math.min(100, b * 100)}%` }} /></div>
            </div>
          </div>
        ))}
      </div>
    </section>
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
    <section>
      <div className="flex items-center justify-between">
        <h2 className="text-[13px] font-semibold text-soft">Interests</h2>
        {saving && <Loader2 size={13} className="animate-spin text-faint" />}
      </div>
      <p className="mt-1 mb-3 text-xs text-faint">Tap to follow, again to mute, again to clear.</p>
      <div className="flex flex-wrap gap-1.5">
        {TOPICS.map((t) => {
          const s = state(t)
          return (
            <button key={t} onClick={() => cycle(t)} disabled={saving} aria-label={`${t}: ${s === 'on' ? 'following' : s === 'muted' ? 'muted' : 'not following'}`}
              className={`chip btn h-8 rounded-full px-3 text-xs font-medium ${s === 'on' ? 'on' : s === 'muted' ? 'muted' : ''}`}>
              {t}
            </button>
          )
        })}
      </div>
      <button onClick={onReset} className="btn btn-quiet mt-3 -ml-2 inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-xs font-medium"><RotateCcw size={12} /> Reset this user's history</button>
    </section>
  )
}
