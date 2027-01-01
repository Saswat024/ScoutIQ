"""Phase 4B. Refresh independent current-season snapshots with atomic, last-good storage."""
import argparse
from csv import Error as csv_error
from xml.etree.ElementTree import ParseError as xml_error
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
from threading import Lock
from urllib.request import Request, urlopen
from uuid import uuid4

from fastapi import HTTPException
from fastapi.responses import JSONResponse

from . import current_data as cd
from . import news_tools as nt
from . import portraits
from . import competitions, link_store

FPL = "https://fantasy.premierleague.com/api/bootstrap-static/"
LALIGA = "https://www.laliga.com/en-BR/player/raphinha"
WINDOW = "https://www.theguardian.com/football/transfer-window"
SOURCES = {code: cd.BASE+code+"/players_2627.csv" for code in cd.LEAGUES}
SOURCES.update(fpl=FPL,llp=LALIGA)
FEEDS = {name: info[0] for name,info in nt.RSS.items()}
TRANSFERS = dict(moves=cd.MOVES,bund=cd.BUND,winterde=cd.WINTER_DE)
GUARD = Lock()
DEFAULT = nt.ROOT/"data"


def download(name,url):
    """No URL is provided by a user or by the model."""
    request = Request(url,headers={"User-Agent":"ScoutIQ/0.4 football data reader"})
    with urlopen(request,timeout=20) as resp:
        data = resp.read(8_000_001)
    if len(data)>8_000_000 or not data:
        raise ValueError("Invalid size")
    return data


def winter(fetch, today):
    """Discover the new men's tracker when The Guardian links it. Only use known hosts and paths."""
    page = fetch("window",WINDOW).decode("utf8")
    target = re.search(r'href="(?:https://www\.theguardian\.com)?(/football/ng-interactive/'
                       r'(?:2026/dec|2027/(?:jan|feb))/\d{2}/mens-transfer-window-[a-z0-9-]+)"',page)
    if not target:
        return []
    link = "https://www.theguardian.com"+target[1]
    body = fetch("winter_page",link).decode("utf8")
    source = re.search(r'https://interactive\.guim\.co\.uk/[\d/]+transfers/men-(?:winter|january)-2027\.json',body)
    if not source:
        return []
    return cd.parse_transfers(fetch("winter_data",source[0]),today,link)


def minute_sources(name, raw):
    results = []
    if name=="llp":
        block = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>',raw.decode(),re.S)
        if not block:
            raise ValueError("Unknown league page")
        data = json.loads(block[1])["props"]["pageProps"]
        if data["player"]["slug"]!="raphinha":
            raise ValueError("Unexpected profile")
        row = data["allSquadsData"][0]
        stats = {s["name"]:s["stat"] for s in row["playerStats"]}
        results.append(dict(names=["raphinha"],team=cd.club(row["club"]["nickname"]),
                            starts=stats["starts"],minutes=stats["time_played"],
                            goals=stats["goals"],apps=stats["appearances"],source="LaLiga"))
    else:
        data = json.loads(raw)
        if not data["events"][0]["deadline_time"].startswith("2026-08"):
            raise ValueError("Wrong FPL season")
        teams = {t["id"]:cd.club(t["name"]) for t in data["teams"]}
        for p in data["elements"]:
            if p["minutes"]>0:
                results.append(dict(names=list({nt.canonical(p["first_name"]+" "+p["second_name"]),
                                                 nt.canonical(p["web_name"])}),
                                    team=teams[p["team"]],starts=p["starts"],minutes=p["minutes"],
                                    goals=p["goals_scored"],source="Premier League FPL"))
    if not results:
        raise ValueError("No totals")
    return results


def apply_minutes(players,totals):
    index = defaultdict(list)
    for r in totals:
        for name in r["names"]:
            index[(name,r["team"])].append(r)
    for p in players:
        p["minute_source"] = None
        p.pop("g90",None)
        league = p["league"]
        if league not in ("Premier League","La Liga") or len(p["teams"])>1:
            continue
        rows = index.get((nt.canonical(p["name"]),cd.club(p["team"])),[])
        if len(rows)!=1:
            continue
        r = rows[0]
        if (p["starter"]==r["starts"] and p["goals"]==r["goals"] and
                p["apps"]==r.get("apps",p["apps"]) and 0<r["minutes"]<=p["apps"]*90):
            p["minutes"] = r["minutes"]
            p["minute_source"] = r["source"]


def read(path,default):
    return json.loads(path.read_text(encoding="utf8")) if path.is_file() else default


def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp = path.with_suffix("."+uuid4().hex+".tmp")
    try:
        tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False),encoding="utf8")
        os.replace(tmp,path)
    finally:
        tmp.unlink(missing_ok=True)


def due(checked, now, hours):
    return not checked or datetime.fromisoformat(checked)+timedelta(hours=hours)<=now


def news_due(checked, now):
    # The external schedule targets odd minutes in each even UTC hour.
    # Use the same two-hour window even if a previous check ran a few minutes late.
    return not checked or int(datetime.fromisoformat(checked).timestamp()//7200)<int(now.timestamp()//7200)


def refresh(root=DEFAULT, force=False, fetch=download, send=nt.chat, now=None):
    now = now or datetime.now(timezone.utc)
    stamp, today = now.isoformat(timespec="seconds"), now.date()
    folder = root/"live"
    with GUARD:
        state = read(folder/"feeds.json",{})
        stats_due = force or due(state.get("stats_check"),now,24)
        moves_due = force or due(state.get("moves_check"),now,6)
        db = link_store.configured()
        restored = False
        storage = "Local snapshot"
        if db:
            try:
                restored = link_store.restore(state)
                storage = "Supabase"
            except (OSError,ValueError,TypeError,KeyError):
                storage = "Storage unavailable"
        if restored and state.get("matches"):
            state["storage"] = storage
            write(folder/"feeds.json",state)
            write(folder/"dashboard.json",assemble(root,state,stamp))
        scheduled = force or news_due(state.get("news_check"),now) or state.get("news_feeds")!=sorted(FEEDS)
        # Permit one extra scheduler pass after transient failures, even on a cold start.
        ai = state.get("ai",{})
        retry_at = ai.get("retry_at")
        if "retry_at" not in ai and ai.get("status") == "Provider error" and ai.get("pending"):
            # Snapshots written before retry metadata existed.
            retry_at = state.get("news_check")
        check_news = scheduled or bool(retry_at and datetime.fromisoformat(retry_at) <= now)
        if not (stats_due or moves_due or check_news or
                state.get("storage")!=storage or state.get("retry_save")):
            return
        failures = set(state.get("failed",[]))
        queries = {}
        if stats_due:
            queries.update(SOURCES)
            state["stats_check"] = stamp
        if moves_due:
            queries.update(TRANSFERS)
            state["moves_check"] = stamp
        if check_news:
            failures.difference_update(set(state.get("news_feeds",[]))-set(FEEDS))
            queries.update(FEEDS)
            state["news_check"] = stamp
            state["news_feeds"] = sorted(FEEDS)
        stories = {}
        league_rows = state.setdefault("matches",{})
        updated = state.setdefault("updated",{})
        # Retain the last complete data on a failed, empty or truncated download.
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = {k:pool.submit(fetch,k,v) for k,v in queries.items()}
            cups = {k:pool.submit(fetch,k,v) for k,v in competitions.SOURCES.items()} if stats_due else {}
            for name,job in responses.items():
                try:
                    raw = job.result()
                    if name in cd.LEAGUES:
                        rows = cd.parse_matches(raw,name,today)
                        old = league_rows.get(name,[])
                        if old and (len(rows)<len(old)*.98 or
                                    max(m["date"] for m in rows)<max(m["date"] for m in old)):
                            raise ValueError("Incomplete season")
                        league_rows[name] = rows
                    elif name in ("fpl","llp"):
                        state[name] = minute_sources(name,raw)
                    elif name=="moves":
                        moves = cd.parse_transfers(raw,today)
                        if len(moves)<.97*len(state.get("moves",[])):
                            raise ValueError("Partial tracker")
                        state["moves"] = moves
                    elif name=="bund":
                        state[name] = cd.bundesliga(raw)
                    elif name=="winterde":
                        state[name] = cd.winter_announcements(raw,today)
                    else:
                        stories.update(nt.feed(raw,name,now))
                    updated[name] = stamp
                    failures.discard(name)
                except (OSError,ValueError,TypeError,KeyError,IndexError,AttributeError,csv_error,xml_error):
                    failures.add(name)
        if moves_due and date(2026,12,20)<=today<=date(2027,3,1):
            try:
                window = winter(fetch,today)
                if window and len(window)>=len(state.get("winter",[]))*.97:
                    state["winter"] = window
                    updated["winter"] = stamp
                failures.discard("winter")
            except (OSError,ValueError,KeyError,TypeError,IndexError):
                failures.add("winter")
        if check_news:
            state["ai"] = nt.analyse(stories,state.get("ai",{}),now,send)
            if not scheduled:
                state["ai"]["retry_at"] = None
            if set(FEEDS)-failures and state["ai"]["status"] in ("Checked","Up to date"):
                state["news_success"] = stamp
            cutoff = (today-timedelta(days=10)).isoformat()
            headlines = {h["url"]:h for h in state.get("news",[]) if h["date"]>=cutoff}
            for s in stories.values():
                headlines[s["url"]] = dict(source=s["outlet"],date=s["published"][:10],url=s["url"],
                                            title=s["title"])
            state["news"] = sorted(headlines.values(),key=lambda h:h["date"],reverse=True)[:25]
        state["failed"] = sorted(failures)
        if db and (check_news or state.get("retry_save")):
            try:
                if storage != "Supabase":
                    raise ValueError("No previous state available")
                link_store.save(state)
                state.pop("retry_save",None)
            except (OSError,ValueError,TypeError,KeyError):
                storage = "Storage unavailable"
                state["retry_save"] = True
        state["storage"] = storage
        if not league_rows:
            raise RuntimeError("No player data available")
        dashboard = assemble(root,state,stamp)
        write(folder/"feeds.json",state)
        write(folder/"dashboard.json",dashboard)
        if cups and dashboard.get("players"):
            competitions.snapshot(root,cups,dashboard["players"],league_rows,today)
        return dashboard["status"]


def assemble(root,state,stamp):
    history = cd.historical(root)
    rows = [m for items in state["matches"].values() for m in items]
    players = cd.aggregate(rows,history)
    # Only join by an established player ID. Never infer a price from a name or a photo.
    valuations = read(root / "live/market_values.json", {})
    for player in players:
        value = valuations.get(str(player["tm"])) if player["tm"] else None
        if not value or value["value_date"] > stamp[:10]:
            value = {"value_date": None, "value_eur": None}
        player.update(value)
    apply_minutes(players,state.get("fpl",[])+state.get("llp",[]))
    ai = state.get("ai",{})
    deals = state.get("moves",[])+state.get("winter",[])
    winter_by_name = {(nt.canonical(m["name"]),cd.club(m["club"])):m for m in state.get("winter",[])}
    for deal in state.get("winterde",[]):
        existing = winter_by_name.get((nt.canonical(deal["name"]),cd.club(deal["club"])))
        if existing:
            existing["official"] = cd.WINTER_DE
        else:
            deals.append(deal)
    moves,links = cd.attach(players,history,deals,
                            ai.get("reports",[]),state.get("bund",[]),date.fromisoformat(stamp[:10]))
    portraits.attach(root, [*moves, *links])
    coverage = [{"league":cd.LEAGUES[k],"through":max(m["date"] for m in v),
                 "source":SOURCES[k],"updated":state["updated"][k]} for k,v in state["matches"].items()]
    status = dict(season="2026/27",refreshed=stamp,coverage=coverage,
                  stats_check=state.get("stats_check"),news_check=state.get("news_check"),
                  news_success=state.get("news_success"), storage=state.get("storage","Local snapshot"),
                  checked_stories=ai.get("batch_count",0),feed_count=len(FEEDS),
                  feeds_ok=len(set(FEEDS).intersection(state.get("news_feeds",[]))-set(state["failed"])),
                  failed=[cd.LEAGUES.get(k,k) for k in state["failed"]],
                  matched=sum(p["tm"] is not None for p in players),appearance_count=len(rows),
                  model=nt.MODEL,groq=ai.get("status","Waiting"),pending=ai.get("pending",0),
                  fixtures_through=max(m["date"] for m in rows),
                  official=sum(bool(m["official"]) for m in moves),
                  tracker_through=max((m["date"] for m in moves),default=None))
    return dict(status=status,players=players,moves=moves,links=links,news=state.get("news",[]))


def run_schedule(stop,root=DEFAULT):
    while not stop.is_set():
        try:
            refresh(root)
        except Exception as exc:
            print("Current-season update deferred. Keeping last saved data.",type(exc).__name__,flush=True)
        stop.wait(900)


def register(api,root):
    path = root/"live/dashboard.json"
    cache = {}
    lock = Lock()

    def current():
        if not path.is_file():
            raise HTTPException(503,"Current data missing. Run python -m scoutiq.live.")
        with lock:
            version = path.stat().st_mtime_ns
            if cache.get("version")!=version:
                cache.update(data=read(path,{}),version=version)
            return cache["data"]

    @api.get("/v1/links/status")
    def link_status():
        status = current()["status"]
        return JSONResponse({k:status.get(k) for k in ("news_check","news_success","storage","groq",
                            "pending","checked_stories","feed_count","feeds_ok")},
                            headers={"Cache-Control":"no-store"})

    @api.get("/v1/current")
    def directory():
        data = current()
        status = dict(data["status"],key_configured=bool(nt.key()))
        players = [{k:v for k,v in p.items() if k not in ("recent","previous","progress")} for p in data["players"]]
        return JSONResponse(dict(status=status,players=players,moves=data["moves"],links=data["links"],
                                 news=data["news"]),headers={"Cache-Control":"no-store"})

    @api.get("/v1/current/players/{namespace}/{player_id}")
    def detail(namespace:str,player_id:int):
        if namespace not in ("tm","om") or player_id<=0:
            raise HTTPException(404,"Unknown player key")
        data = current()
        def matches(row):
            return row[namespace]==player_id
        return {"player":next(filter(matches,data["players"]),None),
                "moves":list(filter(matches,data["moves"])),"links":list(filter(matches,data["links"])),
                "refreshed":data["status"]["refreshed"]}


if __name__=="__main__":
    parser = argparse.ArgumentParser(description="Refresh ScoutIQ 2026/27 data")
    parser.add_argument("--force",action="store_true",help="Refresh before the next scheduled check")
    args = parser.parse_args()
    summary = refresh(force=args.force)
    print(json.dumps(summary,indent=2) if summary else "Current data was checked recently.")
