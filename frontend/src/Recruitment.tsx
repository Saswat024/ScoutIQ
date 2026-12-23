import { type FormEvent, useContext, useMemo, useState } from 'react'
import { ArrowLeftRight, ChevronRight, UsersRound, WandSparkles } from 'lucide-react'
import {
  currentYear,
  type Profile,
  type Player,
  leagues,
  money,
  profileUrl,
  roles,
  useApi,
  yearLabel,
} from './api'
import { Busy, Desk, IdentityLink, PageTitle, Picker, Radar, Save, Season } from './ui'
import type { CurrentPlayer } from './Current'
import { type Lineup, Pitch } from './Pitch'
import { CompetitionFilter, CoverageNote, linesFor, per90, totals, useCups } from './Competitions'

export function Compare({ first, second }: { first: number; second: number }) {
  const { players, year } = useContext(Desk)
  const live = year === currentYear
  const current = useApi<{ players: CurrentPlayer[] }>(live ? '/v1/current' : null)
  const candidates = useMemo(
    () =>
      !live
        ? players
        : (current.value?.players ?? []).map((p) => ({
            ...p,
            player_id: p.om,
            club_name: p.team,
            season: year,
            image_url: p.image,
            age: null,
            forecast: null,
          })),
    [players, live, current.value, year],
  )
  const a = candidates.find((p) => p.player_id === first) || candidates[0]
  const b = candidates.find((p) => p.player_id === second && p !== a) || candidates.find((p) => p !== a)
  const left = useApi<Profile>(!live && a ? '/v1/players/' + a.player_id + '/profile' : null)
  const right = useApi<Profile>(!live && b ? '/v1/players/' + b.player_id + '/profile' : null)
  const x = left.value?.history.find((p) => p.season === year)
  const y = right.value?.history.find((p) => p.season === year)
  const { data, scope } = useCups()
  if (!a || !b) return <Busy error={current.error} />
  const href = (p: typeof a) => (live ? '#players/om/' + p.player_id : profileUrl(p))
  const one = totals(a, linesFor(data, year, a.player_id), scope)
  const two = totals(b, linesFor(data, year, b.player_id), scope)
  function change(i: number, j: number) {
    location.hash = (live ? 'compare/live/' : 'compare/') + i + '/' + j
  }
  const rows = [
    ...(!live ? [['Age', a.age, b.age]] : []),
    ['Position', roles[a.position], roles[b.position]],
    ['Market value', money(a.value_eur), money(b.value_eur)],
    ...(!live ? [['Forecast', money(a.forecast), money(b.forecast)]] : []),
    ['Appearances', one.apps || null, two.apps || null],
    ['Minutes', one.apps ? one.minutes : null, two.apps ? two.minutes : null],
    ['Goals', one.apps ? one.goals : null, two.apps ? two.goals : null],
    ['Assists', one.apps ? one.assists : null, two.apps ? two.assists : null],
    ['G/A', one.apps ? one.goals + one.assists : null, two.apps ? two.goals + two.assists : null],
    ['Goals / 90', per90(one.goals, one.minutes), per90(two.goals, two.minutes)],
    [
      'Goals + assists / 90',
      per90(one.goals + one.assists, one.minutes),
      per90(two.goals + two.assists, two.minutes),
    ],
  ]
  return (
    <>
      <div className="page-title">
        <h1>Compare players</h1>
        <Season currentUrl="#compare/live" />
      </div>
      <div className="comp-picks">
        <Picker
          id={a.player_id}
          omit={b.player_id}
          label="First player"
          options={candidates}
          onPick={(id) => change(id, b.player_id)}
        />
        <button className="btn" aria-label="Swap players" onClick={() => change(b.player_id, a.player_id)}>
          <ArrowLeftRight />
        </button>
        <Picker
          id={b.player_id}
          omit={a.player_id}
          label="Second player"
          options={candidates}
          onPick={(id) => change(a.player_id, id)}
        />
      </div>
      <div className="cup-control">
        <CompetitionFilter />
        <CoverageNote year={year} />
      </div>
      <div className={live ? 'live-compare' : 'columns'}>
        {!live && (
          <section className="box padded">
            <h2>League performance profile</h2>
            {x && y ? <Radar rows={[x, y]} /> : <Busy error={left.error || right.error} />}
            <p className="note">
              Small samples inflate per-90 rates. Check minutes before drawing conclusions.
            </p>
          </section>
        )}
        <section className="box padded comparison">
          <div>
            <a href={href(a)}>{a.name}</a>
            <span>{yearLabel(year)}</span>
            <a href={href(b)}>{b.name}</a>
          </div>
          {rows.map(([label, left, right]) => (
            <div key={label}>
              <b>{left ?? '—'}</b>
              <span>{label}</span>
              <b>{right ?? '—'}</b>
            </div>
          ))}
        </section>
      </div>
      <p className="note">
        A dash means no recorded value. {live && 'Minutes and per-90 figures are provisional.'}
      </p>
    </>
  )
}

export function Similar({ id }: { id: number }) {
  const { players, year } = useContext(Desk)
  const p = players.find((p) => p.player_id === id) || players[0]
  const [max, setMax] = useState('')
  const [minutes, setMinutes] = useState('450')
  const { value, error } = useApi<Player[]>(
    '/v1/players/' +
      p.player_id +
      '/similar?season=' +
      year +
      '&min_minutes=' +
      minutes +
      (Number(max) > 0 ? '&max_eur=' + Math.round(Number(max) * 1e6) : ''),
  )
  return (
    <>
      <PageTitle title="Replacement finder" desc="Find comparable players in the same position and season." />
      <div className="box padded search-row">
        <Picker
          label="Reference player"
          id={p.player_id}
          onPick={(id) => {
            location.hash = 'similar/' + id
          }}
        />
        <label className="field">
          Max. value (€M)
          <input
            type="number"
            min=".1"
            step=".1"
            placeholder="Any"
            value={max}
            onChange={(e) => setMax(e.target.value)}
          />
        </label>
        <label className="field">
          Minimum minutes
          <select value={minutes} onChange={(e) => setMinutes(e.target.value)}>
            {[0, 450, 900, 1500, 2000, 2500].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>
      <section className="box">
        <h2 className="inset">Closest matches for {p.name}</h2>
        {!value ? (
          <Busy error={error} />
        ) : !value.length ? (
          <div className="state">No matches within these limits. Try a higher budget or fewer minutes.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[
                    'Player',
                    'Similarity',
                    'Age',
                    'Minutes',
                    'Goals',
                    'Assists',
                    'Market value',
                    'Compare',
                    '',
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.map((c) => (
                  <tr key={c.player_id}>
                    <td>
                      <IdentityLink p={c} detail={c.club_name} />
                    </td>
                    <td>
                      <span className="match">{c.similarity!.toFixed(3)}</span>
                    </td>
                    <td>{c.age ?? '—'}</td>
                    <td>{c.minutes}</td>
                    <td>{c.goals}</td>
                    <td>{c.assists}</td>
                    <td className="bold">{money(c.value_eur)}</td>
                    <td>
                      <a className="compare-link" href={'#compare/' + p.player_id + '/' + c.player_id}>
                        Compare
                        <ChevronRight />
                      </a>
                    </td>
                    <td>
                      <Save p={c} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="note">
        Cosine similarity runs from −1 to 1. A higher score means closer usage, age, experience and attacking
        output. Goalkeepers are compared on usage, age and experience only. The data lack saves and defensive
        actions. Price only limits which matches are shown.
      </p>
    </>
  )
}

type Limits = {
  season: number
  budget_eur: number
  formation: string
  max_age: number | null
  min_minutes: number
  min_score: number
  league: string | null
  club_id: number | null
  max_signings: number
}
export function Builder() {
  const { players, year } = useContext(Desk)
  const [club, setClub] = useState('')
  const [limits, submit] = useState<Limits>({
    season: year,
    budget_eur: 100e6,
    formation: '4-3-3',
    max_age: null,
    min_minutes: 450,
    min_score: 0,
    league: null,
    club_id: null,
    max_signings: 11,
  })
  const [revision, resetPitch] = useState(0)
  const [dirty, edit] = useState(false)
  const { value, error } = useApi<Lineup>('/v1/squad', limits)
  const clubs = useMemo(
    () =>
      Array.from(new Map(players.map((p) => [p.club_id, p.club_name]))).sort((a, b) =>
        a[1].localeCompare(b[1]),
      ),
    [players],
  )
  function build(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    submit({
      season: year,
      budget_eur: Math.round(Number(f.get('budget')) * 1e6),
      formation: String(f.get('formation')),
      max_age: Number(f.get('age')) || null,
      min_minutes: Number(f.get('minutes')),
      min_score: Number(f.get('score')),
      league: String(f.get('league')) || null,
      club_id: Number(club) || null,
      max_signings: club ? Number(f.get('signings')) : 11,
    })
    resetPitch((n) => n + 1)
    edit(false)
  }
  return (
    <>
      <PageTitle title="Squad builder" desc="Maximize the combined position index for a starting XI." />
      <div className="builder columns">
        <form className="box padded" onSubmit={build} onChange={() => edit(true)}>
          <h2>
            <UsersRound /> Squad constraints
          </h2>
          <div className="grid-controls">
            <label>
              Budget (€M)
              <input name="budget" type="number" defaultValue="100" min=".1" max="10000" step=".1" required />
            </label>
            <label>
              Formation
              <select name="formation">
                {['4-3-3', '4-4-2', '3-5-2', '3-4-3', '4-5-1'].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Max. age
              <input type="number" name="age" placeholder="Any" min="15" max="65" />
            </label>
            <label>
              Min. minutes
              <input name="minutes" type="number" defaultValue="450" min="0" max="5000" required />
            </label>
            <label>
              League
              <select name="league">
                <option value="">All leagues</option>
                {leagues.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
            <label>
              Min. index
              <input name="score" type="number" min="0" max="100" defaultValue="0" required />
            </label>
            <label>
              Base club
              <select name="club" value={club} onChange={(e) => setClub(e.target.value)}>
                <option value="">No base club</option>
                {clubs.map(([id, name]) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Max. signings
              <input
                type="number"
                name="signings"
                min="0"
                max="11"
                defaultValue="11"
                disabled={!club}
                required
              />
            </label>
          </div>
          <button className="btn primary" type="submit">
            <WandSparkles />
            Build squad
          </button>
          {dirty && <p className="note">Build again to apply changed constraints.</p>}
          <p className="note">
            Budget covers the reported market values of all 11 players, including retained players. Anyone
            outside the base club counts as a signing.
          </p>
          <details>
            <summary>How the index works</summary>
            <p>
              The index combines position-relative playing time with goals and assists per 90. Attack weights
              are 50% for forwards, 40% for midfielders, 10% for defenders and 0% for keepers. Without saves
              or defensive actions the index mostly reflects usage for those roles.
            </p>
          </details>
        </form>
        {value ? (
          <Pitch key={revision} team={value} budget={limits.budget_eur} formation={limits.formation} />
        ) : (
          <div className="box">
            <Busy error={error} />
          </div>
        )}
      </div>
    </>
  )
}
