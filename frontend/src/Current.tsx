import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Newspaper,
  Radio,
  RefreshCw,
  Search,
} from 'lucide-react'
import { date, norm, useApi, yearLabel } from './api'
import { Busy, Photo, Role, Save } from './ui'
import { SeasonStats } from './SeasonStats'
import {
  Breakdown,
  CompetitionFilter,
  CoverageNote,
  includesCode,
  linesFor,
  totals,
  useCups,
} from './Competitions'
import './current.css'

type Identity = {
  name: string
  tm: number | null
  om: number | null
  image: string | null
  photo_id?: number
}
export type CurrentPlayer = Identity & {
  om: number
  value_eur: number | null
  value_date: string | null
  country: string | null
  club_id: number | null
  team: string
  teams: string[]
  league: string
  date: string
  position: string
  apps: number
  starter: number
  goals: number
  assists: number
  minutes: number
  shots: number
  sot: number
  yellow: number
  red: number
  saves: number
  minute_source: string | null
}
export type FullPlayer = CurrentPlayer & {
  progress: { date: string; goals: number; assists: number }[]
  recent: {
    date: string
    team: string
    opponent: string
    goals: number
    assists: number
    shots: number
    minutes: number
    league: string
  }[]
  previous: {
    season: number
    club_name: string
    minutes: number
    goals: number
    assists: number
    appearances: number
  } | null
}
type Transfer = Identity & {
  date: string
  club: string
  origin: string
  kind: string
  gbp: number | null
  url: string
  official: string | null
  window?: string
}
type Report = Identity & {
  date: string
  club: string
  stage: string
  source: string
  method: string
  url: string
  fee?: string | null
  source_count?: number
  support_count?: number
  mixed?: boolean
  other_sources: { source: string; date: string; url: string; stage: string }[]
}
type Detail = { player: FullPlayer | null; moves: Transfer[]; links: Report[]; refreshed: string }
type Status = {
  news_check: string
  news_success?: string | null
  storage?: string
  checked_stories?: number
  feeds_ok?: number
  feed_count?: number
  stats_check: string
  failed: string[]
  official: number
  matched: number
  refreshed: string
  key_configured: boolean
  groq: string
  pending: number
  tracker_through: string
  model: string
  coverage: { league: string; through: string; source: string; updated: string }[]
}
type Directory = {
  status: Status
  players: CurrentPlayer[]
  moves: Transfer[]
  links: Report[]
  news: { title: string; source: string; date: string; url: string }[]
}
const url = (p: Identity) => (p.om ? '#current/om/' + p.om : p.tm ? '#current/tm/' + p.tm : '')
const photo = (p: Identity) => ({ player_id: p.tm ?? p.photo_id ?? 0, name: p.name, image_url: p.image })
const time = (s: string) =>
  new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
function Name({ p }: { p: Identity }) {
  const href = url(p)
  const label = (
    <>
      <Photo p={photo(p)} />
      <span>{p.name}</span>
    </>
  )
  return href ? (
    <a className="identity linked-name" href={href}>
      {label}
    </a>
  ) : (
    <span className="identity">{label}</span>
  )
}
function Source({ href, label }: { href: string; label: string }) {
  return (
    <a className="source-link" href={href} target="_blank" rel="noopener noreferrer">
      {label}
      <ArrowUpRight />
    </a>
  )
}
function fee(m: Transfer) {
  if (m.kind === 'Free') return 'Free'
  if (m.gbp != null)
    return '£' + m.gbp.toLocaleString('en-GB', { notation: 'compact', maximumFractionDigits: 2 })
  return m.kind === 'Transfer' ? 'Undisclosed' : m.kind
}
function LinkStatus({ status: s }: { status: Status }) {
  const problem = !s.key_configured || !['Checked', 'Up to date', 'Waiting'].includes(s.groq)
  return (
    <div className="link-status" role="status" aria-label="Linked clubs updates">
      <strong>
        <RefreshCw aria-hidden="true" />
        Every 2 hours
      </strong>
      <span>
        {s.news_success
          ? 'Last successful check ' + time(s.news_success) + ' local time'
          : 'Awaiting first successful check'}
      </span>
      {s.feed_count != null && (
        <span>
          {s.feeds_ok}/{s.feed_count} feeds
        </span>
      )}
      {s.checked_stories != null && <span>{s.checked_stories} stories checked</span>}
      <span>{s.pending} pending</span>
      {problem && <b>{s.key_configured ? s.groq : 'Extraction key required'}</b>}
      {s.storage === 'Storage unavailable' && <b>Backup unavailable · retrying</b>}
      {s.storage === 'Local snapshot' && <span>Saved on this server only</span>}
    </div>
  )
}
function SourceInfo({ status: s }: { status: Status }) {
  return (
    <details className="feed-notes">
      <summary>Coverage & update status</summary>
      <div className="coverage">
        {s.coverage.map((l) => (
          <div key={l.league}>
            <Source href={l.source} label={l.league} />
            <small>Games through {date(l.through)}</small>
            <small>Fetched {time(l.updated)}</small>
          </div>
        ))}
      </div>
      <p>
        Open Matchday supplies match statistics. Players are listed with their last observed league club.
        Totals include all covered appearances after a move. {s.matched.toLocaleString()} players have a
        historical match in ScoutIQ.
      </p>
      <p>
        Stats checked {time(s.stats_check)} · News checked {time(s.news_check)}. The updater checks news every
        two hours, completed transfers every six hours and match statistics daily.
      </p>
      <p>
        Groq · GPT-OSS 120B · {s.key_configured ? s.groq : 'Key needed for new extractions'} · {s.pending}{' '}
        stories awaiting extraction. Reports are sourced from sports media. Extraction identifies a link, and
        cannot establish that a move will happen.
      </p>
      <p>
        <Source label="Open Matchday" href="https://github.com/oladeeayo/open-matchday" /> ·{' '}
        <Source label="FPL" href="https://fantasy.premierleague.com/" /> ·{' '}
        <Source label="LaLiga" href="https://www.laliga.com/en-BR/player/raphinha" /> ·{' '}
        <Source
          label="The Guardian"
          href="https://www.theguardian.com/football/ng-interactive/2026/sep/01/mens-transfer-window-summer-2026-all-deals-from-europes-top-five-leagues"
        />{' '}
        ·{' '}
        <Source
          label="Bundesliga"
          href="https://www.bundesliga.com/en/bundesliga/news/official-bundesliga-transfer-centre-january-2027-40434"
        />
      </p>
    </details>
  )
}
function MoveList({ moves, personal = false }: { moves: Transfer[]; personal?: boolean }) {
  return (
    <div className="scroll">
      <table className="moves">
        <thead>
          <tr>
            {!personal && <th>Player</th>}
            <th>From</th>
            <th>To</th>
            <th>Fee / type</th>
            <th>Window or announcement</th>
            <th>Sources</th>
          </tr>
        </thead>
        <tbody>
          {moves.map((m, i) => (
            <tr key={i}>
              {!personal && (
                <td>
                  <Name p={m} />
                </td>
              )}
              <td>{m.origin}</td>
              <td className="bold">{m.club}</td>
              <td>{fee(m)}</td>
              <td>{m.window || date(m.date)}</td>
              <td>
                {m.official && <Source label="Official" href={m.official} />}
                {m.url !== m.official && <Source label="Guardian" href={m.url} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
function ReportList({ reports, personal = false }: { reports: Report[]; personal?: boolean }) {
  return (
    <div className="scroll">
      <table className="moves">
        <thead>
          <tr>
            {!personal && <th>Player</th>}
            <th>Linked club</th>
            <th>Reported status</th>
            <th>Reported fee</th>
            <th>Published</th>
            <th>Source</th>
            <th>Extraction</th>
          </tr>
        </thead>
        <tbody>
          {reports.map((m, i) => (
            <tr key={i}>
              {!personal && (
                <td>
                  <Name p={m} />
                </td>
              )}
              <td className="bold">{m.club}</td>
              <td>
                <span className={m.stage === 'Denied' ? 'role' : 'warn-tag'}>
                  {m.stage === 'Denied' ? 'Rejected / denied' : m.stage}
                </span>
              </td>
              <td>{m.fee || '—'}</td>
              <td>{date(m.date)}</td>
              <td>
                <Source label={m.source} href={m.url} />
                {m.other_sources?.map((s) => (
                  <div key={s.url}>
                    <Source label={s.source + ' · ' + s.stage} href={s.url} />
                  </div>
                ))}
                <small className="evidence-count">
                  {(m.source_count ?? 1) > 1
                    ? m.source_count + ' outlets'
                    : m.other_sources?.length
                      ? 'One outlet'
                      : 'Single report'}
                  {m.mixed
                    ? ' · Different stages reported'
                    : (m.support_count ?? 0) > 1
                      ? ' · Same stage reported'
                      : ''}
                  {' · Unconfirmed'}
                </small>
              </td>
              <td>{m.method === 'Groq' ? 'GPT-OSS 120B' : 'Manual review'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
const tabs = { players: 'Season stats', moves: 'Transfers', links: 'Linked clubs', news: 'News' }
type Section = keyof typeof tabs
const PAGE = 15
function useUpdates() {
  const [revision, check] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => check((v) => v + 1), 15 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [])
  return { revision, reload: () => check((v) => v + 1) }
}
function useDirectory() {
  const { revision, reload } = useUpdates()
  const { value, error } = useApi<Directory>('/v1/current?view=' + revision)
  // Keep filters and paging mounted during background updates.
  const [last, keep] = useState<Directory>()
  useEffect(() => {
    if (value) keep(value)
  }, [value])
  return { value: value ?? last, error, reload }
}

export function LiveExplorer({ shortlist }: { shortlist: boolean }) {
  const { value, error } = useDirectory()
  if (!value) return <Busy error={error} />
  return (
    <>
      {error && <p className="warning">{error} Showing the previous snapshot.</p>}
      <SeasonStats
        current={value.players}
        mode={shortlist ? 'shortlist' : 'explorer'}
        through={value.status.coverage
          .map((c) => c.through)
          .sort()
          .at(-1)}
      />
    </>
  )
}

export function AllSeasons({ section }: { section?: string }) {
  const { value, error, reload } = useDirectory()
  const tab = section && Object.hasOwn(tabs, section) ? (section as Section) : 'players'
  const [q, search] = useState('')
  const [page, go] = useState(0)
  const [official, only] = useState(false)
  useEffect(() => {
    go(0)
    search('')
  }, [tab])
  if (!value) return <Busy error={error} />
  const { status, players, moves, links, news } = value
  const match = (...fields: string[]) => !q || norm(fields.join(' ')).includes(norm(q))
  const deals = moves.filter((m) => (!official || m.official) && match(m.name, m.club, m.origin))
  const reports = links.filter((m) =>
    match(m.name, m.club, m.source, ...(m.other_sources ?? []).map((s) => s.source)),
  )
  const headlines = news.filter((s) => match(s.title, s.source))
  const count = { players: 0, moves: deals.length, links: reports.length, news: headlines.length }[tab]
  const pages = Math.max(1, Math.ceil(count / PAGE))
  const current = Math.min(page, pages - 1)
  const from = current * PAGE
  const slice = <T,>(a: T[]) => a.slice(from, from + PAGE)
  return (
    <div className="current">
      <div className="page-title">
        <div>
          <h1>All seasons</h1>
          <p>
            2015/16 – 2026/27 · Five European leagues · Latest matches through{' '}
            {date(
              status.coverage
                .map((c) => c.through)
                .sort()
                .at(-1)!,
            )}
          </p>
        </div>
        <div className="actions">
          <button onClick={reload} className="btn" title="Reload the latest saved snapshot">
            <RefreshCw />
            Reload
          </button>
          <a className="btn" href="#players">
            Player explorer <ArrowUpRight />
          </a>
        </div>
      </div>
      {error && <p className="warning">{error} Showing the previous snapshot.</p>}
      {status.failed.length > 0 && (
        <p className="warning">
          Some sources could not refresh. Showing saved records where available for {status.failed.join(', ')}
          .
        </p>
      )}
      <div className="season-banner">
        <div>
          <Radio />
          <div>
            <b>2026/27 transfer watch</b>
            <small>Snapshot saved {time(status.refreshed)} · Local time</small>
          </div>
        </div>
        <a href="#current/moves">
          <b>{moves.length.toLocaleString('en-GB')}</b> recorded moves
        </a>
        <a href="#current/links">
          <b>{links.length}</b> club links
        </a>
        <a href="#current/news">
          <b>{news.length}</b> headlines
        </a>
      </div>
      <SourceInfo status={status} />
      <section className="box current-box">
        <div className="current-tabs">
          {(Object.keys(tabs) as Section[]).map((t) => (
            <a key={t} href={'#current/' + t} aria-current={tab === t ? 'page' : undefined}>
              {tabs[t]}
            </a>
          ))}
        </div>
        {tab === 'players' ? (
          <SeasonStats current={players} mode="archive" />
        ) : (
          <>
            {tab === 'links' && <LinkStatus status={status} />}
            <div className="bar">
              <label className="search">
                <Search />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => {
                    search(e.target.value)
                    go(0)
                  }}
                  aria-label={tab === 'news' ? 'Search headlines' : 'Search players or clubs'}
                  placeholder={tab === 'news' ? 'Search headlines' : 'Search players or clubs'}
                />
              </label>
              <span className="caption">{count.toLocaleString()} results</span>
              {tab === 'moves' && (
                <label className="official-check">
                  <input
                    type="checkbox"
                    checked={official}
                    onChange={(e) => {
                      only(e.target.checked)
                      go(0)
                    }}
                  />
                  <CircleCheck />
                  Official sources only ({status.official})
                </label>
              )}
            </div>
            {!count ? (
              <div className="state">No matching entries. Try a different name or filter.</div>
            ) : tab === 'moves' ? (
              <MoveList moves={slice(deals)} />
            ) : tab === 'links' ? (
              <ReportList reports={slice(reports)} />
            ) : (
              <div>
                {slice(headlines).map((h) => (
                  <a className="headline" key={h.url} href={h.url} target="_blank" rel="noreferrer">
                    <Newspaper />
                    <div>
                      {h.title}
                      <small>
                        {h.source} · {date(h.date)}
                      </small>
                    </div>
                    <ArrowUpRight />
                  </a>
                ))}
              </div>
            )}
            {pages > 1 && (
              <div className="pagination">
                <span>
                  {from + 1}–{Math.min(from + PAGE, count)} of {count}
                </span>
                <div>
                  <button
                    disabled={current === 0}
                    aria-label="Previous results"
                    onClick={() => go(current - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  Page {current + 1} of {pages}
                  <button
                    disabled={current === pages - 1}
                    aria-label="Next results"
                    onClick={() => go(current + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
      {tab !== 'players' && (
        <p className="note">
          {tab === 'moves'
            ? 'The Guardian lists completed moves and reported fees in pounds. Official links come from clubs or leagues. A future window indicates an announcement, not a completed registration. Coverage varies by league and window.'
            : tab === 'links'
              ? 'Press reports from the last 30 days of the saved snapshot. Interest, denials and bids are unconfirmed. Always check the source before drawing conclusions.'
              : 'Transfer headlines from BBC Sport, ESPN, The Guardian, Football Italia, Football España and Get French Football News. Only reports with an identifiable player and destination appear in Linked clubs.'}
        </p>
      )}
    </div>
  )
}

export function CurrentStrip({ id }: { id: number }) {
  const { value } = useApi<Detail>('/v1/current/players/tm/' + id)
  if (!value) return null
  const p = value.player
  if (!p && !value.links.length && !value.moves.length) return null
  return (
    <a href={'#current/tm/' + id} className="season-strip">
      <Radio />
      <div>
        <b>2026/27 league update</b>
        {p && (
          <span>
            {p.team} · {p.apps} apps · {p.goals} goals · {p.assists} assists
          </span>
        )}
        {!!value.links.length && <span>Reported links · {value.links.map((l) => l.club).join(', ')}</span>}
        {!!value.moves.length && (
          <span>
            {value.moves[0].origin} → {value.moves[0].club}
          </span>
        )}
      </div>
      <strong>View updates</strong>
      <ArrowRight />
    </a>
  )
}
export function CurrentProfile({
  namespace,
  id,
  explorer = false,
}: {
  namespace: 'tm' | 'om'
  id: number
  explorer?: boolean
}) {
  const { revision } = useUpdates()
  const { value, error } = useApi<Detail>('/v1/current/players/' + namespace + '/' + id + '?view=' + revision)
  const { data, scope } = useCups()
  const om = value?.player?.om
  const log = useApi<(Omit<FullPlayer['recent'][number], 'league'> & { code: string })[]>(
    om ? '/v1/competitions/current/' + om + '/matches?v=' + revision : null,
  )
  if (!value) return <Busy error={error} />
  const { player: league, moves, links } = value
  const selected = league && totals(league, linesFor(data, 2026, league.om), scope)
  const recent = log.value
    ?.filter((m) => includesCode(scope, m.code))
    .slice(-5)
    .reverse()
    .map((m) => ({ ...m, league: m.code === 'league' ? league?.league : data.names[m.code] }))
  const p = league &&
    selected && {
      ...league,
      ...selected,
      minute_source: selected.hasCup ? null : league.minute_source,
      recent: recent ?? (includesCode(scope, 'league') ? league.recent : []),
    }
  const identity = p ?? moves[0] ?? links[0]
  if (!identity)
    return (
      <div className="state">
        <p>No verified player match for 2026/27.</p>
        <a className="btn" href="#current">
          Search this season
        </a>
      </div>
    )
  const { name } = identity
  const old = p?.previous
  const stats = p
    ? [
        ['Appearances', p.apps],
        ['Starts', p.starter],
        ['Minutes', p.minutes + (p.minute_source ? '' : '*')],
        ['Goals', p.goals],
        ['Assists', p.assists],
        ['Shots', p.shots],
        ['On target', p.sot],
        ['Saves', p.saves],
      ]
    : []
  return (
    <div className="current">
      <div className="crumb">
        <a href={explorer ? '#players' : '#current'}>
          <ArrowLeft />
          {explorer ? 'Player explorer' : 'All seasons'}
        </a>
        <small>Updated {time(value.refreshed)}</small>
      </div>
      <section className="box padded profile">
        <Photo p={photo(identity)} />
        <div>
          <div className="bio">{p && <Role role={p.position} />}2026/27</div>
          <h1>{name}</h1>
          <p>
            {p ? p.team + ' · ' + p.league + ' · Last league match ' + date(p.date) : 'Transfer updates only'}
          </p>
        </div>
        <div className="actions">
          {p && <Save p={{ name, player_id: p.tm ?? -p.om }} full />}
          {p && (
            <a className="btn" href={'#compare/live/' + p.om}>
              Compare
            </a>
          )}
          {p?.tm && old && (
            <>
              <a href={'#player/' + p.tm + '/' + old.season} className="btn primary">
                Historical profile <ArrowRight />
              </a>
            </>
          )}
        </div>
      </section>
      {p && league && (
        <>
          <div className="cup-control">
            <CompetitionFilter />
            <CoverageNote year={2026} />
          </div>
          {p.apps ? (
            <>
              <div className="metrics box now-stats">
                {stats.map(([label, n]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <b>{n}</b>
                  </div>
                ))}
              </div>
              <p className="note">
                {p.minute_source
                  ? 'Season minutes from ' + p.minute_source + '.'
                  : '* Minutes are provisional. The match feed may undercount substitutions.'}{' '}
                {p.yellow} yellow cards · {p.red} red cards.{' '}
                {p.teams.length > 1 ? 'Includes appearances for ' + p.teams.join(' and ') + '.' : ''}{' '}
                Forecasts remain limited to completed historical snapshots.
              </p>
            </>
          ) : (
            <p className="note">No recorded appearances in this selection.</p>
          )}
          <Breakdown p={league} year={2026} id={p.om} />
          <div className="columns now-grid">
            <section className="box">
              <h2 className="inset">Recent appearances</h2>
              {!p.recent.length && (
                <p className="note">
                  {log.error || (log.value ? 'No matching appearances.' : 'Loading matches…')}
                </p>
              )}
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {['Date', 'Opponent', 'Goals', 'Assists', 'Shots'].map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.recent.map((m) => (
                      <tr key={m.date + m.opponent}>
                        <td>{date(m.date)}</td>
                        <td>
                          {m.opponent}
                          <span className="cup-badge">{m.league}</span>
                        </td>
                        <td>{m.goals}</td>
                        <td>{m.assists}</td>
                        <td>{m.shots}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="box padded">
              <h2>Season comparison</h2>
              {old ? (
                <>
                  <p>
                    League totals against {yearLabel(old.season)} at {old.club_name}.
                  </p>
                  {[
                    ['Appearances', league.apps, old.appearances],
                    ['Goals', league.goals, old.goals],
                    ['Assists', league.assists, old.assists],
                  ].map(([label, a, b]) => (
                    <div className="comparison-bars" key={label}>
                      <div>
                        {label}
                        <b>
                          {a} / {b}
                        </b>
                      </div>
                      <i style={{ width: (Number(a) / Math.max(1, +a, +b)) * 100 + '%' }} />
                      <i style={{ width: (Number(b) / Math.max(1, +a, +b)) * 100 + '%' }} />
                    </div>
                  ))}
                  <div className="legend">
                    <span>2026/27 so far</span>
                    <span>{yearLabel(old.season)} full season</span>
                  </div>
                </>
              ) : (
                <p>No unambiguous match in the historical season data.</p>
              )}
            </section>
          </div>
        </>
      )}
      <section className="box transfer-block">
        <h2 className="inset">Linked clubs</h2>
        {links.length ? (
          <>
            <ReportList reports={links} personal />
            <p className="note">
              These are press reports, including denials. A link does not establish a transfer.
            </p>
          </>
        ) : (
          <p className="note">No sourced links in the latest 30-day coverage.</p>
        )}
      </section>
      <section className="box transfer-block">
        <h2 className="inset">Transfer updates</h2>
        {moves.length ? (
          <>
            <MoveList moves={moves} personal />
            <p className="note">Reported prices in pounds. Window announcements may precede registration.</p>
          </>
        ) : (
          <p className="note">No recorded move matched this player in the covered windows.</p>
        )}
      </section>
      <p className="note">
        Match data from <Source label="Open Matchday" href="https://github.com/oladeeayo/open-matchday" />.
        Last club reflects the latest appearance. Player matches use names and, where needed, team
        information.
      </p>
    </div>
  )
}
