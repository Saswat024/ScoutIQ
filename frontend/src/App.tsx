import { useState, useEffect } from 'react'
import { Bookmark, ExternalLink, Menu, X } from 'lucide-react'
import { currentYear, type Player, useApi, years } from './api'
import { Desk, Busy } from './ui'
import { Explorer } from './Explorer'
import { PlayerProfile, Models } from './Profile'
import { Compare, Similar, Builder } from './Recruitment'
import { AllSeasons, CurrentProfile, LiveExplorer } from './Current'
import { CompetitionProvider } from './Competitions'

const links = {
  players: 'Player explorer',
  current: 'All seasons',
  compare: 'Compare',
  similar: 'Replacements',
  squad: 'Squad builder',
  models: 'Models',
}
const storageKey = 'scoutiq:bookmarks:v1'
function readSaved(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return Array.isArray(saved) ? saved.filter(Number.isInteger) : []
  } catch {
    return []
  }
}
export default function App() {
  const [hash, setHash] = useState(location.hash)
  const [menu, show] = useState(false)
  const [saved, save] = useState<number[]>(readSaved)
  const [warning, warn] = useState(false)
  const [section, rawId, other, opponent] = hash.slice(1).split('/')
  const page = section || 'players'
  const id = Number(rawId)
  const [season, choose] = useState(2025)
  const explorer = page === 'players' || page === 'shortlist'
  const liveCompare = page === 'compare' && rawId === 'live'
  const year = liveCompare
    ? currentYear
    : explorer
      ? years.includes(id)
        ? id
        : currentYear
      : page === 'player' && years.includes(Number(other))
        ? Number(other)
        : season
  const useArchive = page !== 'current' && year !== currentYear
  const { value: players, error } = useApi<Player[]>(useArchive ? '/v1/explore/' + year : null)
  useEffect(() => {
    const navigate = () => {
      setHash(location.hash)
      show(false)
      window.scrollTo(0, 0)
    }
    const restore = () => save(readSaved())
    window.addEventListener('hashchange', navigate)
    window.addEventListener('storage', restore)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('storage', restore)
    }
  }, [])
  useEffect(() => {
    if ((page === 'player' || explorer) && year !== currentYear) choose(year)
  }, [page, year, explorer])
  function setYear(y: number) {
    if (explorer) {
      location.hash = y === currentYear ? page : page + '/' + y
      return
    }
    choose(y)
    if (page === 'player') location.hash = 'player/' + id + '/' + y
    else if (page === 'similar' || page === 'compare') location.hash = page
  }
  function toggle(n: number) {
    const items = saved.includes(n) ? saved.filter((i) => i !== n) : [...saved, n]
    save(items)
    try {
      localStorage.setItem(storageKey, JSON.stringify(items))
      warn(false)
    } catch {
      warn(true)
    }
  }
  const active = page === 'player' ? 'players' : page
  const cupYear =
    page === 'current'
      ? rawId === 'tm' || rawId === 'om'
        ? currentYear
        : !rawId || rawId === 'players'
          ? 0
          : null
      : explorer || page === 'player' || page === 'compare'
        ? year
        : null
  function content() {
    switch (page) {
      case 'models':
        return <Models />
      case 'current':
        return (rawId === 'tm' || rawId === 'om') && Number(other) > 0 ? (
          <CurrentProfile namespace={rawId} id={Number(other)} />
        ) : (
          <AllSeasons section={rawId} />
        )
      case 'players':
      case 'shortlist':
        if (page === 'players' && rawId === 'om' && Number(other) > 0)
          return <CurrentProfile namespace="om" id={Number(other)} explorer />
        return year === currentYear ? (
          <LiveExplorer key={page} shortlist={page === 'shortlist'} />
        ) : (
          <Explorer key={page} shortlist={page === 'shortlist'} />
        )
      case 'player':
        return <PlayerProfile key={id} id={id} />
      case 'compare':
        if (liveCompare) return <Compare first={Number(other)} second={Number(opponent)} />
        return <Compare first={id} second={Number(other)} />
      case 'similar':
        return <Similar id={id} />
      case 'squad':
        return <Builder key={year} />
      default:
        return <Explorer key="all" />
    }
  }
  return (
    <Desk.Provider value={{ players: players || [], year, setYear, saved, toggle }}>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="#players" onClick={() => show(false)}>
            <img src="/scout.svg" alt="" />
            <span>
              Scout<b>IQ</b>
            </span>
          </a>
          <nav className={menu ? 'open' : ''} aria-label="Main">
            {Object.entries(links).map(([key, label]) => (
              <a
                key={key}
                href={'#' + key}
                aria-current={active === key ? 'page' : undefined}
                onClick={() => show(false)}
              >
                {label}
              </a>
            ))}
          </nav>
          <a
            className={'btn shortlist ' + (active === 'shortlist' ? 'soft' : '')}
            href={year === currentYear || page === 'current' ? '#shortlist' : '#shortlist/' + year}
            onClick={() => show(false)}
          >
            <Bookmark />
            Shortlist<span>{saved.length}</span>
          </a>
          <button className="icon menu" aria-label="Menu" aria-expanded={menu} onClick={() => show(!menu)}>
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <main className="wrap">
        {warning && (
          <p className="warning">
            Browser storage is unavailable. This shortlist will last until you reload.
          </p>
        )}
        <CompetitionProvider season={cupYear}>
          {players || !useArchive ? (
            content()
          ) : (
            <>
              <Busy error={error} />
              {error && (
                <button className="btn" onClick={() => location.reload()}>
                  Retry
                </button>
              )}
            </>
          )}
        </CompetitionProvider>
      </main>
      <footer className="wrap">
        <span>
          ScoutIQ · Transfermarkt 2015/16 – 2025/26 · <a href="#current">Open Matchday 2026/27</a>
        </span>
        <a href="/docs" target="_blank" rel="noreferrer">
          API docs <ExternalLink />
        </a>
      </footer>
    </Desk.Provider>
  )
}
