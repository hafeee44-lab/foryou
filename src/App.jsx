import { useCallback, useEffect, useRef, useState } from 'react'
import { Heart, Repeat2, ThumbsDown, EyeOff, RefreshCw, Sparkles, Flame, RotateCcw, ChevronDown, ArrowUp, ArrowDown, Compass, UserPlus, Code2, Loader2, AlertTriangle } from 'lucide-react'
import { api, API } from './api'

const TOPICS = ['ai', 'cricket', 'gaming', 'food', 'travel', 'fitness', 'music', 'space', 'finance', 'design']
const TOPIC_HUE = { ai: 250, cricket: 140, gaming: 285, food: 25, travel: 195, fitness: 0, music: 320, space: 225, finance: 95, design: 45 }
const hue = (t) => TOPIC_HUE[t] ?? 30
const PARTS = [
  ['interest', 'Interest match', '#e0592f'],
  ['creator', 'Creator affinity', '#b4532a'],
  ['recency', 'Freshness', '#4b7f6a'],
  ['quality', 'Engagement rate', '#5a6b8c'],
  ['trending', 'Trending boost', '#a68a2a'],
]

function ago(iso) {
  const h = (Date.now() - new Date(iso).getTime()) / 3600e3
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`
  if (h < 24) return `${Math.floor(h)}h`
  return `${Math.floor(h / 24)}d`
}
const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))

function TopicChip({ t, size = 'sm' }) {
  return (
    <span className={`inline-flex items-center rounded-full font-medium ${size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm'}`}
      style={{ background: `oklch(0.95 0.035 ${hue(t)})`, color: `oklch(0.42 0.09 ${hue(t)})` }}>#{t}</span>
  )
}

function Avatar({ name, size = 36 }) {
  const h = [...name].reduce((s, c) => s + c.charCodeAt(0), 0) % 360
  return (
    <div aria-hidden className="shrink-0 grid place-items-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, background: `oklch(0.55 0.08 ${h})`, fontSize: size * 0.4 }}>
      {name.replace(/[^a-z]/gi, '')[0]?.toUpperCase() || '?'}
    </div>
  )
}

export default function App() {
  const [users, setUsers] = useState([])
  const [userId, setUserId] = useState(() => { try { return localStorage.getItem('ripple:user') || 'ayesha' } catch { return 'ayesha' } })
  const [feed, setFeed] = useState(null)
  const [profile, setProfile] = useState(null)
  const [trending, setTrending] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [moves, setMoves] = useState({})
  const [prevAff, setPrevAff] = useState({})
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState({})
  const [loadingMore, setLoadingMore] = useState(false)
  const ranksRef = useRef({})
  const profileRef = useRef(null)

  const refresh = useCallback(async (uid, { track = false } = {}) => {
    const [f, p, t] = await Promise.all([
      api('GET', `/feed?userId=${encodeURIComponent(uid)}&limit=20`),
      api('GET', `/users/${encodeURIComponent(uid)}`),
      api('GET', '/trending'),
    ])
    const newRanks = Object.fromEntries(f.items.map((i) => [i.id, i.rank]))
    if (track) {
      const m = {}
      for (const i of f.items) {
        const before = ranksRef.current[i.id]
        m[i.id] = before ? before - i.rank : 'new'
      }
      setMoves(m)
    } else setMoves({})
    ranksRef.current = newRanks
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
    refresh(userId).catch((e) => setError(e.message)).finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function switchUser(uid) {
    if (uid === userId) return
    setUserId(uid); try { localStorage.setItem('ripple:user', uid) } catch { /* private mode */ }
    setLoading(true); setFeed(null); ranksRef.current = {}
    load(uid)
  }

  function flash(msg) { setToast(msg); clearTimeout(flash.t); flash.t = setTimeout(() => setToast(''), 3500) }

  async function act(item, type) {
    setBusy((b) => ({ ...b, [item.id]: type }))
    try {
      const r = await api('POST', '/events', { userId, postId: item.id, type })
      const verb = { like: 'Liked', share: 'Shared', skip: 'Showing less like', hide: 'Hid' }[type]
      flash(r.duplicate ? `Already ${type}d. No change` : `${verb} a #${item.topics[0]} post. Feed re-ranked`)
      await refresh(userId, { track: true })
    } catch (e) { flash(e.message) } finally { setBusy((b) => ({ ...b, [item.id]: null })) }
  }

  async function saveTopics(interests, muted) {
    try {
      await api('PUT', `/users/${encodeURIComponent(userId)}`, { interests, muted })
      await refresh(userId, { track: true })
      flash('Interests updated. Feed re-ranked')
    } catch (e) { flash(e.message) }
  }

  async function resetUser() {
    try { await api('POST', `/users/${encodeURIComponent(userId)}/reset`); await refresh(userId); flash('History cleared') } catch (e) { flash(e.message) }
  }

  async function newUser() {
    const uid = `guest-${Math.random().toString(36).slice(2, 7)}`
    try {
      await api('POST', '/users', { userId: uid, name: 'New visitor', interests: [] })
      const d = await api('GET', '/users'); setUsers(d.users)
      switchUser(uid)
      flash('New user: cold start, no history yet')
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
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            <span className="text-lg font-semibold tracking-tight">Ripple</span>
            <span className="ml-2 hidden text-sm text-muted sm:inline">The feed that explains itself</span>
          </div>
          <a href={`${API}/`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:border-ink/30">
            <Code2 size={15} /> Public API
          </a>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1240px] gap-6 px-4 py-6 lg:grid-cols-[250px_minmax(0,1fr)_300px]">
        {/* Left: who + interests */}
        <aside className="min-w-0 space-y-5 lg:sticky lg:top-20 lg:self-start">
          <section>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Viewing as</h2>
            <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {users.filter((u) => u.persona || u.userId === userId).map((u) => (
                <button key={u.userId} onClick={() => switchUser(u.userId)} aria-pressed={u.userId === userId} aria-label={`View feed as ${u.name}`}
                  className={`flex min-w-[170px] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition lg:min-w-0 ${u.userId === userId ? 'bg-surface shadow-sm ring-1 ring-line' : 'hover:bg-surface/60'}`}>
                  <Avatar name={u.name} size={32} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{u.name}</span>
                    <span className="block truncate text-xs text-muted">{u.persona ? u.bio : `@${u.userId}`}</span>
                  </span>
                </button>
              ))}
              <button onClick={newUser} className="flex min-w-[150px] items-center gap-2 rounded-xl border border-dashed border-line px-2.5 py-2 text-sm text-muted hover:border-ink/30 hover:text-ink lg:min-w-0">
                <UserPlus size={16} /> New user (cold start)
              </button>
            </div>
          </section>
          {profile && <InterestEditor key={userId} profile={profile} onSave={saveTopics} onReset={resetUser} />}
        </aside>

        {/* Center: feed */}
        <section aria-label="For You feed" className="min-w-0">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">For You{current ? <span className="text-muted">, {current.name}</span> : null}</h1>
              {feed && <ModeLine feed={feed} />}
            </div>
            <button onClick={() => { setLoading(true); load(userId, { track: true }) }} aria-label="Refresh feed"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:border-ink/30">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>

          {feed?.note && <p className="mb-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">{feed.note}</p>}

          {error ? (
            <div role="alert" className="rounded-2xl border border-line bg-surface p-8 text-center">
              <AlertTriangle className="mx-auto mb-2 text-accent" />
              <p className="font-medium">Couldn't load the feed</p>
              <p className="mt-1 text-sm text-muted">{error}</p>
              <button onClick={() => { setLoading(true); load(userId) }} className="mt-4 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white">Try again</button>
            </div>
          ) : !feed ? (
            <div className="space-y-3" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-surface/70" />)}</div>
          ) : feed.items.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-10 text-center">
              <p className="font-medium">Your feed is empty</p>
              <p className="mt-1 text-sm text-muted">You've hidden or muted everything. Reset this user to start over.</p>
              <button onClick={resetUser} className="mt-4 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white">Reset user</button>
            </div>
          ) : (
            <ol className="space-y-3">
              {feed.items.map((item) => <PostCard key={item.id} item={item} move={moves[item.id]} busy={busy[item.id]} onAct={act} />)}
            </ol>
          )}
          {feed?.hasMore && feed.items.length > 0 && (
            <button onClick={loadMore} disabled={loadingMore} className="mt-4 w-full rounded-xl border border-line bg-surface py-3 text-sm font-medium hover:border-ink/30 disabled:opacity-60">
              {loadingMore ? 'Loading…' : 'Keep scrolling'}
            </button>
          )}
        </section>

        {/* Right: taste + trending */}
        <aside className="min-w-0 space-y-5 lg:sticky lg:top-20 lg:self-start">
          {profile && <TastePanel profile={profile} prev={prevAff} />}
          <TrendingPanel topics={trending} onSurge={surge} />
        </aside>
      </main>

      <div aria-live="polite" className={`fixed bottom-5 left-1/2 z-30 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm text-white shadow-lg transition ${toast ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        {toast}
      </div>
    </div>
  )
}

function ModeLine({ feed }) {
  const label = { 'cold-start': 'Cold start', 'warming-up': 'Learning your taste', personalised: 'Personalised' }[feed.mode]
  return (
    <div className="mt-1 flex items-center gap-2 text-sm text-muted">
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${feed.mode === 'personalised' ? 'bg-accent-soft text-accent' : 'bg-line text-ink/70'}`}>{label}</span>
      <span className="tabular">confidence {Math.round(feed.confidence * 100)}%</span>
      <span aria-hidden>·</span>
      <span className="tabular">{feed.total} posts ranked in {feed.tookMs} ms</span>
    </div>
  )
}

function PostCard({ item, move, busy, onAct }) {
  const [open, setOpen] = useState(false)
  const maxPart = 0.6
  return (
    <li className={`rise rounded-2xl border border-line bg-surface p-4 ${move === 'new' || move > 0 ? 'flash' : ''}`}>
      <div className="flex gap-3">
        <Avatar name={item.author} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 text-sm">
            <span className="font-semibold">@{item.author}</span>
            <span className="text-faint">· {ago(item.createdAt)}</span>
            {item.slot === 'explore' && <span className="inline-flex items-center gap-1 rounded-full bg-[oklch(0.95_0.04_195)] px-2 py-0.5 text-xs font-medium text-[oklch(0.42_0.08_195)]"><Compass size={12} /> Exploring</span>}
            <span className="ml-auto flex items-center gap-2">
              <Move move={move} />
              <span className="tabular font-mono text-xs text-faint" title="Rank">#{item.rank}</span>
            </span>
          </div>
          <p className="mt-1.5 text-[15px] leading-relaxed">{item.text}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {item.topics.map((t) => <TopicChip key={t} t={t} />)}
            <span className="ml-1 text-xs text-faint tabular">{fmt(item.stats.likes)} likes · {fmt(item.stats.shares)} shares</span>
          </div>
          <div className="mt-3 flex items-center gap-1 border-t border-line pt-2.5">
            <ActBtn label="Like" icon={Heart} active={item.state.liked} activeClass="text-accent" busy={busy === 'like'} onClick={() => onAct(item, 'like')} />
            <ActBtn label="Share" icon={Repeat2} active={item.state.shared} activeClass="text-[#4b7f6a]" busy={busy === 'share'} onClick={() => onAct(item, 'share')} />
            <ActBtn label="Show less" icon={ThumbsDown} busy={busy === 'skip'} onClick={() => onAct(item, 'skip')} />
            <ActBtn label="Hide" icon={EyeOff} busy={busy === 'hide'} onClick={() => onAct(item, 'hide')} />
            <button onClick={() => setOpen((o) => !o)} aria-expanded={open}
              className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted hover:bg-canvas hover:text-ink">
              <Sparkles size={13} /> Why this post? <ChevronDown size={13} className={`transition ${open ? 'rotate-180' : ''}`} />
            </button>
          </div>
          {!open && <p className="mt-1 text-xs text-muted">{item.reasons[0]}</p>}
          {open && (
            <div className="mt-3 rounded-xl bg-canvas p-3">
              <ul className="mb-3 space-y-1 text-sm">{item.reasons.map((r) => <li key={r}>• {r}</li>)}</ul>
              <div className="space-y-1.5">
                {PARTS.map(([k, label, color]) => (
                  <div key={k} className="grid grid-cols-[110px_1fr_48px] items-center gap-2 text-xs">
                    <span className="text-muted">{label}</span>
                    <div className="h-1.5 rounded-full bg-line"><div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, (item.breakdown[k] / maxPart) * 100))}%`, background: color }} /></div>
                    <span className="tabular text-right font-mono">{item.breakdown[k] >= 0 ? '+' : ''}{item.breakdown[k].toFixed(3)}</span>
                  </div>
                ))}
                {item.breakdown.penalty < 0 && (
                  <div className="grid grid-cols-[110px_1fr_48px] items-center gap-2 text-xs">
                    <span className="text-muted">Already seen</span><span />
                    <span className="tabular text-right font-mono text-accent">{item.breakdown.penalty.toFixed(3)}</span>
                  </div>
                )}
                <div className="grid grid-cols-[110px_1fr_48px] gap-2 border-t border-line pt-1.5 text-xs font-semibold">
                  <span>Score</span><span /><span className="tabular text-right font-mono">{item.score.toFixed(3)}</span>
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
  if (move === 'new') return <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-accent">NEW</span>
  return move > 0
    ? <span className="inline-flex items-center text-xs font-semibold text-[#2f7a52]"><ArrowUp size={12} />{move}</span>
    : <span className="inline-flex items-center text-xs font-semibold text-faint"><ArrowDown size={12} />{-move}</span>
}

function ActBtn({ label, icon: Icon, onClick, active, activeClass = '', busy }) {
  return (
    <button onClick={onClick} disabled={!!busy} aria-label={label} title={label}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-canvas disabled:opacity-60 ${active ? activeClass : 'text-muted hover:text-ink'}`}>
      {busy ? <Loader2 size={15} className="animate-spin" /> : <Icon size={15} fill={active && label === 'Like' ? 'currentColor' : 'none'} />}
      <span className="hidden sm:inline">{label}</span>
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
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Interests</h2>
        {saving && <Loader2 size={13} className="animate-spin text-muted" />}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {TOPICS.map((t) => {
          const s = state(t)
          return (
            <button key={t} onClick={() => cycle(t)} disabled={saving} aria-label={`${t}: ${s === 'on' ? 'following' : s === 'muted' ? 'muted' : 'not following'}`}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium transition disabled:opacity-60 ${s === 'on' ? 'border-ink bg-ink text-white' : s === 'muted' ? 'border-line text-faint line-through' : 'border-line bg-surface text-muted hover:border-ink/30 hover:text-ink'}`}>
              #{t}
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-faint">Tap to follow, tap again to mute, again to clear.</p>
      <button onClick={onReset} className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"><RotateCcw size={12} /> Reset this user's history</button>
    </section>
  )
}

function TastePanel({ profile, prev }) {
  const entries = Object.entries(profile.affinities).filter(([, v]) => Math.abs(v) >= 0.01).slice(0, 8)
  const max = Math.max(0.6, ...entries.map(([, v]) => Math.abs(v)))
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="text-sm font-semibold">Your taste right now</h2>
      <p className="mb-3 text-xs text-muted">Follows plus what you engage with. Learned signals fade over ~6 h.</p>
      {entries.length === 0 ? (
        <p className="text-sm text-muted">No signals yet. Like, share or skip a post and watch this change.</p>
      ) : (
        <ul className="space-y-2">
          {entries.map(([t, v]) => {
            const d = prev[t] !== undefined ? v - prev[t] : prev && Object.keys(prev).length ? v : 0
            return (
              <li key={t} className="grid grid-cols-[72px_1fr_56px] items-center gap-2 text-xs">
                <span className="font-medium">#{t}</span>
                <div className="h-2 rounded-full bg-canvas">
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${(Math.abs(v) / max) * 100}%`, background: v >= 0 ? `oklch(0.62 0.13 ${hue(t)})` : '#c9c5bc' }} />
                </div>
                <span className="tabular text-right font-mono">
                  {Math.abs(d) >= 0.01 ? <span className={d > 0 ? 'text-[#2f7a52]' : 'text-accent'}>{d > 0 ? '+' : ''}{d.toFixed(2)}</span> : v.toFixed(2)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {profile.topCreators.length > 0 && (
        <p className="mt-3 text-xs text-muted">Creators you like: {profile.topCreators.filter((c) => c.weight > 0).map((c) => '@' + c.author).join(', ') || 'none yet'}</p>
      )}
      <p className="mt-2 text-xs text-faint tabular">{profile.counts.liked} liked · {profile.counts.shared} shared · {profile.counts.hidden} hidden</p>
    </section>
  )
}

function TrendingPanel({ topics, onSurge }) {
  const [surging, setSurging] = useState('')
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="text-sm font-semibold">Trending on Ripple</h2>
      <p className="mb-3 text-xs text-muted">Live activity, 20-min half-life. Ranks snapshot every minute.</p>
      {topics.length === 0 ? <p className="text-sm text-muted">Loading…</p> : (
        <ol className="space-y-1">
          {topics.slice(0, 6).map((t) => (
            <li key={t.topic} className="group flex items-center gap-2 rounded-lg px-1.5 py-1 text-sm hover:bg-canvas">
              <span className="w-4 text-xs text-faint tabular">{t.rank}</span>
              <span className="font-medium">#{t.topic}</span>
              {t.movement > 0 && <span className="inline-flex items-center text-xs font-semibold text-[#2f7a52]"><ArrowUp size={11} />{t.movement}</span>}
              {t.movement < 0 && <span className="inline-flex items-center text-xs text-faint"><ArrowDown size={11} />{-t.movement}</span>}
              <span className="ml-auto h-1.5 w-14 rounded-full bg-canvas"><span className="block h-full rounded-full bg-[#a68a2a]" style={{ width: `${t.score * 100}%` }} /></span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 border-t border-line pt-3">
        <p className="mb-2 text-xs text-muted">Simulate breaking news in a topic:</p>
        <div className="flex flex-wrap gap-1.5">
          {TOPICS.map((t) => (
            <button key={t} onClick={async () => { setSurging(t); await onSurge(t); setSurging('') }} disabled={!!surging} aria-label={`Simulate surge in ${t}`}
              className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:border-[#a68a2a] hover:text-ink disabled:opacity-60">
              {surging === t ? <Loader2 size={11} className="animate-spin" /> : <Flame size={11} />}{t}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
