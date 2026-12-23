import { useContext, useState } from 'react'
import { ArrowLeft, ArrowLeftRight, ArrowRight, ExternalLink, UsersRound } from 'lucide-react'
import {
  type Estimate,
  type Move,
  type Profile,
  type Task,
  date,
  money,
  profileUrl,
  tasks,
  useApi,
  yearLabel,
} from './api'
import { Busy, Club, Desk, Photo, Radar, Role, Save, Season } from './ui'
import { Trend } from './Spotlight'
import { CurrentStrip } from './Current'
import { Breakdown, CompetitionFilter, CoverageNote, linesFor, totals, useCups } from './Competitions'

function signed(v: number) {
  return (v > 0 ? '+' : '') + v.toFixed(4)
}
function Explanation({ result: r }: { result: Estimate }) {
  const [all, expand] = useState(false)
  const shap = r.explanation
  const entries = Object.entries(shap.contributions).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  const max = Math.max(...entries.map(([, v]) => Math.abs(v)), 0.00001)
  const unit = { log_adjustment: 'log adjustment', minutes: 'minutes', score_0_to_100: 'score points' }[
    shap.scale
  ]
  return (
    <>
      <div className="result">
        <div>
          <div className="caption">
            {r.model} · {date(r.as_of)}
          </div>
          <strong>
            {r.task === 'career'
              ? Math.round(r.prediction).toLocaleString('en-GB') + ' min'
              : r.task === 'success'
                ? r.prediction.toFixed(3) + ' / 1'
                : money(r.prediction)}
          </strong>
        </div>
        {r.task === 'success' ? (
          <span className="warn-tag">Experimental</span>
        ) : (
          r.anchor_eur != null && (
            <span>
              {r.anchor_imputed ? 'Training median' : 'Prior valuation'}
              <b>{money(r.anchor_eur)}</b>
            </span>
          )
        )}
      </div>
      <p>{r.scope}</p>
      {r.task === 'success' && (
        <div className="warning">
          This experimental score has weak discrimination (ROC AUC 0.57). The validation cutoff of{' '}
          {r.threshold} missed most positive outcomes. Avoid using it to screen players. {r.coverage_warning}
        </div>
      )}
      <div className="subhead">
        <h3>What shaped the forecast?</h3>
        <button className="clear" onClick={() => expand(!all)}>
          {all ? 'Show top 5' : 'All factors'}
        </button>
      </div>
      <p className="note">
        Signed SHAP contributions in {unit}. Purple raises the estimate and orange lowers it.
      </p>
      <div className="effects">
        {entries.slice(0, all ? undefined : 5).map(([k, v]) => (
          <div key={k}>
            <span>{k.replaceAll('_', ' ')}</span>
            <div className="track">
              <i className={v < 0 ? 'negative' : ''} style={{ width: (Math.abs(v) / max) * 50 + '%' }} />
            </div>
            <b>{signed(v)}</b>
          </div>
        ))}
      </div>
      <details>
        <summary>Model calculation</summary>
        <p>
          Base {shap.base.toFixed(5)} plus all contributions gives a raw output of{' '}
          {shap.raw_output.toFixed(5)}.
        </p>
        <code>{shap.transform}</code>
      </details>
    </>
  )
}
function Predictions({ id, year, moves }: { id: number; year?: number; moves: Move[] }) {
  const [task, change] = useState<Task>(year ? 'market' : 'fee')
  const [event, select] = useState(0)
  const isMove = task === 'fee' || task === 'success'
  const move = moves[event]
  const body = {
    player_id: id,
    task,
    explain: true,
    ...(isMove ? { as_of: move?.as_of, from_club_id: move?.from_club_id } : { season: year }),
  }
  const available = isMove ? !!move : !!year
  const { value, error } = useApi<Estimate>(available ? '/v1/predict' : null, body)
  return (
    <section className="box padded forecasts">
      <h2>Model forecasts</h2>
      <div className="switch">
        {(Object.keys(tasks) as Task[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === task}
            disabled={!year && ['career', 'market'].includes(k)}
            onClick={() => change(k)}
          >
            {tasks[k]}
          </button>
        ))}
      </div>
      {isMove && move && (
        <label className="field">
          Pre-transfer snapshot
          <select value={event} onChange={(e) => select(Number(e.target.value))}>
            {moves.map((m, i) => (
              <option value={i} key={i}>
                {date(m.as_of)} · {m.from_club_name || 'Club ' + m.from_club_id} →{' '}
                {m.to_club_name || 'Unknown'}
              </option>
            ))}
          </select>
        </label>
      )}
      {!available ? (
        <p className="state">No eligible transfer snapshot is available for this player by this date.</p>
      ) : value ? (
        <Explanation result={value} />
      ) : (
        <Busy error={error} />
      )}
    </section>
  )
}

export function PlayerProfile({ id }: { id: number }) {
  const { year, players } = useContext(Desk)
  const { data, scope } = useCups()
  const { value, error } = useApi<Profile>('/v1/players/' + id + '/profile')
  if (!value) return <Busy error={error} />
  const p = value.history.find((row) => row.season === year)
  if (!p)
    return (
      <div className="state">
        <p>No appearance found in {yearLabel(year)}.</p>
        <a href="#players">Back to explorer</a>
      </div>
    )
  const rows = value.history.filter((row) => row.season <= year)
  const stats = totals(p, linesFor(data, year, id), scope)
  const forecast = players.find((row) => row.player_id === id)?.forecast
  const events = value.transfers.filter((m) => m.as_of <= p.as_of)
  return (
    <>
      <div className="crumb">
        <a href={'#players/' + year}>
          <ArrowLeft />
          Player explorer
        </a>
        <Season choices={value.history.map((p) => p.season).reverse()} currentUrl={'#current/tm/' + id} />
      </div>
      <section className="box padded profile">
        <Photo p={p} />
        <div>
          <div className="bio">
            <Role role={p.position} />
            <Club p={p} />
          </div>
          <h1>{p.name}</h1>
          <p>
            {[
              p.country_of_citizenship,
              p.age && p.age + ' yrs',
              p.height_in_cm && p.height_in_cm + ' cm',
              p.foot && (p.foot === 'both' ? 'Both feet' : p.foot + ' foot'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="actions">
          <Save p={p} full />
          <a className="btn" href={'#compare/' + id}>
            <ArrowLeftRight />
            Compare
          </a>
          <a className="btn primary" href={'#similar/' + id}>
            <UsersRound />
            Find replacements
          </a>
        </div>
      </section>
      <div className="cup-control">
        <CompetitionFilter />
        <CoverageNote year={year} />
      </div>
      <div className="metrics box">
        {[
          ['Market value', money(p.value_eur)],
          ['Forecast', money(forecast)],
          ['Appearances', stats.apps || '—'],
          ['Minutes', stats.apps ? stats.minutes.toLocaleString('en-GB') : '—'],
          ['Goals', stats.apps ? stats.goals : '—'],
          ['Assists', stats.apps ? stats.assists : '—'],
        ].map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      {!stats.apps && <p className="note">No recorded appearances in this selection.</p>}
      <Breakdown p={p} year={year} id={id} />
      <CurrentStrip id={id} />
      <div className="columns profile-grid">
        <div className="stack">
          <div className="dark box padded">
            <Trend history={rows} />
          </div>
          <section className="box padded">
            <h2>League performance profile</h2>
            <Radar rows={[p]} />
          </section>
        </div>
        <Predictions key={id + '-' + year} id={id} year={year} moves={events} />
      </div>
      <section className="box">
        <h2 className="inset">League history</h2>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {[
                  'Season',
                  'Main club',
                  'Apps',
                  'Minutes',
                  'Goals',
                  'Assists',
                  'G+A / 90',
                  'Market value',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.season}>
                  <td>
                    <a className="violet bold" href={profileUrl(r)}>
                      {yearLabel(r.season)}
                    </a>
                  </td>
                  <td>
                    <Club p={r} />
                  </td>
                  <td>{r.appearances}</td>
                  <td>{r.minutes}</td>
                  <td>{r.goals}</td>
                  <td>{r.assists}</td>
                  <td>{r.contributions_p90.toFixed(2)}</td>
                  <td>{money(r.value_eur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="note">
        Stats combine covered league appearances for the season. Club and position represent the primary team
        and role. Snapshot taken {date(p.as_of)}
        {p.value_date ? ', last reported valuation ' + date(p.value_date) : ''}. Earlier seasons can overlap
        model training.
      </p>
    </>
  )
}

type Metric = {
  model: string
  n: number
  MAE: number
  R2: number
  AP: number
  ROC_AUC: number
  recall: number
  primary_95: number[]
}
export function Models() {
  const { value, error } = useApi<Record<Task, Metric>>('/v1/analytics')
  const [q, search] = useState('')
  const [chosen, pick] = useState<{ player_id: number; name: string }>({
    player_id: 598577,
    name: 'Florian Wirtz',
  })
  const people = useApi<(typeof chosen)[]>(
    q.trim().length >= 2 ? '/v1/players?q=' + encodeURIComponent(q.trim()) : null,
  )
  const profile = useApi<Profile>('/v1/players/' + chosen.player_id + '/profile')
  if (!value) return <Busy error={error} />
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Model analytics</h1>
          <p>Results on the held-out 2025/26 season</p>
        </div>
        <a className="btn" href="/report" target="_blank" rel="noreferrer">
          Evaluation report <ExternalLink />
        </a>
      </div>
      <div className="model-grid">
        {(Object.keys(tasks) as Task[]).map((task) => {
          const m = value[task],
            success = task === 'success'
          const metric = (v: number) =>
            task === 'career' ? Math.round(v) + ' min' : success ? v.toFixed(3) : money(v)
          return (
            <section className="box padded" key={task}>
              <h3>{tasks[task]}</h3>
              <p>
                {m.model} · {m.n.toLocaleString()} examples
              </p>
              <strong>{metric(success ? m.AP : m.MAE)}</strong>
              <span>{success ? 'Average precision' : 'Mean absolute error'}</span>
              <p>
                95% interval
                <br />
                {m.primary_95.map(metric).join(' – ')}
              </p>
              {success ? (
                <span className="warn-tag">Experimental · AUC {m.ROC_AUC.toFixed(3)}</span>
              ) : (
                <b>R² {m.R2.toFixed(3)}</b>
              )}
            </section>
          )
        })}
      </div>
      <div className="columns">
        <section className="box padded">
          <h2>Transfer archive</h2>
          <p>
            Look up a recorded move, including players who only have transfer snapshots. Select a date to
            inspect the fee or experimental success estimate.
          </p>
          <label className="field">
            Player name
            <input
              type="search"
              placeholder="Enter at least 2 characters"
              value={q}
              maxLength={80}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {q.trim().length >= 2 && (
            <div className="results">
              {!people.value ? (
                <Busy error={people.error} />
              ) : people.value.length ? (
                people.value.map((p) => (
                  <button
                    className="option"
                    key={p.player_id}
                    onClick={() => {
                      pick(p)
                      search('')
                    }}
                  >
                    {p.name}
                    <small>#{p.player_id}</small>
                    <ArrowRight />
                  </button>
                ))
              ) : (
                <p>No matches.</p>
              )}
            </div>
          )}
          <div className="subhead">
            <h3>{chosen.name}</h3>
            <span>#{chosen.player_id}</span>
          </div>
          <p className="note">
            Estimates use information available before the selected move. The fee model assumes a positive
            payment. Earlier moves may be part of training.
          </p>
        </section>
        {profile.value ? (
          <Predictions key={chosen.player_id} id={chosen.player_id} moves={profile.value.transfers} />
        ) : (
          <Busy error={profile.error} />
        )}
      </div>
    </>
  )
}
