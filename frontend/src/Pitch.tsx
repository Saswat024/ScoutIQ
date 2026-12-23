import { type KeyboardEvent, type PointerEvent, useMemo, useRef, useState } from 'react'
import { Move, RotateCcw } from 'lucide-react'
import { type Player, money, profileUrl } from './api'
import { Photo } from './ui'

export type Lineup = { players: Player[]; total_eur: number; optimal: boolean }
type Point = { x: number; y: number }
type Layout = Record<number, Point>
type Grab = {
  id: number
  pointer: number
  start: Point
  origin: Point
  field: DOMRect
  radius: number
}
type Preview = { id: number; point: Point; swap?: Player }
type PlayerEvent = PointerEvent<HTMLAnchorElement>

const clamp = (n: number) => Math.min(1, Math.max(0, n))

// The solver supplies the lines for each formation. Coordinates use the playable
// area inside the touchlines so that resizing never clips a name or portrait.
function formationLayout(players: Player[]) {
  const positions: Layout = {}
  for (const [row, role] of ['FW', 'MF', 'DF', 'GK'].entries()) {
    const line = players.filter((player) => player.position === role)
    line.forEach(({ player_id }, i) => {
      positions[player_id] = {
        x: 0.5 + ((i - (line.length - 1) / 2) * 1.5) / (line.length + 1),
        y: 0.03 + (row * 0.94) / 3,
      }
    })
  }
  return positions
}

export function Pitch({ team, budget, formation }: { team: Lineup; budget: number; formation: string }) {
  const preset = useMemo(() => formationLayout(team.players), [team.players])
  const [positions, setPositions] = useState<Layout>(preset)
  const [preview, setPreview] = useState<Preview>()
  const grab = useRef<Grab | null>(null)
  const suppressClick = useRef(false)
  const field = useRef<HTMLDivElement>(null)

  function start(e: PlayerEvent, id: number) {
    if (e.button !== 0 || !e.isPrimary || grab.current || !field.current) return
    const bounds = field.current.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    e.currentTarget.setPointerCapture(e.pointerId)
    suppressClick.current = false
    grab.current = {
      id,
      pointer: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      origin: positions[id],
      field: bounds,
      radius: e.currentTarget.querySelector('.photo')!.getBoundingClientRect().width / 2,
    }
  }

  function move(e: PlayerEvent, finish = false) {
    const g = grab.current
    if (!g || g.pointer !== e.pointerId) return
    const dx = e.clientX - g.start.x
    const dy = e.clientY - g.start.y
    if (finish) grab.current = null
    if (!suppressClick.current && Math.hypot(dx, dy) < 5) return
    suppressClick.current = true
    const { width, height } = g.field
    const point = { x: clamp(g.origin.x + dx / width), y: clamp(g.origin.y + dy / height) }
    const swap = team.players.find(({ player_id }) => {
      const p = positions[player_id]
      return player_id !== g.id && Math.hypot((p.x - point.x) * width, (p.y - point.y) * height) < g.radius
    })
    if (!finish) {
      setPreview({ id: g.id, point, swap })
      return
    }
    const next = { ...positions, [g.id]: point }
    if (swap) {
      next[g.id] = positions[swap.player_id]
      next[swap.player_id] = g.origin
    }
    setPositions(next)
    setPreview(undefined)
  }

  function cancel() {
    grab.current = null
    setPreview(undefined)
  }

  function nudge(e: KeyboardEvent<HTMLAnchorElement>, id: number) {
    if (e.key === 'Escape') return cancel()
    if (grab.current || e.altKey || e.ctrlKey || e.metaKey) return
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
    if (!dx && !dy) return
    e.preventDefault()
    const step = e.shiftKey ? 0.05 : 0.01
    const { x, y } = positions[id]
    setPositions({ ...positions, [id]: { x: clamp(x + dx * step), y: clamp(y + dy * step) } })
  }

  const custom = team.players.some(({ player_id: id }) =>
    positions[id].x !== preset[id].x || positions[id].y !== preset[id].y,
  )
  return (
    <section className="box padded">
      <div className="subhead">
        <h2>
          {formation} · {money(team.total_eur)}
          {custom && <small className="custom-layout">Custom</small>}
        </h2>
        <span>{money(budget - team.total_eur)} left</span>
      </div>
      <div className={'pitch' + (preview ? ' moving' : '')}>
        <i />
        <i />
        <div className="pitch-field" ref={field}>
          {team.players.map((p) => {
            const id = p.player_id
            const active = preview?.id === id
            const target = preview?.swap?.player_id === id
            const { x, y } = active ? preview.point : positions[id]
            return (
              <a
                key={id}
                href={profileUrl(p)}
                className={active ? 'moving-player' : target ? 'swap-player' : undefined}
                style={{ left: x * 100 + '%', top: y * 100 + '%' }}
                title={p.name + ' · ' + p.club_name + ' · Index ' + p.index_score}
                aria-label={p.name + ', ' + money(p.value_eur)}
                aria-describedby="pitch-help"
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                onPointerDown={(e) => start(e, id)}
                onPointerMove={(e) => move(e)}
                onPointerUp={(e) => move(e, true)}
                onLostPointerCapture={(e) => {
                  if (grab.current?.pointer === e.pointerId) cancel()
                }}
                onPointerCancel={cancel}
                onKeyDown={(e) => nudge(e, id)}
                onClick={(e) => {
                  if (suppressClick.current && e.detail !== 0) e.preventDefault()
                }}
              >
                <Photo p={p} />
                <span>{p.name.split(' ').at(-1)}</span>
                <small>{money(p.value_eur)}</small>
              </a>
            )
          })}
        </div>
      </div>
      <div className="pitch-tools">
        <div id="pitch-help">
          <Move aria-hidden="true" />
          {preview?.swap
            ? 'Release to swap with ' + preview.swap.name
            : 'Drag to move or drop on a teammate to swap.'}
          <span className="pitch-key-help">Use the arrow keys to move a focused player.</span>
        </div>
        <button
          type="button"
          disabled={!custom || !!preview}
          onClick={() => setPositions(preset)}
          title={'Restore the ' + formation + ' formation'}
        >
          <RotateCcw aria-hidden="true" /> Reset positions
        </button>
      </div>
      <p className="note pitch-note">
        {team.optimal
          ? 'Best total index within these limits.'
          : 'Feasible lineup. Optimality was not proven in the available time.'}{' '}
        Select a player to open their profile.
      </p>
    </section>
  )
}
