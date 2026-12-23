import { type ReactNode, useContext, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MoveDownRight,
  MoveUpRight,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { diff, goalContributions, leagues, money, norm, type Player, roles, yearLabel } from './api'
import { Club, Desk, IdentityLink, Role, Save, Season } from './ui'
import { Spotlight } from './Spotlight'
import { CompetitionFilter, CoverageNote, linesFor, totals, useCups } from './Competitions'

const columns = {
  name: 'Player',
  position: 'Position',
  age: 'Age',
  club_name: 'Club',
  appearances: 'Apps',
  minutes: 'Minutes',
  goals: 'Goals',
  assists: 'Assists',
  ga: 'G/A',
  value_eur: 'Market value',
  forecast: 'Forecast',
  change: 'Upside',
}
type Sort = keyof typeof columns
const empty = { query: '', position: '', league: '', max_age: '', max_eur: '', minutes: '', positive: false }
type Filters = typeof empty
const size = 12
export function selectPlayers(players: Player[], f: Filters, sort: Sort, desc: boolean) {
  const needle = norm(f.query)
  const filtered = players.filter(
    (p) =>
      (!needle ||
        norm(p.name + ' ' + p.club_name + ' ' + (p.country_of_citizenship || '')).includes(needle)) &&
      (!f.position || f.position === p.position) &&
      (!f.league || p.league === f.league) &&
      (!f.max_age || (p.age != null && p.age <= Number(f.max_age))) &&
      (!f.max_eur || (p.value_eur != null && p.value_eur <= Number(f.max_eur) * 1e6)) &&
      p.minutes >= Number(f.minutes) &&
      (!f.positive || (diff(p) ?? 0) > 0),
  )
  function field(p: Player) {
    if (sort === 'ga') return goalContributions(p)
    return sort === 'change' ? diff(p) : p[sort]
  }
  return filtered.sort((a, b) => {
    const x = field(a),
      y = field(b)
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return (desc ? -1 : 1) * (typeof x === 'number' ? x - Number(y) : x.localeCompare(String(y)))
  })
}
function Delta({ p }: { p: Player }) {
  const d = diff(p)
  if (d == null) return <>—</>
  const rising = d >= 0
  return (
    <span className={'delta ' + (rising ? 'pos' : 'neg')}>
      {rising ? <MoveUpRight /> : <MoveDownRight />}
      {Math.abs(d).toFixed(1)}%
    </span>
  )
}
export function Filter({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (s: string) => void
  children: ReactNode
}) {
  return (
    <label className={'select ' + (value ? 'filled' : '')}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{label}</option>
        {children}
      </select>
      <ChevronDown />
    </label>
  )
}

export function Explorer({ shortlist = false }: { shortlist?: boolean }) {
  const { players, saved, year } = useContext(Desk)
  const [f, set] = useState(empty)
  const [more, setMore] = useState(false)
  const [sort, order] = useState<Sort>('value_eur')
  const [desc, down] = useState(true)
  const [page, go] = useState(0)
  const pool = useMemo(
    () => (shortlist ? players.filter((p) => saved.includes(p.player_id)) : players),
    [players, saved, shortlist],
  )
  const { data, scope, select } = useCups()
  const scoped = useMemo(
    () =>
      pool.flatMap((p) => {
        const stats = totals(p, linesFor(data, year, p.player_id), scope)
        return stats.apps ? [{ ...p, ...stats, appearances: stats.apps }] : []
      }),
    [pool, data, year, scope],
  )
  const matched = useMemo(() => selectPlayers(scoped, f, sort, desc), [scoped, f, sort, desc])
  const last = Math.max(0, Math.ceil(matched.length / size) - 1)
  const index = Math.min(page, last),
    start = index * size
  const active = Object.values(f).some(Boolean) || scope !== 'all'
  const count = [f.max_age, f.max_eur, f.minutes, f.positive].filter(Boolean).length
  function update(data: Partial<Filters>) {
    if (data === empty) select('all')
    set({ ...f, ...data })
    go(0)
  }
  function by(key: Sort) {
    order(key)
    down(key === sort ? !desc : !['name', 'position', 'club_name', 'age'].includes(key))
    go(0)
  }
  return (
    <>
      {!shortlist && year === 2025 && <Spotlight archive={scoped} />}
      <div className="page-title">
        <div className="title-count">
          <h1>{shortlist ? 'Shortlist' : 'Player explorer'}</h1>
          <span>{matched.length.toLocaleString('en-GB')} players</span>
        </div>
        <Season currentUrl={shortlist ? '#shortlist' : '#players'} />
      </div>
      {shortlist && (
        <p className="intro">
          Saved on this browser.{' '}
          {saved.length - pool.length > 0 &&
            saved.length - pool.length + ' saved players have no matching record in ' + yearLabel(year) + '.'}
        </p>
      )}
      {shortlist && !saved.length ? (
        <section className="box state">
          <Bookmark />
          <h2>Your shortlist is empty</h2>
          <p>Bookmark players in the explorer to review them here.</p>
          <a className="btn primary" href="#players">
            Explore players
          </a>
        </section>
      ) : (
        <section className="box directory">
          <div className="bar">
            <label className="search">
              <Search />
              <input
                type="search"
                placeholder="Search players, clubs or countries"
                aria-label="Search players, clubs or countries"
                value={f.query}
                onChange={(e) => update({ query: e.target.value })}
              />
            </label>
            {active && (
              <button className="clear" onClick={() => update(empty)}>
                Reset
              </button>
            )}
            <Filter label="All leagues" value={f.league} onChange={(league) => update({ league })}>
              {leagues.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </Filter>
            <CompetitionFilter onChange={() => go(0)} />
            <Filter label="All positions" value={f.position} onChange={(position) => update({ position })}>
              {Object.entries(roles).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Filter>
            <button
              className={'btn ' + (more || count ? 'soft' : '')}
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              {more ? <X /> : <SlidersHorizontal />}Filters{count > 0 ? ' (' + count + ')' : ''}
            </button>
          </div>
          <CoverageNote year={year} />
          {more && (
            <div className="extra grid-controls">
              <label>
                Maximum age
                <input
                  type="number"
                  min="15"
                  max="65"
                  value={f.max_age}
                  placeholder="Any"
                  onChange={(e) => update({ max_age: e.target.value })}
                />
              </label>
              <label>
                Max. value (€M)
                <input
                  type="number"
                  min="0"
                  step=".5"
                  value={f.max_eur}
                  placeholder="Any"
                  onChange={(e) => update({ max_eur: e.target.value })}
                />
              </label>
              <label>
                Min. minutes
                <input
                  type="number"
                  min="0"
                  value={f.minutes}
                  placeholder="0"
                  onChange={(e) => update({ minutes: e.target.value })}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={f.positive}
                  onChange={(e) => update({ positive: e.target.checked })}
                />
                Positive upside only
              </label>
            </div>
          )}
          <div className="scroll">
            <table className="player-table">
              <thead>
                <tr>
                  {(Object.keys(columns) as Sort[]).map((key) => (
                    <th
                      key={key}
                      className={key}
                      aria-sort={sort === key ? (desc ? 'descending' : 'ascending') : 'none'}
                    >
                      <button onClick={() => by(key)} title={key === 'ga' ? 'Goals + assists' : undefined}>
                        {columns[key]}
                        {sort === key ? desc ? <ArrowDown /> : <ArrowUp /> : <ArrowUpDown />}
                      </button>
                    </th>
                  ))}
                  <th aria-label="Shortlist" />
                </tr>
              </thead>
              <tbody>
                {matched.slice(start, start + size).map((p) => (
                  <tr key={p.player_id}>
                    <td>
                      <IdentityLink p={p} />
                    </td>
                    <td>
                      <Role role={p.position} />
                    </td>
                    <td>{p.age ?? '—'}</td>
                    <td>
                      <Club p={p} />
                    </td>
                    <td>{p.appearances}</td>
                    <td>{p.minutes.toLocaleString('en-GB')}</td>
                    <td>{p.goals}</td>
                    <td>{p.assists}</td>
                    <td>{goalContributions(p)}</td>
                    <td className="bold">{money(p.value_eur)}</td>
                    <td className="violet bold">{money(p.forecast)}</td>
                    <td>
                      <Delta p={p} />
                    </td>
                    <td>
                      <Save p={p} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!matched.length ? (
            <div className="state">
              <Search />
              <h2>No players found</h2>
              <p>Try another name or season.</p>
              {active && (
                <button className="btn" onClick={() => update(empty)}>
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="pagination">
              <span>
                {start + 1}–{Math.min(start + size, matched.length)} of{' '}
                {matched.length.toLocaleString('en-GB')}
              </span>
              <div>
                <button aria-label="Previous page" disabled={index === 0} onClick={() => go(index - 1)}>
                  <ChevronLeft />
                </button>
                <span>
                  Page {index + 1} of {last + 1}
                </span>
                <button aria-label="Next page" disabled={index === last} onClick={() => go(index + 1)}>
                  <ChevronRight />
                </button>
              </div>
            </div>
          )}
        </section>
      )}
      <p className="note">
        Upside compares the forecast for the next reported valuation within 90 days with the last known market
        value. Missing values use the model’s training median for forecasts. Historical estimates may include
        training seasons.
      </p>
    </>
  )
}
