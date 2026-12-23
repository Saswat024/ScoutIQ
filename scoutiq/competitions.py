"""Competition data is independent of the league snapshots used for model inputs."""
import csv
import gzip
import json
import os
from collections import defaultdict
from functools import lru_cache
from uuid import uuid4

from fastapi import HTTPException, Response

from . import current_data as cd
from .news_tools import canonical
from .seasons import FIRST, LAST

CUPS = {
    "CL": "Champions League", "EL": "Europa League", "UCOL": "Conference League",
    "FAC": "FA Cup", "CGB": "Carabao Cup", "CDR": "Copa del Rey", "DFB": "DFB-Pokal",
    "CIT": "Coppa Italia", "CDF": "Coupe de France",
    "USC": "UEFA Super Cup", "GBCS": "Community Shield", "DFL": "German Super Cup",
    "SUC": "Spanish Super Cup", "SCI": "Supercoppa Italiana", "FRCH": "Trophée des Champions",
    "CLQ": "Champions League qualifying", "ELQ": "Europa League qualifying",
    "ECLQ": "Conference League qualifying",
}
FOLDERS = {
    "CL":"UEFA_1_champions-league", "EL":"UEFA_1_europa-league", "UCOL":"UEFA_1_conference-league",
    "FAC":"ENG_CUP_fa-cup", "CGB":"ENG_CUP_efl-cup", "CDR":"ESP_CUP_copa-del-rey",
    "DFB":"GER_CUP_dfb-pokal", "CIT":"ITA_CUP_coppa-italia", "CDF":"FRA_CUP_coupe-de-france",
    "SCI":"ITA_CUP_supercoppa",
}
SOURCES = {code:cd.BASE+folder+"/players_2627.csv" for code,folder in FOLDERS.items()}


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix("."+uuid4().hex+".tmp")
    try:
        tmp.write_bytes(gzip.compress(json.dumps(data, separators=(",",":"), ensure_ascii=False,
                                                 allow_nan=False).encode(), mtime=0))
        os.replace(tmp,path)
    finally:
        tmp.unlink(missing_ok=True)


def read(path):
    return json.loads(gzip.decompress(path.read_bytes())) if path.exists() else {}


def snapshot(root, responses, players, leagues, today):
    path = root/"live/cup_live.json.gz"
    old = read(path)
    coverage = old.get("coverage", {})
    roster = {p["om"]:canonical(p["name"]) for p in players}
    fixtures = defaultdict(list)
    # A compact per-player match log keeps the live chart and profile in sync.
    def fixture(code, m):
        return [code, m["date"], m["team"], m["opponent"], *(m[k] for k in cd.STATS)]

    for matches in leagues.values():
        for m in matches:
            fixtures[str(m["om"])].append(fixture("league", m))
    for code, job in responses.items():
        try:
            rows = cd.parse_matches(job.result(), code, today, cup=CUPS[code])
            latest = max(m["date"] for m in rows)
            prior = coverage.get(code, {})
            if latest < prior.get("through","") or len(rows) < prior.get("rows",0)*.98:
                raise ValueError("Truncated cup feed")
            tracked = [m for m in rows if roster.get(m["om"]) == canonical(m["name"])]
            if prior.get("tracked") and not tracked:
                raise ValueError("Player IDs no longer match")
            for m in tracked:
                fixtures[str(m["om"])].append(fixture(code, m))
            coverage[code] = dict(through=latest, rows=len(rows), tracked=len(tracked))
        except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, csv.Error):
            coverage.setdefault(code,{})["failed"] = True
            for pid, log in old.get("matches",{}).items():
                if int(pid) in roster:
                    fixtures[pid].extend(m for m in log if m[0]==code)
    splits = {}
    for pid, log in fixtures.items():
        log.sort(key=lambda m:m[1])
        clubs = defaultdict(lambda:[0]*(1+len(cd.STATS)))
        for code, _, team, _, *stats in log:
            if code != "league":
                values = clubs[code,team]
                values[0] += 1
                for i, stat in enumerate(stats, 1):
                    values[i] += stat
        if clubs:
            splits[pid] = [[code, team, *values] for (code, team),values in clubs.items()]
    save(path, dict(players=splits, matches=fixtures, coverage=coverage))


def register(api, root):
    archive = root/"live/cup_history.json.gz"
    current = root/"live/cup_live.json.gz"

    @lru_cache(maxsize=1)
    def live_data(version):
        return read(current)

    @lru_cache(maxsize=1)
    def history():
        return read(archive)

    def now():
        return live_data(current.stat().st_mtime_ns if current.exists() else 0)

    @api.get("/v1/competitions/{season}")
    def competitions(season:int, competition:str|None=None):
        """0 selects all seasons. IDs are Open Matchday for 2026, Transfermarkt for the archive."""
        if season != 0 and not FIRST <= season <= LAST+1:
            raise HTTPException(404, "Season unavailable")
        if competition is not None and competition not in CUPS:
            raise HTTPException(422, "Unknown cup")
        seasons = {}
        for year in ([season] if season else range(FIRST,LAST+2)):
            data = now() if year==LAST+1 else history().get(str(year),{})
            splits = data.get("players",{})
            if competition:
                splits = {pid:rows for pid,values in splits.items()
                          if (rows:=[r for r in values if r[0]==competition])}
            seasons[year] = dict(players=splits,coverage=data.get("coverage",{}))
        return Response(json.dumps(dict(names=CUPS,seasons=seasons),separators=(",",":")),
                        media_type="application/json",headers={"Cache-Control":"no-cache"})

    @api.get("/v1/competitions/current/{om}/matches")
    def matches(om:int):
        return [dict(code=code,date=day,team=team,opponent=opponent,**dict(zip(cd.STATS,stats)))
                for code,day,team,opponent,*stats in now().get("matches",{}).get(str(om),[])]
