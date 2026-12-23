"""Build display-only cup splits for players in the frozen five-league directory."""
from collections import Counter, defaultdict
from pathlib import Path

import pandas as pd

from .competitions import CUPS, save
from .seasons import read, unique, FIRST, LAST


def conference(raw, games):
    # UCOL has lineups and events but no appearance feed in this export.
    fixtures = games[games.competition_id.eq("UCOL")].set_index("game_id")
    lineups = read(raw, "game_lineups", "game_id player_id club_id type")
    events = read(raw, "game_events",
                  "game_id minute type club_id player_id description player_in_id player_assist_id")
    lineups = lineups[lineups.game_id.isin(fixtures.index)].drop_duplicates()
    events = events[events.game_id.isin(fixtures.index)]
    actions = defaultdict(list)
    for e in events.sort_values("minute", kind="stable").itertuples():
        actions[e.game_id].append(e)
    for gid, lineup in lineups.groupby("game_id"):
        match = fixtures.loc[gid]
        log = actions[gid]
        if not log or lineup.player_id.duplicated().any():
            continue
        length = 120 if any(e.minute > 90 or e.type == "Shootout" for e in log) else 90
        starters = lineup[lineup.type.eq("starting_lineup")]
        teams = dict(zip(lineup.player_id, lineup.club_id))
        entered = dict.fromkeys(starters.player_id, 0)
        left, goals, assists, scores = {}, Counter(), Counter(), Counter()
        home, away = match.home_club_id, match.away_club_id
        valid = {c for c in (home, away) if (starters.club_id == c).sum() == 11}
        for e in log:
            pid, club = e.player_id, e.club_id
            desc = str(e.description).lower()
            if e.type == "Substitutions":
                if (pid not in entered or pid in left or teams.get(pid) != club
                        or teams.get(e.player_in_id) != club or e.player_in_id in entered):
                    valid.discard(club)
                    continue
                left[pid] = e.minute
                entered[int(e.player_in_id)] = e.minute
            elif e.type == "Cards" and ("red card" in desc or "second yellow" in desc):
                if pid in entered and pid not in left:
                    left[pid] = e.minute
            elif e.type == "Goals":
                if "own-goal" in desc:
                    if teams.get(pid) not in (home, away):
                        valid.clear()
                        break
                    club = away if teams[pid] == home else home
                else:
                    if pid not in entered or teams.get(pid) != club:
                        valid.discard(club)
                    goals[pid] += 1
                scores[club] += 1
                if pd.notna(e.player_assist_id) and teams.get(e.player_assist_id) == club:
                    assists[int(e.player_assist_id)] += 1
        # Never count shoot-out kicks or use an unreconciled event log.
        if (scores[home], scores[away]) != (match.home_club_goals, match.away_club_goals):
            continue
        for pid, start in entered.items():
            if teams[pid] in valid:
                yield dict(game_id=gid, player_id=pid, player_club_id=teams[pid],
                           goals=goals[pid], assists=assists[pid], minutes_played=left.get(pid, length)-start)


def build(raw, root):
    games = read(raw, "games", "game_id competition_id season date home_club_id away_club_id "
                 "home_club_goals away_club_goals home_club_name away_club_name")
    games = games[games.competition_id.isin(CUPS) & games.season.between(FIRST, LAST)].copy()
    # Some Carabao Cup editions carry the previous year's season key.
    dates = pd.to_datetime(games.date)
    games.loc[games.competition_id.eq("CGB"), "season"] = dates.dt.year - (dates.dt.month < 7).astype(int)
    apps = read(raw, "appearances", "game_id player_id player_club_id goals assists minutes_played")
    apps = apps[apps.game_id.isin(games.game_id)]
    missing = games[~games.game_id.isin(apps.game_id)]
    reconstructed = pd.DataFrame(conference(raw, missing))
    apps = unique(pd.concat([apps, reconstructed]), ["game_id", "player_id"], "cups", {})
    apps = apps.merge(games, on="game_id", validate="m:1")
    stats = apps[["goals", "assists", "minutes_played"]]
    if stats.isna().any().any() or (stats < 0).any().any():
        raise ValueError("Invalid cup stats")
    home = apps.player_club_id.eq(apps.home_club_id)
    if not (home | apps.player_club_id.eq(apps.away_club_id)).all():
        raise ValueError("Invalid club for fixture")
    apps["club"] = apps.home_club_name.where(home, apps.away_club_name).fillna("Unknown")
    roster = pd.read_parquet(root/"phase2/season_features.parquet", columns=["season", "player_id"])
    tracked = apps.merge(roster, on=["season", "player_id"], validate="m:1")
    groups = tracked.groupby(["season", "player_id", "competition_id", "player_club_id"])
    totals = groups.agg(club=("club","last"), apps=("game_id","size"),
                        minutes=("minutes_played","sum"), goals=("goals","sum"), assists=("assists","sum"))
    output = {}
    for season in range(FIRST, LAST+1):
        splits, coverage = defaultdict(list), {}
        for (pid, code, _), row in totals.loc[season].iterrows():
            splits[str(pid)].append([code, *row.tolist()])
        for code, group in games[games.season.eq(season)].groupby("competition_id"):
            counts = apps[apps.game_id.isin(group.game_id)].groupby(["game_id","player_club_id"]).size()
            coverage[code] = dict(through=group.date.max(), sides=int((counts>=11).sum()), total=2*len(group))
        output[season] = dict(players=splits, coverage=coverage)
    save(root/"live/cup_history.json.gz", output)
    print(tracked.groupby("competition_id").size().to_string())
    print("Covered appearances:",len(tracked), "player / club splits:",len(totals))


if __name__ == "__main__":
    build(Path("Transfermarkt dataset"), Path("data"))
