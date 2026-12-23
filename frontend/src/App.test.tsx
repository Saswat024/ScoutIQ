// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import App from './App'

const base = import.meta.env.VITE_TEST_API || 'http://127.0.0.1:8000'
const http = globalThis.fetch
beforeEach(() => {
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => http(base + path, init))
  vi.stubGlobal('scrollTo', () => {})
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  })
  history.replaceState({}, '', '/')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const wait = { timeout: 10000 }
const find = (name: string) => screen.findByText(name, {}, wait)
function open(hash: string) {
  history.replaceState({}, '', '/#' + hash)
  render(<App />)
}
const selectCup = (value: string) =>
  fireEvent.change(screen.getByLabelText('Competition'), { target: { value } })
test('filters historical goals by competition without changing league totals', async () => {
  open('players/2024')
  const table = (await screen.findByRole('table', {}, wait)) as HTMLTableElement
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Kylian Mbappe' } })
  const goals = () =>
    table.tBodies[0].rows[0].cells[within(table).getByText('Goals').closest('th')!.cellIndex].textContent
  expect(goals()).toBe('42')
  selectCup('CL')
  expect(goals()).toBe('7')
  selectCup('domestic')
  expect(goals()).toBe('2')
  selectCup('league')
  expect(goals()).toBe('31')
  selectCup('CDF')
  expect(screen.getByText(/No player records for this selection/)).toBeTruthy()
  expect(screen.getByText('No players found')).toBeTruthy()
}, 20000)

test('shows the same UCL totals in the live explorer, chart, profile and comparison', async () => {
  open('players')
  const table = (await screen.findByRole('table', {}, wait)) as HTMLTableElement
  selectCup('CL')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Erling Haaland' } })
  const goals =
    table.tBodies[0].rows[0].cells[within(table).getByText('Goals').closest('th')!.cellIndex].textContent
  fireEvent.change(await screen.findByLabelText('Spotlight metric', {}, wait), {
    target: { value: 'Selected goals' },
  })
  const chart = await screen.findByRole('region', { name: 'Selected goals history' }, wait)
  expect(chart.querySelector('.trend-value')?.firstChild?.textContent).toBe(goals)
  fireEvent.click(within(table).getByRole('link'))
  const breakdown = await screen.findByRole('table', { name: 'Competition breakdown' }, wait)
  expect(
    within(breakdown).getByRole('button', { name: 'Champions League' }).closest('tr')!.cells[3].textContent,
  ).toBe(goals)
  expect((screen.getByLabelText('Competition') as HTMLSelectElement).value).toBe('CL')
  fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Compare' }))
  await screen.findByLabelText('First player', {}, wait)
  expect(screen.getByText('Goals').previousSibling?.textContent).toBe(goals)
  expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe('2026')
}, 20000)

test('uses the same historical cup splits in All seasons and in the profile', async () => {
  open('current')
  const table = (await screen.findByRole('table', {}, wait)) as HTMLTableElement
  fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2024' } })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Kylian Mbappe' } })
  selectCup('CDR')
  expect(table.tBodies[0].rows.length).toBe(1)
  fireEvent.click(within(table).getByRole('link'))
  const detail = (await screen.findByRole(
    'table',
    { name: 'Competition breakdown' },
    wait,
  )) as HTMLTableElement
  expect(detail.tFoot?.rows[0].cells[5].textContent).toBe('46')
  expect((screen.getByLabelText('Competition') as HTMLSelectElement).value).toBe('CDR')
  fireEvent.click(within(detail).getByRole('button', { name: 'Total covered' }))
  expect((screen.getByLabelText('Competition') as HTMLSelectElement).value).toBe('all')
}, 20000)
test.each(['players', 'players/2025', 'current'])(
  'G/A sums goals and assists and sorts in %s',
  async (route) => {
    open(route)
    const table = (await screen.findByRole('table', {}, wait)) as HTMLTableElement
    const button = within(table).getByRole('button', { name: 'G/A' })
    const column = button.closest('th')!.cellIndex
    expect(table.rows[0].cells[column - 1].textContent).toBe('Assists')
    for (const direction of ['descending', 'ascending']) {
      fireEvent.click(button)
      expect(button.closest('th')?.getAttribute('aria-sort')).toBe(direction)
      const totals = Array.from(table.tBodies[0].rows, ({ cells }) => {
        const total = Number(cells[column].textContent)
        expect(total).toBe(Number(cells[column - 2].textContent) + Number(cells[column - 1].textContent))
        return total
      })
      expect(totals.length).toBeGreaterThan(1)
      expect(totals).toEqual([...totals].sort((a, b) => (direction === 'descending' ? b - a : a - b)))
    }
  },
  20000,
)

test('loads real season rows, cycles spotlight, searches without accents and keeps the shortlist', async () => {
  open('players/2025')
  await find('2,684 players')
  await find('20/21')
  fireEvent.click(screen.getByRole('button', { name: 'Next spotlight' }))
  await screen.findByRole('heading', { name: 'Florian Wirtz' }, wait)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mbappe' } })
  const table = screen.getByRole('table')
  expect(within(table).getByText('Kylian Mbappé')).toBeTruthy()
  fireEvent.click(within(table).getByRole('button', { name: 'Add Kylian Mbappé to shortlist' }))
  cleanup()
  open('shortlist/2025')
  await find('Kylian Mbappé')
  fireEvent.click(screen.getByRole('button', { name: 'Remove Kylian Mbappé from shortlist' }))
  await find('Your shortlist is empty')
}, 20000)
test('applies price and age filters, sorts upside and changes seasons', async () => {
  open('players/2025')
  await find('2,684 players')
  fireEvent.click(screen.getByText('Filters'))
  fireEvent.change(screen.getByLabelText('Maximum age'), { target: { value: 20 } })
  fireEvent.change(screen.getByLabelText('Max. value (€M)'), { target: { value: 50 } })
  fireEvent.click(screen.getByText('Positive upside only'))
  fireEvent.click(screen.getByText('Upside'))
  const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
  expect(rows.length).toBe(12)
  rows.forEach((row) => expect(Number(row.children[2].textContent)).toBeLessThanOrEqual(20))
  expect(screen.getByText('Upside').closest('th')?.getAttribute('aria-sort')).toBe('descending')
  fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2024' } })
  await find('2,708 players')
}, 20000)
test('renders all four forecasts and changes the exact transfer key', async () => {
  open('player/598577/2025')
  await find('What shaped the forecast?')
  fireEvent.click(screen.getByText('Career minutes'))
  await find('Next-season league minutes conditional on returning to a covered league.')
  fireEvent.click(screen.getByText('Transfer fee'))
  await find('Estimated transfer fee conditional on a positive payment.')
  fireEvent.click(screen.getByText('Transfer success'))
  await find('Experimental')
  expect(screen.getByText(/weak discrimination/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Pre-transfer snapshot'), { target: { value: '1' } })
  await find('CatBoost · 1 Jul 2020')
}, 20000)
test('renders comparison percentiles, picker and real neighbors', async () => {
  open('compare/418560/598577')
  await screen.findByRole('img', { name: 'Season percentiles by position' }, wait)
  fireEvent.click(screen.getByLabelText('First player'))
  fireEvent.change(screen.getByPlaceholderText('Player or club'), { target: { value: 'Saka' } })
  fireEvent.click(screen.getByText('Bukayo Saka'))
  await waitFor(() => expect(location.hash).toMatch(/433177/))
  cleanup()
  open('similar/418560')
  await screen.findByRole('table', {}, wait)
  expect(screen.getAllByRole('row').length).toBe(11)
  fireEvent.change(screen.getByPlaceholderText('Any'), { target: { value: '0.000001' } })
  await screen.findByText(/No matches within/, {}, wait)
}, 20000)
test('builds an XI and explains an infeasible budget', async () => {
  open('squad')
  await screen.findByText(/Select a player to open/, {}, wait)
  expect(document.querySelectorAll('.pitch a').length).toBe(11)
  fireEvent.change(screen.getByLabelText('Budget (€M)'), { target: { value: '0.1' } })
  fireEvent.click(screen.getByText('Build squad'))
  await screen.findByText(/No XI fits/, {}, wait)
}, 20000)
test('moves players freely, swaps teammates and restores the selected preset', async () => {
  open('squad')
  await screen.findByText(/Select a player to open/, {}, wait)
  fireEvent.change(screen.getByLabelText('Formation'), { target: { value: '3-5-2' } })
  fireEvent.click(screen.getByText('Build squad'))
  await screen.findByText(/3-5-2 ·/, {}, wait)
  const field = document.querySelector('.pitch-field') as HTMLDivElement
  field.getBoundingClientRect = () => new DOMRect(0, 0, 600, 400)
  const players = Array.from(field.querySelectorAll('a'))
  const [first, second] = players
  const layout = () => players.map((p) => [p.style.left, p.style.top])
  const original = layout()
  const rows = original.map(([, y]) => y)
  expect([...new Set(rows)].map((v) => rows.filter((y) => v === y).length).sort()).toEqual([1, 2, 3, 5])
  const reset = screen.getByRole('button', { name: 'Reset positions' }) as HTMLButtonElement
  expect(reset.disabled).toBe(true)
  first.setPointerCapture = vi.fn()
  first.querySelector<HTMLElement>('.photo')!.getBoundingClientRect = () => new DOMRect(0, 0, 48, 48)
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0 }
  fireEvent.pointerDown(first, pointer)
  fireEvent.pointerMove(first, { ...pointer, clientX: 30, clientY: 40 })
  expect(layout()[0]).not.toEqual(original[0])
  fireEvent.pointerCancel(first, pointer)
  expect(layout()).toEqual(original)
  fireEvent.pointerDown(first, pointer)
  fireEvent.pointerUp(first, { ...pointer, clientX: 900, clientY: 800 })
  expect(layout()[0]).toEqual(['100%', '100%'])
  expect(fireEvent.click(first, { detail: 1 })).toBe(false)
  fireEvent.click(reset)
  expect(layout()).toEqual(original)
  fireEvent.pointerDown(first, pointer)
  fireEvent.pointerUp(first, {
    ...pointer,
    clientX: (parseFloat(second.style.left) - parseFloat(first.style.left)) * 6,
    clientY: (parseFloat(second.style.top) - parseFloat(first.style.top)) * 4,
  })
  expect(layout().slice(0, 2)).toEqual([original[1], original[0]])
  fireEvent.click(reset)
  fireEvent.keyDown(first, { key: 'ArrowRight' })
  expect(layout()[0]).not.toEqual(original[0])
  expect(layout().slice(1)).toEqual(original.slice(1))
  fireEvent.click(screen.getByText('Build squad'))
  expect(screen.queryByText('Custom')).toBeNull()
}, 30000)
test('model report and the transfer archive search work', async () => {
  open('models')
  await find('Transfer archive')
  await find('Estimated transfer fee conditional on a positive payment.')
  fireEvent.change(screen.getByLabelText('Player name'), { target: { value: 'Wirtz' } })
  await screen.findByRole('button', { name: /Florian Wirtz/ }, wait)
  fireEvent.click(screen.getByRole('button', { name: /Florian Wirtz/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Transfer success' }))
  await find('Experimental')
}, 20000)

test('opens with current stats, navigates within the explorer and returns to the current profile', async () => {
  open('')
  await screen.findByRole('heading', { name: 'Player explorer' }, wait)
  expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe('2026')
  const chart = await screen.findByRole('region', { name: 'Market value history' }, wait)
  expect(within(chart).getByText('€200M')).toBeTruthy()
  expect(within(chart).getByText('3 Jun 2026')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Spotlight metric'), { target: { value: 'League goals' } })
  await screen.findByRole('region', { name: 'League goals history' }, wait)
  fireEvent.change(screen.getByLabelText('Spotlight metric'), { target: { value: 'Market value' } })
  await screen.findByRole('region', { name: 'Market value history' }, wait)
  fireEvent.click(screen.getByRole('button', { name: 'Next spotlight' }))
  await screen.findByRole('heading', { name: 'Florian Wirtz' }, wait)
  const wirtz = await screen.findByRole('region', { name: 'Market value history' }, wait)
  expect(within(wirtz).getByText('€100M')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2025' } })
  await find('2,684 players')
  expect(location.hash).toBe('#players/2025')
  fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2026' } })
  await screen.findByRole('button', { name: 'Starts' }, wait)
  expect(location.hash).toBe('#players')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'haaland' } })
  const link = within(screen.getByRole('table')).getByRole('link', { name: 'Erling Haaland' })
  expect(link.getAttribute('href')).toBe('#players/om/253989')
  fireEvent.click(link)
  await find('Recent appearances')
  expect(screen.getByText('Season comparison')).toBeTruthy()
  expect(screen.getByText('Historical profile').getAttribute('href')).toBe('#player/418560/2025')
  expect(screen.queryByText('Model forecasts')).toBeNull()
}, 20000)

test('current market values have dates, sort numerically and leave unknown valuations blank', async () => {
  open('players')
  const table = (await screen.findByRole('table', {}, wait)) as HTMLTableElement
  const header = within(table).getByRole('button', { name: 'Market value' })
  const col = header.closest('th')!.cellIndex
  expect(within(table).queryByText('Shots')).toBeNull()
  expect(within(table).queryByText('On target')).toBeNull()
  expect(within(table).getByText('G/A')).toBeTruthy()
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'haaland' } })
  const cell = within(table).getByText('Erling Haaland').closest('tr')!.cells[col]
  expect(cell.textContent).toContain('€200M')
  expect(cell.querySelector('time')?.dateTime).toBe('2026-06-03')
  fireEvent.change(search, { target: { value: 'Gustavo Varela' } })
  expect(table.tBodies[0].rows[0].cells[col].textContent).toBe('—')
  fireEvent.change(search, { target: { value: '' } })
  fireEvent.click(header)
  expect(table.tBodies[0].rows[0].cells[col].textContent).toContain('€200M')
  fireEvent.click(header)
  expect(table.tBodies[0].rows[0].cells[col].querySelector('time')).toBeTruthy()
  fireEvent.click(screen.getByText('Filters'))
  const ranking = screen.getByLabelText('Rank by')
  expect(within(ranking).getByText('Market value')).toBeTruthy()
  expect(within(ranking).queryByText('Shots')).toBeNull()
  expect(within(ranking).queryByText('On target')).toBeNull()
}, 20000)

test('All seasons displays individual seasons, filters years, and opens the correct historical profile', async () => {
  open('current')
  await screen.findByRole('heading', { name: 'All seasons' }, wait)
  const table = await screen.findByRole('table', {}, wait)
  const season = screen.getByLabelText('Season') as HTMLSelectElement
  expect(season.options.length).toBe(13)
  expect(season.value).toBe('0')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Erling Haaland' } })
  expect(within(table).getByText('2026/27')).toBeTruthy()
  expect(within(table).getByText('2025/26')).toBeTruthy()
  fireEvent.click(screen.getByText('Filters'))
  fireEvent.change(screen.getByLabelText('Rank by'), { target: { value: 'season' } })
  expect(table.querySelector('tbody tr td:nth-child(2)')?.textContent).toBe('2026/27')
  fireEvent.click(within(table).getByRole('button', { name: 'Season' }))
  expect(table.querySelector('tbody tr td:nth-child(2)')?.textContent).not.toBe('2026/27')
  fireEvent.click(screen.getByText('Filters'))
  fireEvent.change(season, { target: { value: '2026' } })
  expect(within(table).queryByText('Shots')).toBeNull()
  expect(within(table).queryByText('On target')).toBeNull()
  expect(within(table).getByText('Market value')).toBeTruthy()
  expect(within(table).getByText('3 Jun 2026')).toBeTruthy()
  expect(within(table).getByRole('link').getAttribute('href')).toBe('#current/om/253989')
  fireEvent.change(season, { target: { value: '2025' } })
  expect(within(table).queryByText('Shots')).toBeNull()
  expect(within(table).getByText('9 Dec 2025')).toBeTruthy()
  expect(within(table).getByRole('link').getAttribute('href')).toBe('#player/418560/2025')
  fireEvent.change(season, { target: { value: '2015' } })
  await find('No players found')
  fireEvent.click(screen.getByText('Clear filters'))
  expect(within(screen.getByRole('table')).getAllByText('2015/16').length).toBe(15)
  fireEvent.click(within(screen.getByRole('navigation')).getByText('Player explorer'))
  await screen.findByRole('heading', { name: 'Player explorer' }, wait)
  expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe('2026')
}, 20000)

test('saves a current player from the explorer and finds them on the current shortlist', async () => {
  open('players')
  await screen.findByRole('button', { name: 'Starts' }, wait)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mbappe' } })
  fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: /Add Kylian Mbappé/ }))
  fireEvent.click(screen.getByRole('link', { name: /Shortlist/ }))
  await screen.findByRole('heading', { name: 'Shortlist' }, wait)
  expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe('2026')
  fireEvent.click(screen.getByRole('button', { name: /Remove Kylian Mbappé/ }))
  await find('Your shortlist is empty')
}, 20000)

test('transfer portraits follow the player through filtering and fall back to initials', async () => {
  open('current/moves')
  await screen.findByRole('heading', { name: 'All seasons' }, wait)
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'louey ben farhat' } })
  for (const label of screen.getAllByText('Louey Ben Farhat')) {
    const unlinked = label.closest('td')!
    expect(unlinked.querySelector('img')?.getAttribute('src')).toBe('/media/p1045852.jpg')
    expect(unlinked.querySelector('a')).toBeNull()
  }
  fireEvent.change(search, { target: { value: 'gouweleeuw' } })
  const link = screen.getByRole('link', { name: 'Jeffrey Gouweleeuw' })
  const image = link.querySelector('img')!
  expect(image.getAttribute('src')).toBe('/media/p106405.jpg')
  fireEvent.error(image)
  expect(link.querySelector('.photo')?.textContent).toBe('JG')
  expect(screen.getByRole('link', { name: 'Jeffrey Gouweleeuw' })).toBe(link)
  fireEvent.change(search, { target: { value: 'tim oermann' } })
  expect(screen.getByText('Tim Oermann').closest('td')?.querySelector('img')?.getAttribute('src')).toBe(
    '/media/p696164.jpg',
  )
}, 20000)

test('keeps authoritative links separate from reports on a player', async () => {
  open('current/moves')
  await screen.findByRole('heading', { name: 'All seasons' }, wait)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'enzo fernandez' } })
  const table = within(screen.getByRole('table'))
  expect(table.getByText('Manchester City')).toBeTruthy()
  expect(table.getByText('Official').getAttribute('href')).toMatch(/^https:\/\/www\.mancity\.com\//)
  fireEvent.click(table.getByText('Enzo Fernández'))
  await find('Transfer updates')
  const updates = screen.getByText('Transfer updates').closest('section')!
  expect(within(updates).getByText('Chelsea')).toBeTruthy()
  expect(within(updates).getByText('Manchester City')).toBeTruthy()
}, 20000)

test('historical profile links to its current-season page by source ID', async () => {
  open('player/720518/2025')
  fireEvent.click(await find('View updates'))
  await find('Recent appearances')
  expect(screen.getByRole('heading', { name: 'Roberto Fernández' })).toBeTruthy()
  expect(screen.getByText('Linked clubs')).toBeTruthy()
  expect(screen.getByText('Transfer updates')).toBeTruthy()
  expect(location.hash).toBe('#current/tm/720518')
}, 20000)

test('each club link cites a source and the RSS tab shows linked headlines', async () => {
  open('current/links')
  await screen.findByRole('heading', { name: 'All seasons' }, wait)
  const status = await screen.findByRole('status', { name: 'Linked clubs updates' }, wait)
  expect(status.textContent).toMatch(/Every 2 hours/)
  expect(status.textContent).toMatch(/\d+ pending/)
  expect(status.textContent).toMatch(/Last successful check|Awaiting first successful check/)
  const rows = document.querySelectorAll('.moves tbody tr')
  rows.forEach((row) => {
    expect(row.querySelector('td:first-child .photo')).toBeTruthy()
    expect(row.querySelector('a.source-link')?.getAttribute('href')).toMatch(/^https:\/\//)
    expect(row.textContent).toMatch(/GPT-OSS 120B|Manual review/)
  })
  document.querySelectorAll('a[href="#current/tm/324358"]').forEach((link) => {
    expect(link.querySelector('img')?.getAttribute('src')).toBe('/media/p324358.jpg')
  })
  fireEvent.click(screen.getByText('News'))
  await waitFor(() => expect(location.hash).toBe('#current/news'))
  document
    .querySelectorAll('.headline')
    .forEach((row) => expect(row.getAttribute('href')).toMatch(/^https:\/\//))
}, 20000)
