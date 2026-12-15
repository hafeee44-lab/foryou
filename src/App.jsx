import { useCallback, useEffect, useRef, useState } from 'react'
import { Heart, Repeat2, ThumbsDown, EyeOff, RefreshCw, Sparkles, Flame, RotateCcw, ChevronDown, ArrowUp, ArrowDown, Compass, UserPlus, Code2, Loader2, AlertTriangle, Users, Gauge } from 'lucide-react'
import { api, API } from './api'

const TOPICS = ['ai', 'cricket', 'gaming', 'food', 'travel', 'fitness', 'music', 'space', 'finance', 'design']
const TOPIC_HUE = { ai: 250, cricket: 145, gaming: 290, food: 40, travel: 200, fitness: 15, music: 330, space: 230, finance: 95, design: 60 }
const hue = (t) => TOPIC_HUE[t] ?? 50
// Score components, shaded within the brown family so the breakdown reads as one system.
const PARTS = [
  ['interest', 'Your interests', '#e2a57c'],
  ['social', 'People like you', '#c67c4e'],
  ['creator', 'Creator affinity', '#a8774f'],
  ['quality', 'Engagement value', '#d6b58c'],
  ['recency', 'Freshness', '#9c8f84'],
  ['trending', 'Trending boost', '#7d746c'],
]

function ago(iso) {
  const h = (Date.now() - new Date(iso).getTime()) / 3600e3
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`
  if (h < 24) return `${Math.floor(h)}h`
  return `${Math.floor(h / 24)}d`
}
const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))

function TopicChip({ t }) {
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium"
      style={{ background: `oklch(0.32 0.035 ${hue(t)} / 0.55)`, color: `oklch(0.84 0.06 ${hue(t)})`, boxShadow: `inset 0 0 0 1px oklch(0.6 0.05 ${hue(t)} / 0.18)` }}>
      #{t}
    </span>
  )
}

function Avatar({ name, size = 40 }) {
  const h = 20 + ([...name].reduce((s, c) => s + c.charCodeAt(0), 0) % 50) // warm hues only
  return (
    <div aria-hidden className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{ width: size, height: size, fontSize: size * 0.4, color: '#1a120c', background: `linear-gradient(145deg, oklch(0.8 0.07 ${h}), oklch(0.58 0.09 ${h}))`, boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.35)' }}>
      {name.replace(/[^a-z]/gi, '')[0]?.toUpperCase() || '?'}
    </div>
  )
}

function Panel({ title, sub, icon: Icon, children, className = '' }) {
  return (
    <section className={`glass rounded-3xl p-5 ${className}`}>
      <div className="flex items-center gap-2">
        {Icon && <Icon size={15} className="text-accent-2" />}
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
  const [loadingMore, setLoadingMore] = useState(false)
  const ranksRef = useRef({})
  const profileRef = useRef(null)
  const toastTimer = useRef(0)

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
    setUserId(uid); try { localStorage.setItem('ripple:user', uid) } catch { /* private mode */ }
    setLoading(true); setFeed(null); ranksRef.current = {}; profileRef.current = null
    load(uid)
  }

  async function act(item, type) {
    setBusy((b) => ({ ...b, [item.id]: type }))
    try {
      const r = await api('POST', '/events', { userId, postId: item.id, type })
      const verb = { like: 'Liked', share: 'Shared', skip: 'Showing less like', hide: 'Hid' }[type]
      flash(r.duplicate ? 'Already counted. No change' : `${verb} a #${item.topics[0]} post. Feed re-ranked`)
      await refresh(userId, { track: true })
    } catch (e) { flash(e.message) } finally { setBusy((b) => ({ ...b, [item.id]: null })) }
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
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/60 backdrop-blur-2xl backdrop-saturate-150">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            <span className="display text-[17px] font-semibold">Ripple</span>
          </div>
          <div className="glass-btn hidden items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-muted md:flex">
            <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-up opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-up" /></span>
            Live on AWS · Sydney
          </div>
          <a href={`${API}/`} target="_blank" rel="noreferrer" className="glass-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium">
            <Code2 size={15} /> API
          </a>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1280px] gap-6 px-4 py-6 lg:grid-cols-[264px_minmax(0,1fr)_312px] lg:py-8">
        {/* Left rail: who you are + what you follow */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          <section className="glass rounded-3xl p-3">
            <h2 className="px-2 pt-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Viewing as</h2>
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto lg:flex-col lg:overflow-visible">
              {users.filter((u) => u.persona || u.userId === userId).map((u) => {
                const on = u.userId === userId
                return (
                  <button key={u.userId} onClick={() => switchUser(u.userId)} aria-pressed={on} aria-label={`View feed as ${u.name}`}
                    className={`flex min-w-[180px] items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition lg:min-w-0 ${on ? 'bg-white/[0.09] shadow-[inset_0_1px_0_rgb(255_255_255/0.08)] ring-1 ring-white/10' : 'hover:bg-white/[0.04]'}`}>
                    <Avatar name={u.name} size={34} />
                    <span className="min-w-0">
                      <span className={`block text-sm font-medium ${on ? 'text-ink' : 'text-ink/85'}`}>{u.name}</span>
                      <span className="block truncate text-xs text-muted">{u.persona ? u.bio : `@${u.userId}`}</span>
                    </span>
                  </button>
                )
              })}
              <button onClick={newUser} className="flex min-w-[160px] items-center gap-2 rounded-2xl border border-dashed border-white/12 px-3 py-2.5 text-sm text-muted transition hover:border-accent/60 hover:text-ink lg:min-w-0">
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
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-accent-2">{current ? `Ranked for ${current.name}` : 'Your feed'}</p>
              <h1 className="display mt-1 text-[34px] leading-none font-bold">For You</h1>
              {feed && <ModeLine feed={feed} />}
            </div>
            <button onClick={() => { setLoading(true); load(userId, { track: true }) }} aria-label="Refresh feed" className="glass-btn grid h-10 w-10 shrink-0 place-items-center rounded-full">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>

          {feed?.note && <p className="glass mb-4 rounded-2xl px-4 py-3 text-sm text-muted">{feed.note}</p>}

          {error ? (
            <div role="alert" className="card rounded-3xl p-10 text-center">
              <AlertTriangle className="mx-auto mb-3 text-accent" />
              <p className="font-medium">Couldn't load the feed</p>
              <p className="mt-1 text-sm text-muted">{error}</p>
              <button onClick={() => { setLoading(true); load(userId) }} className="brown-btn mt-5 rounded-full px-5 py-2 text-sm font-semibold">Try again</button>
            </div>
          ) : !feed ? (
            <div className="space-y-3" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="card h-40 animate-pulse rounded-3xl" />)}</div>
          ) : feed.items.length === 0 ? (
            <div className="card rounded-3xl p-12 text-center">
              <p className="display text-lg font-semibold">Nothing left to show</p>
              <p className="mt-1 text-sm text-muted">You've hidden or muted everything. Reset this user to start over.</p>
              <button onClick={resetUser} className="brown-btn mt-5 rounded-full px-5 py-2 text-sm font-semibold">Reset user</button>
            </div>
          ) : (
            <ol className="space-y-3">
              {feed.items.map((item) => <PostCard key={item.id} item={item} move={moves[item.id]} busy={busy[item.id]} onAct={act} />)}
            </ol>
          )}
          {feed?.hasMore && feed.items.length > 0 && (
            <button onClick={loadMore} disabled={loadingMore} className="glass-btn mt-4 w-full rounded-2xl py-3.5 text-sm font-medium disabled:opacity-60">
              {loadingMore ? 'Loading…' : 'Keep scrolling'}
            </button>
          )}
        </section>

        {/* Right rail: taste, trending, scorecard */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          {profile && <TastePanel profile={profile} prev={prevAff} />}
          <TrendingPanel topics={trending} onSurge={surge} />
          {evalData?.strategies && <Scorecard data={evalData} />}
        </aside>
      </main>

      <div aria-live="polite" className={`glass fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-full px-5 py-2.5 text-sm font-medium text-ink transition duration-300 ${toast ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'}`}>
        {toast}
      </div>
    </div>
  )
}

function ModeLine({ feed }) {
  const label = { 'cold-start': 'Cold start', 'warming-up': 'Learning your taste', personalised: 'Personalised' }[feed.mode]
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span className={`rounded-full px-2.5 py-1 font-semibold ${feed.mode === 'personalised' ? 'bg-accent-soft text-accent-2' : 'bg-white/[0.07] text-ink/80'}`}>{label}</span>
      <span className="glass-btn rounded-full px-2.5 py-1 tabular">{Math.round(feed.confidence * 100)}% confidence</span>
      <span className="glass-btn rounded-full px-2.5 py-1 tabular">{feed.total} posts ranked in {feed.tookMs} ms</span>
    </div>
  )
}

function PostCard({ item, move, busy, onAct }) {
  const [open, setOpen] = useState(false)
  const max = 0.5
  return (
    <li className={`card rise rounded-3xl p-5 transition hover:border-white/12 ${move === 'new' || move > 0 ? 'glow' : ''}`}>
      <div className="flex gap-3.5">
        <Avatar name={item.author} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="font-semibold">@{item.author}</span>
            <span className="text-faint">{ago(item.createdAt)}</span>
            {item.slot === 'explore' && <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 text-[11px] font-medium text-accent-2 ring-1 ring-accent/30"><Compass size={11} /> Exploring</span>}
            <span className="ml-auto flex items-center gap-2"><Move move={move} /><span className="tabular font-mono text-xs text-faint">#{item.rank}</span></span>
          </div>
          <p className="mt-2 text-[16px] leading-relaxed text-ink/95">{item.text}</p>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {item.topics.map((t) => <TopicChip key={t} t={t} />)}
            <span className="ml-1 text-xs text-faint tabular">{fmt(item.stats.likes)} likes · {fmt(item.stats.shares)} shares</span>
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-[13px] text-accent-2"><Sparkles size={13} className="shrink-0" /><span className="truncate">{item.reasons[0]}</span></p>
          <div className="mt-3.5 flex items-center gap-2">
            <IconBtn label="Like" icon={Heart} active={item.state.liked} busy={busy === 'like'} onClick={() => onAct(item, 'like')} />
            <IconBtn label="Share" icon={Repeat2} active={item.state.shared} busy={busy === 'share'} onClick={() => onAct(item, 'share')} />
            <IconBtn label="Show less" icon={ThumbsDown} busy={busy === 'skip'} onClick={() => onAct(item, 'skip')} />
            <IconBtn label="Hide" icon={EyeOff} busy={busy === 'hide'} onClick={() => onAct(item, 'hide')} />
            <button onClick={() => setOpen((o) => !o)} aria-expanded={open}
              className="glass-btn ml-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-ink/90">
              Why this post? <ChevronDown size={13} className={`transition ${open ? 'rotate-180' : ''}`} />
            </button>
          </div>
          {open && (
            <div className="mt-4 rounded-2xl bg-black/35 p-4 ring-1 ring-white/[0.06]">
              <ul className="mb-4 space-y-1.5 text-sm text-ink/90">{item.reasons.map((r) => <li key={r} className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent" />{r}</li>)}</ul>
              <div className="space-y-2">
                {PARTS.map(([k, label, color]) => (item.breakdown[k] ?? 0) !== 0 && (
                  <div key={k} className="grid grid-cols-[118px_1fr_52px] items-center gap-3 text-xs">
                    <span className="text-muted">{label}</span>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, (Math.abs(item.breakdown[k]) / max) * 100))}%`, background: color }} /></div>
                    <span className="tabular text-right font-mono text-ink/90">{item.breakdown[k] >= 0 ? '+' : ''}{item.breakdown[k].toFixed(3)}</span>
                  </div>
                ))}
                {(item.breakdown.negative ?? 0) < 0 && (
                  <div className="grid grid-cols-[118px_1fr_52px] gap-3 text-xs"><span className="text-muted">Not-for-you risk</span><span /><span className="tabular text-right font-mono text-down">{item.breakdown.negative.toFixed(3)}</span></div>
                )}
                {item.breakdown.penalty < 0 && (
                  <div className="grid grid-cols-[118px_1fr_52px] gap-3 text-xs"><span className="text-muted">Already seen</span><span /><span className="tabular text-right font-mono text-down">{item.breakdown.penalty.toFixed(3)}</span></div>
                )}
                <div className="grid grid-cols-[118px_1fr_52px] gap-3 border-t border-white/[0.07] pt-2 text-xs font-semibold">
                  <span>Final score</span><span /><span className="tabular text-right font-mono text-accent-2">{item.score.toFixed(3)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </li>
  )
}

function Move({ move }) {
  if (move === undefined || move === 0) return null
  if (move === 'new') return <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold tracking-wide text-accent-2">NEW</span>
  return move > 0
    ? <span className="inline-flex items-center text-xs font-semibold text-up"><ArrowUp size={12} />{move}</span>
    : <span className="inline-flex items-center text-xs font-medium text-faint"><ArrowDown size={12} />{-move}</span>
}

function IconBtn({ label, icon: Icon, onClick, active, busy }) {
  return (
    <button onClick={onClick} disabled={!!busy} aria-label={label} title={label}
      className={`grid h-9 w-9 place-items-center rounded-full disabled:opacity-60 ${active ? 'brown-btn' : 'glass-btn text-ink/75 hover:text-ink'}`}>
      {busy ? <Loader2 size={15} className="animate-spin" /> : <Icon size={15} strokeWidth={2} fill={active && label === 'Like' ? 'currentColor' : 'none'} />}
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
    <section className="glass rounded-3xl p-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Interests</h2>
        {saving && <Loader2 size={13} className="animate-spin text-muted" />}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {TOPICS.map((t) => {
          const s = state(t)
          return (
            <button key={t} onClick={() => cycle(t)} disabled={saving} aria-label={`${t}: ${s === 'on' ? 'following' : s === 'muted' ? 'muted' : 'not following'}`}
              className={`rounded-full px-3 py-1.5 text-xs font-medium disabled:opacity-60 ${s === 'on' ? 'brown-btn' : s === 'muted' ? 'glass-btn text-faint line-through' : 'glass-btn text-ink/80'}`}>
              #{t}
            </button>
          )
        })}
      </div>
      <p className="mt-3 px-1 text-xs leading-relaxed text-faint">Tap to follow · again to mute · again to clear</p>
      <button onClick={onReset} className="mt-2 inline-flex items-center gap-1.5 px-1 text-xs font-medium text-muted transition hover:text-ink"><RotateCcw size={12} /> Reset this user's history</button>
    </section>
  )
}

function TastePanel({ profile, prev }) {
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
                <span className="font-medium text-ink/90">#{t}</span>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${(Math.abs(v) / max) * 100}%`, background: v >= 0 ? 'linear-gradient(90deg, #a8774f, #e2a57c)' : '#4a4440' }} />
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
            <li key={t.topic} className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-sm">
              <span className="w-4 text-xs text-faint tabular">{t.rank}</span>
              <span className="font-medium">#{t.topic}</span>
              {t.movement > 0 && <span className="inline-flex items-center text-xs font-semibold text-up"><ArrowUp size={11} />{t.movement}</span>}
              {t.movement < 0 && <span className="inline-flex items-center text-xs text-faint"><ArrowDown size={11} />{-t.movement}</span>}
              <span className="ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-white/[0.06]"><span className="block h-full rounded-full bg-gradient-to-r from-[#a8774f] to-[#e2a57c]" style={{ width: `${t.score * 100}%` }} /></span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4 border-t border-white/[0.07] pt-4">
        <p className="mb-2.5 text-xs text-muted">Simulate breaking news</p>
        <div className="flex flex-wrap gap-1.5">
          {TOPICS.map((t) => (
            <button key={t} onClick={async () => { setSurging(t); await onSurge(t); setSurging('') }} disabled={!!surging} aria-label={`Simulate surge in ${t}`}
              className="glass-btn inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-ink/80 disabled:opacity-60">
              {surging === t ? <Loader2 size={11} className="animate-spin" /> : <Flame size={11} className="text-accent-2" />}{t}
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
            <div className="mb-1.5 flex justify-between text-xs"><span className="text-muted">{label}</span><span className="tabular font-mono"><span className="text-accent-2">{f(a)}</span><span className="text-faint"> vs {f(b)}</span></span></div>
            <div className="space-y-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full bg-gradient-to-r from-[#a8774f] to-[#e2a57c]" style={{ width: `${Math.min(100, a * 100)}%` }} /></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full bg-white/25" style={{ width: `${Math.min(100, b * 100)}%` }} /></div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-3 text-[11px] text-faint"><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-3 rounded-full bg-accent-2" />Ripple</span><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-3 rounded-full bg-white/25" />Most popular first</span></p>
    </Panel>
  )
}
