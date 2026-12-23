import { useEffect, useState } from 'react'

export type Player = {
  player_id: number
  name: string
  season: number
  age: number | null
  position: string
  club_id: number
  club_name: string
  league: string
  goals: number
  assists: number
  minutes: number
  appearances: number
  minutes_per_game: number
  goals_p90: number
  assists_p90: number
  contributions_p90: number
  country_of_citizenship: string | null
  value_eur: number | null
  forecast: number
  index_score: number
  as_of: string
  value_date: string | null
  height_in_cm: number | null
  foot: string | null
  image_url: string | null
  similarity?: number
}
export type HistoryRow = Omit<Player, 'forecast'> & Record<`pct_${string}`, number>
export type Move = {
  as_of: string
  from_club_id: number
  from_club_name: string | null
  to_club_name: string | null
}
export type Profile = { history: HistoryRow[]; transfers: Move[] }
export const tasks = {
  market: 'Market value',
  career: 'Career minutes',
  fee: 'Transfer fee',
  success: 'Transfer success',
}
export type Task = keyof typeof tasks
export type Estimate = {
  task: Task
  model: string
  as_of: string
  prediction: number
  scope: string
  anchor_eur?: number
  anchor_imputed?: boolean
  threshold?: number
  coverage_warning?: string
  explanation: {
    scale: string
    contributions: Record<string, number>
    base: number
    raw_output: number
    transform: string
  }
}
export const years = Array.from({ length: 11 }, (_, i) => 2025 - i)
export const currentYear = 2026
export const leagues = ['Premier League', 'La Liga', 'Bundesliga', 'Serie A', 'Ligue 1']
export const roles: Record<string, string> = {
  FW: 'Forward',
  MF: 'Midfielder',
  DF: 'Defender',
  GK: 'Goalkeeper',
  Unknown: 'Unknown',
}
export const yearLabel = (y: number) => y + '/' + String(y + 1).slice(-2)
export const money = (v?: number | null) => {
  if (v == null) return '—'
  const [unit, scale] =
    v >= 1e6 ? (['M', 1e6] as const) : v >= 1000 ? (['K', 1000] as const) : (['', 1] as const)
  return '€' + (v / scale).toLocaleString('en-GB', { maximumFractionDigits: v < 10e6 ? 2 : 1 }) + unit
}
export const date = (s: string) =>
  new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('ø', 'o')
    .replaceAll('ł', 'l')
    .trim()
export const goalContributions = (p: Pick<Player, 'goals' | 'assists'>) => p.goals + p.assists
export const diff = (p: Player) => (p.value_eur ? 100 * (p.forecast / p.value_eur - 1) : null)
export const profileUrl = (p: Pick<Player, 'player_id' | 'season'>) =>
  '#player/' + p.player_id + '/' + p.season

export async function request<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, {
    signal,
    ...(body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
  if (!r.ok) {
    const error = await r.json().catch(() => ({}))
    throw new Error(
      typeof error.detail === 'string'
        ? error.detail
        : 'This request could not be completed. Check your selections and try again.',
    )
  }
  return r.json()
}

// Drop stale responses when a user changes season, player or transfer.
export function useApi<T>(url: string | null, body?: unknown): { value?: T; error?: string } {
  const payload = JSON.stringify(body)
  const key = JSON.stringify([url, payload])
  const [data, setData] = useState<{ key: string; value?: T; error?: string }>()
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    request<T>(url, payload && JSON.parse(payload), controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData({ key, value })
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setData({
            key,
            error:
              e instanceof TypeError
                ? 'Cannot reach ScoutIQ. Check that the local server is running.'
                : e.message,
          })
      })
    return () => controller.abort()
  }, [url, key, payload])
  return data?.key === key ? data : {}
}
