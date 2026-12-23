import { media } from './media'
import { useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight, Crosshair } from 'lucide-react'
import { type HistoryRow, type Profile, date, money, profileUrl, roles, useApi, yearLabel } from './api'
import { Busy, Club, Save } from './ui'
import type { CurrentPlayer } from './Current'
import type { Player } from './api'
import { includesCode, useCups } from './Competitions'

type MetricSetter = (value: string) => void
export function Trend({
  history,
  latest,
  onMetric,
}: {
  history: HistoryRow[]
  latest?: CurrentPlayer
  onMetric?: MetricSetter
}) {
  const points: Pick<HistoryRow, 'season' | 'value_eur' | 'value_date'>[] = history.filter(
    (p) => p.value_eur != null,
  )
  if (latest?.value_date && latest.value_eur != null) {
    // Group July through June together. Keep the historical API response unchanged.
    const season = Number(latest.value_date.slice(0, 4)) - Number(latest.value_date.slice(5, 7) < '07')
    const last = points.at(-1)
    if (!last || latest.value_date > (last.value_date ?? '')) {
      if (last?.season === season) points.pop()
      points.push({ season, value_date: latest.value_date, value_eur: latest.value_eur })
    }
  }
  const data = points.slice(-6)
  if (!data.length) return <div className="trend">No reported valuations for this period.</div>
  const first = data[0].value_eur!
  return (
    <TrendPlot
      title="Market value"
      onMetric={onMetric}
      data={data.map((p, i) => {
        const change = first ? (p.value_eur! / first - 1) * 100 : 0
        return {
          amount: p.value_eur!,
          label: money(p.value_eur),
          period: latest && p.value_date ? date(p.value_date) : yearLabel(p.season),
          tick: yearLabel(p.season).slice(2),
          falling: change < 0,
          badge:
            first && i > 0
              ? (change > 0 ? '+' : '') + Math.round(change) + '% since ' + yearLabel(data[0].season)
              : '',
        }
      })}
    />
  )
}

type Point = { amount: number; label: string; period: string; tick: string; badge: string; falling?: boolean }
function TrendPlot({ title, data, onMetric }: { title: string; data: Point[]; onMetric?: MetricSetter }) {
  const [hover, setHover] = useState<number | null>(null)
  const focus = data[hover ?? -1] || data[data.length - 1]
  const ceiling = Math.max(...data.map((p) => p.amount), 1) * 1.12
  const floor = Math.min(...data.map((p) => p.amount)) * 0.72
  const coords = data.map((p, i) => ({
    x: data.length === 1 ? 205 : 8 + (i * 394) / (data.length - 1),
    y: 104 - (94 * (p.amount - floor)) / (ceiling - floor),
  }))
  const path = coords
    .map(({ x, y }, i) => {
      if (!i) return 'M' + x + ' ' + y
      const last = coords[i - 1],
        mid = (x - last.x) * 0.42
      return 'C' + (last.x + mid) + ' ' + last.y + ' ' + (x - mid) + ' ' + y + ' ' + x + ' ' + y
    })
    .join(' ')
  const index = data.indexOf(focus)
  return (
    <section className="trend" aria-label={title + ' history'}>
      <div className="trend-heading">
        {onMetric ? (
          <select aria-label="Spotlight metric" value={title} onChange={(e) => onMetric(e.target.value)}>
            <option>Market value</option>
            <option>Selected goals</option>
            <option>League goals</option>
          </select>
        ) : (
          <span>{title}</span>
        )}
        <span>{focus.period}</span>
      </div>
      <div className="trend-value">
        {focus.label}
        {focus.badge && <span className={focus.falling ? 'fall' : ''}>{focus.badge}</span>}
      </div>
      <div className="plot" onMouseLeave={() => setHover(null)}>
        <svg viewBox="0 0 410 112" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#9481ff" stopOpacity=".45" />
              <stop offset="1" stopColor="#9481ff" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {[18, 58, 98].map((y) => (
            <path
              key={y}
              stroke="currentColor"
              strokeOpacity=".14"
              strokeDasharray="4 5"
              d={'M0 ' + y + 'h410'}
            />
          ))}
          <path d={path + ' L' + coords.at(-1)!.x + ' 112 L' + coords[0].x + ' 112 Z'} fill="url(#area)" />
          <path d={path} fill="none" stroke="#b6a6ff" strokeWidth="3" vectorEffect="non-scaling-stroke" />
        </svg>
        {data.map((p, i) => (
          <button
            type="button"
            key={p.tick}
            aria-label={p.tick + ' ' + title.toLowerCase() + ' ' + p.label}
            style={{ left: coords[i].x / 4.1 + '%', top: coords[i].y / 1.12 + '%' }}
            className={'point ' + (index === i ? 'focus' : '')}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => setHover(i)}
          />
        ))}
      </div>
      <div className="ticks">
        {data.map((p) => (
          <span key={p.tick}>{p.tick}</span>
        ))}
      </div>
    </section>
  )
}

const features = [418560, 598577, 433177]
function GoalTrend({
  player,
  onMetric,
  metric,
}: {
  player: CurrentPlayer
  onMetric: MetricSetter
  metric: string
}) {
  const { scope } = useCups()
  const { value, error } = useApi<{ code: string; date: string; goals: number; assists: number }[]>(
    '/v1/competitions/current/' + player.om + '/matches?asof=' + player.date,
  )
  if (!value) return <Busy error={error} />
  let goals = 0,
    assists = 0
  const matches = value
    .filter((m) => includesCode(metric === 'League goals' ? 'league' : scope, m.code))
    .map((m) => ({ date: m.date, goals: (goals += m.goals), assists: (assists += m.assists) }))
  const points =
    matches.length <= 6
      ? matches
      : Array.from({ length: 6 }, (_, i) => matches[Math.round((i * (matches.length - 1)) / 5)])
  if (!points.length) return <div className="trend">No match history available.</div>
  return (
    <TrendPlot
      title={metric}
      onMetric={onMetric}
      data={points.map((p) => ({
        amount: p.goals,
        label: p.goals.toString(),
        period: '2026/27',
        tick: new Date(p.date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        badge: p.assists + (p.assists === 1 ? ' assist' : ' assists'),
      }))}
    />
  )
}

export function Spotlight({
  current,
  archive: players = [],
}: {
  current?: CurrentPlayer[]
  archive?: Player[]
}) {
  const [index, setIndex] = useState(0)
  const [metric, setMetric] = useState('Market value')
  const available = features.filter((id) =>
    current ? current.some((p) => p.tm === id) : players.some((p) => p.player_id === id),
  )
  const id = available[index] ?? available[0]
  const live = current?.find((p) => p.tm === id)
  const past = current ? undefined : players.find((p) => p.player_id === id)
  const showGoals = live && metric !== 'Market value'
  const { value, error } = useApi<Profile>(id && !showGoals ? '/v1/players/' + id + '/profile' : null)
  if (!live && !past) return null
  const p = live
    ? {
        player_id: id,
        name: live.name,
        position: live.position,
        club_name: live.team,
        club_id: live.club_id ?? 0,
      }
    : past!
  return (
    <section className="spotlight">
      <div className="mesh" />
      <div className="orbits">
        <i />
        <i />
        <i />
      </div>
      <img className="hero-photo" alt="" src={media[p.player_id]} referrerPolicy="no-referrer" />
      <div className="feature">
        <div className="eyebrow">
          <Crosshair />
          Player spotlight
        </div>
        <h2>{p.name}</h2>
        <div className="bio">
          <Club p={p} />
          <i />
          {roles[p.position]}
          <i />
          {live ? live.apps + ' apps' : past!.age + ' yrs'}
        </div>
        <div className="actions">
          <a className="btn light" href={live ? '#players/om/' + live.om : profileUrl(past!)}>
            View profile <ArrowUpRight />
          </a>
          <Save p={p} />
        </div>
      </div>
      <div className="carousel">
        <button
          aria-label="Previous spotlight"
          onClick={() => setIndex((index + available.length - 1) % available.length)}
        >
          <ChevronLeft />
        </button>
        {available.map((id, i) => (
          <button
            key={id}
            className={index === i ? 'active' : ''}
            onClick={() => setIndex(i)}
            aria-label={'Spotlight ' + (i + 1)}
            aria-pressed={index === i}
          />
        ))}
        <button aria-label="Next spotlight" onClick={() => setIndex((index + 1) % available.length)}>
          <ChevronRight />
        </button>
      </div>
      {showGoals ? (
        <GoalTrend key={id} player={live} onMetric={setMetric} metric={metric} />
      ) : value ? (
        <Trend history={value.history} latest={live} onMetric={live ? setMetric : undefined} />
      ) : (
        <Busy error={error} />
      )}
    </section>
  )
}
