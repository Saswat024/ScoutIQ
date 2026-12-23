import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, Trophy } from 'lucide-react'
import { currentYear, date, useApi, yearLabel } from './api'
import { Busy } from './ui'
import './competitions.css'

type Line = [
  code: string,
  club: string,
  apps: number,
  minutes: number,
  goals: number,
  assists: number,
  shots?: number,
  sot?: number,
  saves?: number,
  starter?: number,
  yellow?: number,
  red?: number,
]
type Coverage = { through?: string; failed?: boolean; tracked?: number; sides?: number; total?: number }
type CupData = {
  names: Record<string, string>
  seasons: Record<number, { players: Record<number, Line[]>; coverage: Record<string, Coverage> }>
}
const groups: Record<string, string[]> = {
  domestic: ['FAC', 'CGB', 'CDR', 'DFB', 'CIT', 'CDF'],
  super: ['USC', 'GBCS', 'DFL', 'SUC', 'SCI', 'FRCH'],
  qualifiers: ['CLQ', 'ELQ', 'ECLQ'],
}
const labels: Record<string, string> = {
  all: 'All competitions',
  league: 'Domestic league',
  domestic: 'Domestic cups',
  super: 'Super cups',
  qualifiers: 'European qualifiers',
}
export const includesCode = (scope: string, code: string) =>
  scope === 'all' || scope === code || !!groups[scope]?.includes(code)

const empty: CupData = { names: {}, seasons: {} }
const Context = createContext({ data: empty, scope: 'all', select: (_s: string) => {} })
export const useCups = () => useContext(Context)

export function CompetitionProvider({ season, children }: { season: number | null; children: ReactNode }) {
  const [scope, select] = useState('all')
  const [tick, refresh] = useState(0)
  const [last, remember] = useState<{ season: number; data: CupData }>()
  const { value, error } = useApi<CupData>(
    season == null ? null : '/v1/competitions/' + season + '?v=' + tick,
  )
  useEffect(() => {
    if (value && season != null) remember({ season, data: value })
  }, [value, season])
  useEffect(() => {
    if (season !== currentYear && season !== 0) return
    const timer = window.setInterval(() => refresh((n) => n + 1), 900000)
    return () => window.clearInterval(timer)
  }, [season])
  const data = value ?? (last && last.season === season ? last.data : undefined)
  if (season != null && !data && !error) return <Busy />
  return (
    <Context.Provider value={{ data: data ?? empty, scope: data ? scope : 'league', select }}>
      {error && (
        <p className="warning">
          {data ? 'Showing saved competition stats.' : 'Cup stats unavailable. Showing league figures.'}
        </p>
      )}
      {children}
    </Context.Provider>
  )
}

export function CompetitionFilter({ onChange }: { onChange?: () => void }) {
  const { data, scope, select } = useCups()
  const option = (code: string) => (
    <option key={code} value={code}>
      {labels[code] ?? data.names[code]}
    </option>
  )
  return (
    <label className={'select cup-select' + (scope !== 'all' ? ' filled' : '')}>
      <Trophy />
      <select
        aria-label="Competition"
        value={scope}
        disabled={!Object.keys(data.names).length}
        onChange={(e) => {
          select(e.target.value)
          onChange?.()
        }}
      >
        {['all', 'league', 'CL', 'EL', 'UCOL'].map(option)}
        {Object.entries(groups).map(([key, codes]) => (
          <optgroup key={key} label={labels[key]}>
            {option(key)}
            {codes.map(option)}
          </optgroup>
        ))}
      </select>
      <ChevronDown />
    </label>
  )
}

export function CoverageNote({ year }: { year: number }) {
  const { data, scope } = useCups()
  if (scope === 'league' || !data.names.CL) return null
  const codes = Object.keys(data.names).filter((code) => includesCode(scope, code))
  const seasons = year ? [year] : Object.keys(data.seasons).map(Number).reverse()
  const entries = seasons.flatMap((y) =>
    codes.map((code) => {
      const c = data.seasons[y]?.coverage[code]
      const status = !c?.through
        ? 'Unavailable'
        : c.tracked === 0
          ? 'No matching players yet'
          : (c.failed ? 'Saved through ' : 'Through ') +
            date(c.through) +
            (c.sides != null ? ' · ' + c.sides + '/' + c.total + ' team sheets with 11+ players' : '')
      return { y, code, status, available: c?.through && c.tracked !== 0 && c.sides !== 0 }
    }),
  )
  const missing = !entries.some((e) => e.available)
  return (
    <details className="cup-coverage">
      <summary>
        {missing ? 'No player records for this selection' : 'Partial coverage'} ·{' '}
        {year ? yearLabel(year) : 'All seasons'} · View sources and dates
      </summary>
      <p>
        Totals include recorded appearances for players in the five leagues. Missing matches are excluded.{' '}
        Sources include Transfermarkt through 2025/26 and{' '}
        <a href="https://github.com/oladeeayo/open-matchday" target="_blank" rel="noreferrer">
          Open Matchday
        </a>{' '}
        for 2026/27.
        {codes.includes('UCOL') &&
          ' Historical Conference League appearances use lineups and events. Minutes are estimates.'}{' '}
        League-only forecasts and rankings by position stay unchanged.
      </p>
      <ul>
        {entries.map(({ y, code, status }) => (
          <li key={y + code}>
            <b>
              {!year && yearLabel(y) + ' · '}
              {data.names[code]}
            </b>{' '}
            {status}
          </li>
        ))}
      </ul>
    </details>
  )
}

type Stats = {
  minutes: number
  goals: number
  assists: number
  appearances?: number
  apps?: number
  starter?: number
  shots?: number
  sot?: number
  saves?: number
  yellow?: number
  red?: number
}
export const linesFor = (data: CupData, year: number, id: number) => data.seasons[year]?.players[id] ?? []

export function totals(p: Stats, cups: Line[], scope: string) {
  const league = includesCode(scope, 'league')
  const result = {
    apps: league ? (p.apps ?? p.appearances ?? 0) : 0,
    minutes: league ? p.minutes : 0,
    goals: league ? p.goals : 0,
    assists: league ? p.assists : 0,
    starter: league ? (p.starter ?? 0) : 0,
    shots: league ? (p.shots ?? 0) : 0,
    sot: league ? (p.sot ?? 0) : 0,
    saves: league ? (p.saves ?? 0) : 0,
    yellow: league ? (p.yellow ?? 0) : 0,
    red: league ? (p.red ?? 0) : 0,
    hasCup: false,
  }
  for (const [code, , apps, min, g, a, shots, sot, saves, starts, yellow, red] of cups) {
    if (!includesCode(scope, code)) continue
    result.hasCup = true
    result.apps += apps
    result.minutes += min
    result.goals += g
    result.assists += a
    result.shots += shots ?? 0
    result.sot += sot ?? 0
    result.saves += saves ?? 0
    result.starter += starts ?? 0
    result.yellow += yellow ?? 0
    result.red += red ?? 0
  }
  return result
}
export const per90 = (n: number, minutes: number) => (minutes ? ((90 * n) / minutes).toFixed(2) : '—')

export function Breakdown({ p, year, id }: { p: Stats & { league: string }; year: number; id: number }) {
  const { data, scope, select } = useCups()
  const cups = linesFor(data, year, id)
  const rows = ['league', ...new Set(cups.map((c) => c[0]))].map((code) => ({
    code,
    label: code === 'league' ? p.league : data.names[code],
    ...totals(p, cups, code),
    clubs: cups
      .filter((c) => c[0] === code)
      .map((c) => c[1])
      .join(', '),
  }))
  const max = Math.max(1, ...rows.map((r) => r.goals + r.assists))
  function cells({ apps, minutes, goals, assists }: ReturnType<typeof totals>) {
    return (
      <>
        <td>{apps}</td>
        <td>{minutes.toLocaleString('en-GB')}</td>
        <td>{goals}</td>
        <td>{assists}</td>
        <td className="bold">{goals + assists}</td>
        <td>{per90(goals, minutes)}</td>
        <td>{per90(goals + assists, minutes)}</td>
      </>
    )
  }
  return (
    <section className="box cup-breakdown">
      <div className="cup-heading">
        <h2>Competition breakdown</h2>
        <span>
          <i />
          Goals <i />
          Assists
        </span>
      </div>
      <div className="scroll">
        <table aria-label="Competition breakdown">
          <thead>
            <tr>
              {['Competition', 'Apps', 'Minutes', 'Goals', 'Assists', 'G/A', 'G/90', 'G/A per 90'].map(
                (h) => (
                  <th key={h}>{h}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className={scope !== 'all' && includesCode(scope, r.code) ? 'cup-active' : ''}>
                <td>
                  <button onClick={() => select(r.code)} title={r.clubs || r.label}>
                    {r.label}
                  </button>
                  <div className="cup-bars">
                    <i style={{ width: (100 * r.goals) / max + '%' }} />
                    <i style={{ width: (100 * r.assists) / max + '%' }} />
                  </div>
                </td>
                {cells(r)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>
                <button onClick={() => select('all')}>Total covered</button>
              </td>
              {cells(totals(p, cups, 'all'))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="note">
        Select a competition name to update the profile stats. Only recorded appearances are shown.
        {cups.some((r) => r[0] === 'UCOL') &&
          year !== currentYear &&
          ' Conference League minutes are estimated.'}
      </p>
    </section>
  )
}
