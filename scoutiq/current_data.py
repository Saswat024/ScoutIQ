"""Normalize public 2026/27 sources. No writes to training features or fitted models."""
from collections import Counter, defaultdict
from datetime import date, datetime
import csv
import html
from io import StringIO
import json
import re

import pandas as pd

from .news_tools import canonical, safe_link

LEAGUES = {"ENG_1_premier-league":"Premier League", "ESP_1_la-liga":"La Liga",
           "GER_1_bundesliga":"Bundesliga", "ITA_1_serie-a":"Serie A", "FRA_1_ligue-1":"Ligue 1"}
BASE = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/"
TRACKER = "https://www.theguardian.com/football/ng-interactive/2026/sep/01/mens-transfer-window-summer-2026-all-deals-from-europes-top-five-leagues"
MOVES = "https://interactive.guim.co.uk/2024/07/transfers/men-summer-2026.json"
BUND = "https://www.bundesliga.com/en/bundesliga/news/official-bundesliga-transfer-centre-summer-2026-37051/"
WINTER_DE = "https://www.bundesliga.com/en/bundesliga/news/official-bundesliga-transfer-centre-january-2027-40434"
OFFICIAL = {
    ("carlos baleba","manchester united"):"https://www.manutd.com/en/teams/mens-team/carlos-baleba",
    ("enzo fernandez","manchester city"):"https://www.mancity.com/news/mens/enzo-fernandez-signs-for-city-63923893",
    ("jeff ekhator","juventus"):"https://www.juventus.com/en/news/articles/jeff-ekhator-signs-for-juventus-01-07-26",
    ("nick woltemade","juventus"):"https://www.juventus.com/en/news/articles/nick-woltemade-joins-01-09-26",
    ("maghnes akliouche","paris saint germain"):"https://www.psg.fr/en/content/cp-maghnes-akliouche-signs-for-paris-saint-germain",
    ("gabriel jesus","barcelona"):"https://iaas-public-front-pro.laliga.com/en-US/news/repasa-el-mercado-de-fichajes-de-laliga-ea-sports-2026-27",
}
# These manually checked press reports supplement the short rolling RSS feeds.
REVIEWED = [
    ("2026-12-22","Roberto Fernández","AC Milan","Interest","AS",
     "https://as.com/futbol/primera/roberto-alternativa-del-milan-a-endrick-f202612-n/"),
    ("2026-12-21","Lisandro Martínez","Atlético Madrid","Interest","BBC Sport via Yahoo",
     "https://sports.yahoo.com/soccer/articles/man-utd-want-espanyols-fernandez-205151475.html"),
    ("2026-12-21","Erling Haaland","Barcelona","Interest","Barça Blaugranes",
     "https://www.barcablaugranes.com/fc-barcelona-transfer-rumors-news/141563/erling-haaland-could-cost-around-half-a-billion-euros"),
    ("2026-12-22","Ollie Watkins","Manchester United","Denied","BBC Sport",
     "https://www.bbc.co.uk/sport/football/articles/cmdxxr2yzkj9o"),
    ("2026-12-22","Ollie Watkins","Tottenham Hotspur","Denied","BBC Sport",
     "https://www.bbc.co.uk/sport/football/articles/cmdxxr2yzkj9o"),
]
STATS = ("minutes","goals","assists","shots","sot","saves","starter","yellow","red")
ALIASES = {
    "inter":"internazionale", "inter milan":"internazionale", "milan":"ac milan",
    "spurs":"tottenham hotspur", "tottenham":"tottenham hotspur","man utd":"manchester united",
    "man city":"manchester city","man united":"manchester united","psg":"paris saint germain",
    "brighton":"brighton hove albion","mainz 05":"mainz","deportivo la coruna":"deportivo",
    "auxerre":"aj auxerre","rennes":"stade rennais","hamburg":"hamburg sv",
    "newcastle":"newcastle united","leeds":"leeds united","nott m forest":"nottingham forest",
    "le havre ac":"le havre","sv elversberg":"elversberg","sv werder bremen":"werder bremen",
    "vfb stuttgart":"stuttgart","union berlin":"1 union berlin","schalke":"schalke 04",
    "paderborn":"paderborn 07","como 1907":"como", "1 koln":"cologne",
    "olympique marseille":"marseille","olympique lyon":"lyon", "real betis balompie":"real betis",
    "athletic bilbao":"athletic club", "atletico de madrid":"atletico madrid",
    "bayer 04 leverkusen":"bayer leverkusen","tsg 1899 hoffenheim":"hoffenheim","celta de vigo":"celta vigo",
    "olympique lyonnais":"lyon","rcd espanyol barcelona":"espanyol","espanyol barcelona":"espanyol",
    "real club deportivo espanyol":"espanyol","athletic club bilbao":"athletic club",
}


def club(s):
    name = canonical(s)
    name = re.sub(r"\b(fc|afc|cf|rc|sc|acff|ca|ud|svv|as|ssc|rcd|losc|us|bc|tsg)\b", " ", name)
    name = " ".join(name.split())
    return ALIASES.get(name,name)


def parse_matches(raw, code, today, *, cup=None):
    reader = csv.DictReader(StringIO(raw.decode("utf-8-sig"),newline=None))
    matches = {}
    ambiguous = set()
    for r in reader:
        day = date.fromisoformat(r["date"])
        if day>today or not date(2026,7,1)<=day<=date(2027,6,30):
            continue
        # Some cup benches include unused substitutes without recorded minutes.
        if cup and r["minutes"] == "" and r["starter"] == "0" and r["position"] == "SUB":
            continue
        row = {k:int(r[k]) for k in STATS}
        pid = int(r["player_id"])
        if not (r["name"].strip() and r["team"] and pid>0 and 0<=row["minutes"]<=130
                and row["starter"] in (0,1) and min(row.values())>=0 and r["side"] in ("H","A")):
            raise ValueError("Invalid appearance")
        if row["minutes"] == 0 and not row["starter"] and r["position"] == "SUB":
            continue
        row.update(om=pid,name=r["name"].strip(),team=r["team"],date=day.isoformat(),
                   position=r["position"],league=cup or LEAGUES[code],
                   opponent=r["away" if r["side"]=="H" else "home"])
        key = (day,pid)
        if key in ambiguous:
            continue
        if key in matches and matches[key] != row:
            # Some cup feeds reuse IDs for namesakes on different teams.
            if cup and matches[key]["team"] != row["team"]:
                ambiguous.add(key)
                del matches[key]
                continue
            raise ValueError("Conflicting appearance")
        matches[key] = row
    if not matches:
        raise ValueError("Missing appearances")
    return list(matches.values())


def historical(root):
    hist = pd.read_parquet(root/"phase2/season_features.parquet",columns=[
        "player_id","season","name","club_id","position","minutes","goals","assists","appearances","age"])
    hist = hist.sort_values("season").drop_duplicates("player_id", keep="last")
    clubs = pd.read_parquet(root/"processed/player_club_seasons.parquet",columns=[
        "player_id","season","club_id","club_name"])
    hist = hist.merge(clubs,how="left",validate="1:1")
    photo = pd.read_parquet(root/"phase2/display_photos.parquet")
    hist = hist.merge(photo,how="left",on="player_id",validate="1:1")
    countries = pd.read_parquet(root/"phase2/profiles.parquet",columns=["player_id","country_of_citizenship"])
    hist = hist.merge(countries,how="left",on="player_id",validate="1:1")
    return json.loads(hist.to_json(orient="records"))


def position(matches, previous):
    starts = [m["position"] for m in matches if m["position"] not in ("SUB","")]
    if not starts:
        return previous["position"] if previous else "Unknown"
    role = Counter(starts).most_common(1)[0][0]
    if role == "G":
        return "GK"
    if role.startswith("CD") or role in ("SW","LB","RB"):
        return "DF"
    return "FW" if "F" in role else "MF"


def aggregate(matches, history):
    grouped = defaultdict(list)
    by_name = defaultdict(list)
    clubs = defaultdict(set)
    for row in history:
        by_name[canonical(row["name"])].append(row)
        if row.get("club_name") and row.get("club_id"):
            clubs[club(row["club_name"])].add(row["club_id"])
    for row in matches:
        grouped[row["om"]].append(row)
    counts = Counter(canonical(v[-1]["name"]) for v in grouped.values())
    result = []
    for pid, rows in grouped.items():
        rows.sort(key=lambda m:m["date"])
        if len({m["date"] for m in rows}) != len(rows):
            raise ValueError("Cross-league appearance conflict")
        last = rows[-1]
        key = canonical(last["name"])
        options = by_name[key]
        # A common name or mononym must also match a club. Never join on a surname.
        if len(options)!=1 or counts[key]>1 or " " not in key:
            options = [p for p in options if p["season"]==2025 and
                       any(club(p["club_name"] or "")==club(m["team"]) for m in rows)]
        previous = options[0] if len(options)==1 else None
        if previous and (previous["season"]<2019 or (previous["age"] or 0)+2026-previous["season"]>46):
            previous = None
        p = {k:sum(r[k] for r in rows) for k in STATS}
        # Sample actual cumulative totals at up to six evenly spaced appearances.
        steps = {round(i*(len(rows)-1)/5) for i in range(6)}
        progress = []
        goals = assists = 0
        for i, match in enumerate(rows):
            goals += match["goals"]
            assists += match["assists"]
            if i in steps:
                progress.append(dict(date=match["date"], goals=goals, assists=assists))
        team_ids = clubs[club(last["team"])]
        recent = [{k:m[k] for k in ("date","team","opponent","minutes","goals","assists","shots","league")}
                  for m in rows[-5:][::-1]]
        p.update(om=pid, name=last["name"], team=last["team"], league=last["league"],
                 progress=progress, club_id=next(iter(team_ids)) if len(team_ids)==1 else None,
                 country=previous.get("country_of_citizenship") if previous else None,
                 date=last["date"], position=position(rows,previous), apps=len(rows),
                 teams=list(dict.fromkeys(r["team"] for r in rows)),recent=recent,
                 tm=previous["player_id"] if previous else None,
                 image=previous["image_url"] if previous else None,
                 previous={k:previous[k] for k in ("season","minutes","goals","assists","appearances","club_name")}
                 if previous else None)
        result.append(p)
    reused = Counter(p["tm"] for p in result if p["tm"])
    for p in result:
        if reused[p["tm"]]>1:
            p.update(tm=None,previous=None,image=None,country=None)
    return sorted(result,key=lambda p:(-p["goals"],-p["assists"],p["name"]))


def parse_transfers(raw,today,source=TRACKER):
    rows = json.loads(raw)["sheets"]["transfers"]
    deals = {}
    for row in rows:
        if row["Transfer status"].strip() != "Done deal":
            continue
        kind = row["Transfer type"].strip()
        stamp = row["On what date was the transfer announced?"]
        if not stamp or kind not in {"Loan","Fee","Free","Undisclosed fee","Released","Retired","Loan extended","Swap"}:
            continue
        day = datetime.strptime(stamp,"%d-%m-%Y").date()
        if day>today or not date(2026,1,1)<=day<=date(2027,6,30):
            continue
        name = row["Player name"].strip()
        old = row["What was the previous club?"].strip()
        new = row["What is the new club?"].strip()
        if not name or not old or not new or old==new:
            continue
        price = str(row.get("Price","")).replace(",","").strip()
        fee = int(price) if price.isdigit() and kind=="Fee" else None
        link = row.get("Link to a Guardian article","")
        if not safe_link(link,["theguardian.com"]):
            link = source
        deals[(name,old,new,day)] = dict(name=name,origin=old,club=new,date=day.isoformat(),
            kind={"Fee":"Transfer","Undisclosed fee":"Transfer"}.get(kind,kind),
            gbp=fee,url=link,official=OFFICIAL.get((canonical(name),club(new))) if source==TRACKER else None)
    if not deals:
        raise ValueError("Empty transfer source")
    return list(deals.values())


def bundesliga(raw):
    """Only cross-check named arrivals in the official transfer centre."""
    pages = re.findall(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>',
                       raw.decode("utf8"),re.S)
    arrivals = set()
    for page in pages:
        body = json.loads(page).get("articleBody","")
        team = ""
        for line in html.unescape(body).splitlines():
            line = line.strip()
            if ":" not in line and 1<len(line)<45:
                team = line
            if team and line.startswith("In:"):
                for name in re.findall(r"(?:^|,\s*)([^(),]+?)\s*\([^)]*\)",line[3:].strip()):
                    arrivals.add((canonical(name),club(team)))
    if not arrivals:
        raise ValueError("No official arrivals")
    return sorted(arrivals)


def winter_announcements(raw,today):
    """The Bundesliga article gives a window and publication date, not individual move dates."""
    pages = re.findall(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>',
                       raw.decode("utf8"),re.S)
    deals = {}
    for page in pages:
        block = json.loads(page)
        if not block.get("articleBody"):
            continue
        stamp = min(today,date.fromisoformat(block["dateModified"][:10])).isoformat()
        team = ""
        for line in html.unescape(block["articleBody"]).splitlines():
            line = line.strip()
            if ":" not in line and 2<len(line)<45 and line!="Out":
                team = line
            if not team or not line.startswith(("In:","Out:")):
                continue
            direction,players = line.split(":",1)
            for who,detail in re.findall(r"(?:^|,\s*)([^(),]+?)\s*\(([^)]*)\)",players.strip()):
                other,_,notes = detail.partition(",")
                old,new = (other,team) if direction=="In" else (team,other)
                kind = "Transfer"
                if "end of loan" in notes:
                    kind="Loan return"
                elif "loan" in notes and "permanent" not in notes:
                    kind="Loan"
                if other.lower()=="retired":
                    new=kind="Retired"
                deals[(who,club(old),club(new))] = dict(name=who.strip(),origin=old.strip(),
                    club=new.strip(),kind=kind,gbp=None,date=stamp,window="January 2027",
                    official=WINTER_DE,url=WINTER_DE)
    if not deals:
        raise ValueError("Missing winter roster")
    return list(deals.values())


def attach(players, history, deals, reports, official, today):
    active, past = defaultdict(list), defaultdict(list)
    for p in players:
        active[canonical(p["name"])].append(p)
    for p in history:
        past[canonical(p["name"])].append(p)

    def resolve(item,is_move):
        key = canonical(item["name"])
        new = club(item["club"])
        known = {new,club(item.get("origin",""))}
        options = active[key]
        if is_move:
            options = [p for p in options if known.intersection(club(t) for t in p["teams"])]
        live = options[0] if len(options)==1 else None
        tm = live["tm"] if live else None
        if not live and not active[key]:
            valid = [p for p in past[key] if p["season"]>=2023]
            if is_move or " " not in key:
                valid = [p for p in valid if club(p["club_name"] or "") in known]
            if len(valid)==1:
                tm = valid[0]["player_id"]
        return dict(item,tm=tm,om=live["om"] if live else None,
                    name=live["name"] if live else item["name"])

    moves = []
    official = {tuple(x) for x in official}
    for deal in deals:
        m = resolve(deal,True)
        if not m["official"] and m["date"]<"2026-10-01" and (canonical(m["name"]),club(m["club"])) in official:
            m["official"] = BUND
        moves.append(m)
    moves.sort(key=lambda r:r["date"],reverse=True)
    articles = [*reports]
    for day,name,destination,stage,source,url in REVIEWED:
        articles.append(dict(date=day,name=name,club=destination,stage=stage,source=source,url=url,method="Reviewed"))
    links = {}
    for report in sorted(articles,key=lambda r:r.get("published",r["date"]),reverse=True):
        if not 0<=(today-date.fromisoformat(report["date"])).days<=30:
            continue
        r = resolve(report,False)
        key = (canonical(r["name"]),club(r["club"]))
        if not (r["tm"] or r["om"]):
            continue
        if any(m["date"]>=r["date"] and canonical(m["name"])==key[0] and club(m["club"])==key[1] for m in moves):
            continue
        if any(p["om"]==r["om"] and club(p["team"])==key[1] for p in active[key[0]]):
            continue
        latest = links.setdefault(key, dict(r,other_sources=[]))
        known_urls = {latest["url"], *(s["url"] for s in latest["other_sources"])}
        if r["url"] not in known_urls:
            latest["other_sources"].append({k:r[k] for k in ("source","date","url","stage")})
    for link in links.values():
        link["source_count"] = len({r["source"] for r in [link,*link["other_sources"]]})
        link["support_count"] = len({r["source"] for r in [link,*link["other_sources"]]
                                     if r["stage"]==link["stage"]})
        link["mixed"] = any(r["stage"]!=link["stage"] for r in link["other_sources"])
    return moves,list(links.values())
