import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Bookmark, CalendarDays, Check, ChevronDown, LoaderCircle, Search, Shield } from 'lucide-react'
import { type HistoryRow, type Player, norm, profileUrl, roles, years, yearLabel } from './api'
import { media } from './media'

export const Desk = createContext<{
  players: Player[]
  year: number
  setYear: (n: number) => void
  saved: number[]
  toggle: (n: number) => void
}>({ players: [], year: 2025, setYear: () => {}, saved: [], toggle: () => {} })
export function Busy({ error }: { error?: string }) {
  return error ? (
    <div className="state error" role="alert">
      {error}
    </div>
  ) : (
    <div className="state" role="status">
      <LoaderCircle className="spin" />
      Loading…
    </div>
  )
}
export function Save({ p, full = false }: { p: Pick<Player, 'player_id' | 'name'>; full?: boolean }) {
  const { saved, toggle } = useContext(Desk)
  const on = saved.includes(p.player_id)
  const label = (on ? 'Remove ' + p.name + ' from' : 'Add ' + p.name + ' to') + ' shortlist'
  return (
    <button
      type="button"
      className={'icon save ' + (on ? 'on ' : '') + (full ? 'btn' : '')}
      aria-label={label}
      title={label}
      aria-pressed={on}
      onClick={() => toggle(p.player_id)}
    >
      <Bookmark fill={on ? 'currentColor' : 'none'} />
      {full && (on ? 'Saved' : 'Shortlist')}
    </button>
  )
}
export function Season({ choices = years, currentUrl }: { choices?: number[]; currentUrl?: string }) {
  const { year, setYear } = useContext(Desk)
  return (
    <label className="select season">
      <CalendarDays />
      <select
        aria-label="Season"
        value={year}
        onChange={(e) => {
          if (currentUrl && e.target.value === '2026') location.hash = currentUrl
          else setYear(Number(e.target.value))
        }}
      >
        {currentUrl && <option value="2026">2026/27</option>}
        {choices.map((y) => (
          <option key={y} value={y}>
            {yearLabel(y)}
          </option>
        ))}
      </select>
      <ChevronDown />
    </label>
  )
}
type Identity = Pick<Player, 'name' | 'player_id' | 'club_id' | 'club_name' | 'image_url' | 'season'>
export function Photo({ p }: { p: Pick<Identity, 'name' | 'player_id' | 'image_url'> }) {
  const [failed, setFailed] = useState('')
  const src = media['p' + p.player_id] || p.image_url
  return (
    <span className="photo" aria-hidden="true">
      {src && failed !== src ? (
        <img referrerPolicy="no-referrer" alt="" src={src} onError={() => setFailed(src)} />
      ) : (
        p.name
          .split(' ')
          .slice(0, 2)
          .map((n) => n[0])
          .join('')
      )}
    </span>
  )
}
export function Club({ p }: { p: Pick<Identity, 'club_id' | 'club_name'> }) {
  const [failed, setFailed] = useState(0)
  return (
    <span className="club">
      {failed === p.club_id ? (
        <Shield />
      ) : (
        <img
          src={
            media['c' + p.club_id] || 'https://tmssl.akamaized.net/images/wappen/head/' + p.club_id + '.png'
          }
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(p.club_id)}
        />
      )}
      <span>{p.club_name}</span>
    </span>
  )
}
export function IdentityLink({ p, detail }: { p: Identity; detail?: string }) {
  return (
    <a className="identity" href={profileUrl(p)}>
      <Photo p={p} />
      <span>
        {p.name}
        {detail && <small>{detail}</small>}
      </span>
    </a>
  )
}
export function Role({ role }: { role: string }) {
  return <span className={'role ' + role}>{roles[role] || role}</span>
}
export function Picker({
  id,
  onPick,
  omit,
  label,
  options,
}: {
  id: number
  onPick: (n: number) => void
  omit?: number
  label: string
  options?: (Pick<Identity, 'player_id' | 'name' | 'club_name' | 'image_url'> & { position: string })[]
}) {
  const { players: historical } = useContext(Desk)
  const players = options ?? historical
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: PointerEvent) {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    if (open) document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const selected = players.find((p) => p.player_id === id)
  const matches = players
    .filter((p) => p.player_id !== omit && norm(p.name + ' ' + p.club_name).includes(norm(q)))
    .slice(0, 12)
  return (
    <div
      className="picker"
      ref={wrap}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        type="button"
        className="picker-button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          setQ('')
          setOpen(!open)
        }}
      >
        {selected ? (
          <>
            <Photo p={selected} />
            <span>
              {selected.name}
              <small>
                {selected.club_name} · {roles[selected.position]}
              </small>
            </span>
          </>
        ) : (
          label
        )}
        <ChevronDown />
      </button>
      {open && (
        <div className="dropdown">
          <label className="search">
            <Search />
            <input
              autoFocus
              aria-label={'Search ' + label}
              placeholder="Player or club"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          {matches.map((p) => (
            <button
              className="option"
              type="button"
              key={p.player_id}
              onClick={() => {
                onPick(p.player_id)
                setOpen(false)
              }}
            >
              <Photo p={p} />
              <span>
                {p.name}
                <small>
                  {p.club_name} · {roles[p.position]}
                </small>
              </span>
              {p.player_id === id && <Check />}
            </button>
          ))}
          {!matches.length && <p>No players found in this season.</p>}
        </div>
      )}
    </div>
  )
}
export function PageTitle({
  title,
  desc,
  season = true,
}: {
  title: string
  desc?: string
  season?: boolean
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {season && <Season />}
    </div>
  )
}

const axes = [
  ['minutes', 'Minutes'],
  ['appearances', 'Apps'],
  ['goals_p90', 'Goals / 90'],
  ['assists_p90', 'Assists / 90'],
  ['contributions_p90', 'G+A / 90'],
  ['minutes_per_game', 'Min / app'],
]
export function Radar({ rows }: { rows: HistoryRow[] }) {
  function xy(i: number, r: number) {
    const angle = (i * 2 * Math.PI) / axes.length
    return [185 + r * Math.sin(angle), 145 - r * Math.cos(angle)]
  }
  function shape(values: number[]) {
    return values.map((v, i) => xy(i, v).join(',')).join(' ')
  }
  return (
    <div className="radar">
      <svg viewBox="0 0 370 290" role="img" aria-label="Season percentiles by position">
        {[20, 40, 60, 80, 100].map((n) => (
          <polygon key={n} points={shape(axes.map(() => n))} fill="none" stroke="#dbdeea" />
        ))}
        {axes.map(([, label], i) => {
          const [x, y] = xy(i, 100),
            [tx, ty] = xy(i, 124)
          return (
            <g key={label}>
              <path d={'M185 145 L' + x + ' ' + y} stroke="#e4e6ef" />
              <text x={tx} y={ty + 4} textAnchor="middle">
                {label}
              </text>
            </g>
          )
        })}
        {rows.map((p, i) => (
          <polygon
            key={p.player_id}
            points={shape(axes.map(([key]) => p[`pct_${key}`]))}
            fill={i ? '#06ac92' : '#7054ec'}
            fillOpacity={0.17}
            stroke={i ? '#06ac92' : '#7054ec'}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <div className="legend">
        {rows.map((p) => (
          <span key={p.player_id}>{p.name}</span>
        ))}
      </div>
      <p className="note">
        Percentiles among players in the same position and season. The outer ring is the 100th percentile.
      </p>
    </div>
  )
}
