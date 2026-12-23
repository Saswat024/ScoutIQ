import { useContext, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import {
  currentYear,
  date,
  goalContributions,
  leagues,
  money,
  norm,
  roles,
  useApi,
  yearLabel,
  years,
} from './api'
import type { CurrentPlayer } from './Current'
import { Filter } from './Explorer'
import { Spotlight } from './Spotlight'
import { CompetitionFilter, CoverageNote, linesFor, totals, useCups } from './Competitions'
import { Busy, Club, Desk, Photo, Role, Save, Season } from './ui'

type ArchiveRow = Pick<
  CurrentPlayer,
  | 'name'
  | 'image'
  | 'club_id'
  | 'team'
  | 'league'
  | 'position'
  | 'apps'
  | 'minutes'
  | 'goals'
  | 'assists'
  | 'value_eur'
  | 'value_date'
> & {
  season: number
  tm: number
}
type Row = CurrentPlayer | ArchiveRow
const labels = {
  name: 'Player',
  season: 'Season',
  position: 'Position',
  team: 'Club',
  apps: 'Apps',
  starter: 'Starts',
  minutes: 'Minutes',
  goals: 'Goals',
  assists: 'Assists',
  ga: 'G/A',
  value_eur: 'Market value',
  saves: 'Saves',
}
type Column = keyof typeof labels
const shared: Column[] = [
  'name',
  'season',
  'position',
  'team',
  'apps',
  'minutes',
  'goals',
  'assists',
  'ga',
  'value_eur',
]
const live: Column[] = [
  'name',
  'position',
  'team',
  'apps',
  'starter',
  'minutes',
  'goals',
  'assists',
  'ga',
  'value_eur',
  'saves',
]
const filters = { search: '', league: '', role: '', minutes: '', goals: '', assists: '' }
const minimums = { minutes: 'Min. minutes', goals: 'Min. goals', assists: 'Min. assists' }
const seasonOf = (p: Row) => ('season' in p ? p.season : currentYear)
// Negative IDs keep Open Matchday bookmarks separate from Transfermarkt IDs.
const bookmarkId = (p: Row) => ('season' in p ? p.tm : (p.tm ?? -p.om))

function field(p: Row, key: Column) {
  if (key === 'ga') return goalContributions(p)
  if (key === 'season') return seasonOf(p)
  if (key === 'position') return roles[p.position] ?? p.position
  if (key === 'starter' || key === 'saves') return 'season' in p ? null : p[key]
  return p[key]
}

function cell(p: Row, key: Column, archive: boolean) {
  const historical = 'season' in p
  switch (key) {
    case 'name': {
      const href = historical
        ? '#player/' + p.tm + '/' + p.season
        : (archive ? '#current/om/' : '#players/om/') + p.om
      return (
        <a className="identity" href={href}>
          <Photo p={{ name: p.name, player_id: p.tm ?? 0, image_url: p.image }} />
          <span>
            {p.name}
            {archive && <small>{p.league}</small>}
          </span>
        </a>
      )
    }
    case 'season':
      return yearLabel(seasonOf(p))
    case 'position':
      return <Role role={p.position} />
    case 'team':
      return <Club p={{ club_id: p.club_id ?? 0, club_name: p.team }} />
    case 'value_eur':
      return p.value_eur == null ? (
        <span title="No matching valuation">—</span>
      ) : (
        <span className="bold">
          {money(p.value_eur)}
          {p.value_date && (
            <time className="valuation-date" dateTime={p.value_date}>
              {date(p.value_date)}
            </time>
          )}
        </span>
      )
    case 'minutes':
      return (
        <span title={historical ? 'Transfermarkt' : p.minute_source || 'Provisional minutes'}>
          {p.minutes.toLocaleString('en-GB')}
          {!historical && !p.minute_source && '*'}
        </span>
      )
    default:
      return field(p, key)
  }
}

export function SeasonStats({
  current,
  mode,
  through,
}: {
  current: CurrentPlayer[]
  mode: 'explorer' | 'shortlist' | 'archive'
  through?: string
}) {
  const archive = mode === 'archive'
  const shortlist = mode === 'shortlist'
  const { saved } = useContext(Desk)
  const { data, scope, select } = useCups()
  const [year, setYear] = useState(archive ? 0 : currentYear)
  const [f, set] = useState(filters)
  const [more, expand] = useState(false)
  const [sort, order] = useState<Column>('goals')
  const [descending, down] = useState(true)
  const [page, go] = useState(0)
  const { value: history, error } = useApi<ArchiveRow[]>(archive ? '/v1/stats/history' : null)
  const columns = year === currentYear ? live : shared
  const pool = useMemo<Row[]>(() => {
    if (shortlist) return current.filter((p) => saved.includes(bookmarkId(p)))
    if (year === currentYear) return current
    if (!year) return [...current, ...(history || [])]
    return (history || []).filter((p) => p.season === year)
  }, [current, history, year, saved, shortlist])
  const scoped = useMemo<Row[]>(
    () =>
      pool.flatMap<Row>((p) => {
        const stats = totals(p, linesFor(data, seasonOf(p), 'season' in p ? p.tm : p.om), scope)
        if (!stats.apps) return []
        return [{ ...p, ...stats, minute_source: stats.hasCup || 'season' in p ? null : p.minute_source }]
      }),
    [pool, data, scope],
  )
  const rows = useMemo(() => {
    const needle = norm(f.search)
    const filtered = scoped.filter((p) => {
      if (f.league && p.league !== f.league) return false
      if (f.role && p.position !== f.role) return false
      if (p.minutes < +f.minutes || p.goals < +f.goals || p.assists < +f.assists) return false
      if (!needle) return true
      const terms = 'season' in p ? [p.team] : [...p.teams, p.country]
      return norm([p.name, ...terms].join(' ')).includes(needle)
    })
    return filtered.sort((a, b) => {
      const x = field(a, sort),
        y = field(b, sort)
      if (x == null || y == null) return Number(x == null) - Number(y == null)
      const delta = typeof x === 'number' ? x - Number(y) : x.localeCompare(String(y))
      return (
        (descending ? -delta : delta) ||
        seasonOf(b) - seasonOf(a) ||
        b.goals - a.goals ||
        b.assists - a.assists ||
        a.name.localeCompare(b.name)
      )
    })
  }, [scoped, f, sort, descending])
  const size = archive ? 15 : 12
  const pages = Math.ceil(rows.length / size)
  const index = Math.max(0, Math.min(page, pages - 1))
  const start = index * size
  const active = Object.values(f).some(Boolean) || scope !== 'all'
  const count = [f.minutes, f.goals, f.assists].filter(Boolean).length
  function update(change: Partial<typeof f>) {
    if (change === filters) select('all')
    set({ ...f, ...change })
    go(0)
  }
  function by(key: Column) {
    down(key === sort ? !descending : !['name', 'team', 'position'].includes(key))
    order(key)
    go(0)
  }
  const waiting = archive && year !== currentYear && !history
  return (
    <>
      {mode === 'explorer' && <Spotlight current={scoped as CurrentPlayer[]} />}
      {!archive && (
        <div className="page-title">
          <div className="title-count">
            <h1>{shortlist ? 'Shortlist' : 'Player explorer'}</h1>
            <span>{rows.length.toLocaleString('en-GB')} players</span>
          </div>
          <Season currentUrl={shortlist ? '#shortlist' : '#players'} />
        </div>
      )}
      {shortlist && saved.length > pool.length && (
        <p className="intro">
          {saved.length - pool.length} saved players have no matching record in {yearLabel(currentYear)}.
          Select a previous season to see older records.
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
        <section className={archive ? 'season-results' : 'box directory'}>
          <div className="bar">
            <label className="search">
              <Search />
              <input
                type="search"
                value={f.search}
                aria-label={archive ? 'Search players or clubs' : 'Search players, clubs or countries'}
                placeholder={archive ? 'Search players or clubs' : 'Search players, clubs or countries'}
                onChange={(e) => update({ search: e.target.value })}
              />
            </label>
            {active && (
              <button className="clear" onClick={() => update(filters)}>
                Reset
              </button>
            )}
            {archive && (
              <label className="select season">
                <CalendarDays />
                <select
                  aria-label="Season"
                  value={year}
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    setYear(next)
                    if (next !== currentYear && !shared.includes(sort)) {
                      order('goals')
                      down(true)
                    }
                    go(0)
                  }}
                >
                  <option value={0}>All seasons</option>
                  {[currentYear, ...years].map((y) => (
                    <option key={y} value={y}>
                      {yearLabel(y)}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
            )}
            <Filter label="All leagues" value={f.league} onChange={(league) => update({ league })}>
              {leagues.map((league) => (
                <option key={league}>{league}</option>
              ))}
            </Filter>
            <CompetitionFilter onChange={() => go(0)} />
            <Filter label="All positions" value={f.role} onChange={(role) => update({ role })}>
              {Object.entries(roles).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Filter>
            <button
              className={'btn ' + (more || count ? 'soft' : '')}
              aria-expanded={more}
              onClick={() => expand(!more)}
            >
              {more ? <X /> : <SlidersHorizontal />}Filters{count > 0 && ' (' + count + ')'}
            </button>
          </div>
          <CoverageNote year={year} />
          {more && (
            <div className="extra grid-controls">
              <label>
                Rank by
                <select
                  value={sort}
                  onChange={(e) => {
                    const key = e.target.value as Column
                    order(key)
                    down(!['name', 'position', 'team'].includes(key))
                    go(0)
                  }}
                >
                  {columns.map((key) => (
                    <option key={key} value={key}>
                      {labels[key]}
                    </option>
                  ))}
                </select>
              </label>
              {(Object.keys(minimums) as (keyof typeof minimums)[]).map((k) => (
                <label key={k}>
                  {minimums[k]}
                  <input
                    type="number"
                    min="0"
                    placeholder="0"
                    value={f[k]}
                    onChange={(e) => update({ [k]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          )}
          {waiting ? (
            <Busy error={error} />
          ) : !rows.length ? (
            <div className="state">
              <Search />
              <h2>No players found</h2>
              <p>Try another name or season.</p>
              {active && (
                <button className="btn" onClick={() => update(filters)}>
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="scroll">
                <table className={'player-table season-stats' + (archive ? ' live-table' : '')}>
                  <thead>
                    <tr>
                      {columns.map((key) => (
                        <th
                          key={key}
                          aria-sort={sort === key ? (descending ? 'descending' : 'ascending') : 'none'}
                        >
                          <button
                            onClick={() => by(key)}
                            title={key === 'ga' ? 'Goals + assists' : undefined}
                          >
                            {labels[key]}
                            {sort === key ? descending ? <ArrowDown /> : <ArrowUp /> : <ArrowUpDown />}
                          </button>
                        </th>
                      ))}
                      {!archive && <th aria-label="Shortlist" />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(start, start + size).map((p) => (
                      <tr key={seasonOf(p) + '-' + bookmarkId(p)}>
                        {columns.map((key) => (
                          <td key={key} className={key === sort ? 'violet bold' : ''}>
                            {cell(p, key, archive)}
                          </td>
                        ))}
                        {!archive && (
                          <td>
                            <Save p={{ player_id: bookmarkId(p), name: p.name }} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pagination">
                <span>
                  {start + 1}–{Math.min(start + size, rows.length)} of {rows.length.toLocaleString('en-GB')}
                  {archive && (year ? ' players' : ' player seasons')}
                </span>
                <div>
                  <button aria-label="Previous page" disabled={!index} onClick={() => go(index - 1)}>
                    <ChevronLeft />
                  </button>
                  <span>
                    Page {index + 1} of {pages}
                  </span>
                  <button aria-label="Next page" disabled={index + 1 === pages} onClick={() => go(index + 1)}>
                    <ChevronRight />
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}
      <p className="note stats-note">
        Market values show the latest available Transfermarkt estimate for each player as of the date shown.{' '}
        {archive && !year && 'Each row covers one player in one season. The 2026/27 season is in progress. '}
        {through && 'Latest league matches through ' + date(through) + '. '}
        {year && year < currentYear
          ? 'Historical statistics from Transfermarkt.'
          : '* Provisional minutes from Open Matchday may undercount substitutions.'}
        {!archive && (
          <>
            {' '}
            <a href="#current">Browse all seasons</a>
          </>
        )}
      </p>
    </>
  )
}
