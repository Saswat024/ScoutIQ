"""Clean match records and build historical season tables."""

from pathlib import Path

import pandas as pd

LEAGUES = {
    "GB1": "Premier League", "ES1": "La Liga", "L1": "Bundesliga",
    "IT1": "Serie A", "FR1": "Ligue 1",
}
FIRST, LAST = 2015, 2025
STATS = ["goals", "assists", "minutes"]
POSITIONS = {
    role.lower(): group
    for group, roles in {
        "GK": ["Goalkeeper"],
        "DF": ["Centre-Back", "Left-Back", "Right-Back", "Sweeper", "Defender"],
        "MF": ["Midfield", "Central Midfield", "Defensive Midfield", "Attacking Midfield",
               "Left Midfield", "Right Midfield"],
        "FW": ["Centre-Forward", "Right Winger", "Left Winger", "Second Striker", "Attack"],
    }.items()
    for role in roles
}


def read(root: Path, table: str, columns: str) -> pd.DataFrame:
    return pd.read_csv(root / f"{table}.csv", usecols=columns.split())


def unique(frame, keys, table, audit):
    clean = frame.drop_duplicates()
    audit[f"{table}_duplicates_removed"] = len(frame) - len(clean)
    if clean[keys].isna().any().any() or clean.duplicated(keys).any():
        raise ValueError(f"Missing or conflicting {table} key: {keys}")
    return clean


def load_matches(root, audit):
    games = read(root, "games", "game_id competition_id season date home_club_id away_club_id")
    games = games[games.competition_id.isin(LEAGUES) & games.season.between(FIRST, LAST)]
    games = unique(games, ["game_id"], "games", audit).copy()
    games["date"] = pd.to_datetime(games.date)
    if games.groupby(["season", "competition_id"]).ngroups != len(LEAGUES) * (LAST - FIRST + 1):
        raise ValueError("Missing a league-season in games.csv")

    apps = read(root, "appearances", "game_id player_id player_club_id goals assists minutes_played")
    apps = apps[apps.game_id.isin(games.game_id)].rename(
        columns={"player_club_id": "club_id", "minutes_played": "minutes"})
    key = ["game_id", "player_id"]
    apps = unique(apps, key, "appearances", audit).merge(games, on="game_id", validate="m:1")
    if not ((apps.club_id == apps.home_club_id) | (apps.club_id == apps.away_club_id)).all():
        raise ValueError("An appearance refers to a club outside the fixture")
    if apps[STATS].isna().any().any() or (apps[STATS] < 0).any().any():
        raise ValueError("Invalid or missing match statistics")
    apps = apps.drop(columns=["home_club_id", "away_club_id"])

    # Only keep actual appearances. Unused substitutes must not add matches.
    lineups = read(root, "game_lineups", "game_id player_id club_id position")
    lineups = lineups[lineups.game_id.isin(games.game_id)]
    lineups = unique(lineups, key, "lineups", audit).rename(columns={"club_id": "lineup_club"})
    apps = apps.merge(lineups, on=key, how="left", validate="1:1")
    conflict = apps.lineup_club.notna() & apps.club_id.ne(apps.lineup_club)
    audit["lineup_club_conflicts"] = int(conflict.sum())
    apps["position"] = apps.position.str.strip().str.lower().map(POSITIONS).mask(conflict)
    audit["appearances_without_reliable_position"] = int(apps.position.isna().sum())
    return games, apps.drop(columns="lineup_club")


def coverage(games, apps):
    """Identify source gaps without manufacturing appearances or zero scores."""
    counts = apps.groupby(["game_id", "club_id"]).size()
    rows = games.copy()
    for side in ("home", "away"):
        idx = pd.MultiIndex.from_frame(games[["game_id", f"{side}_club_id"]])
        rows[side] = counts.reindex(idx, fill_value=0).to_numpy()
    rows["missing"] = rows.home.add(rows.away).eq(0)
    rows["sparse"] = rows[["home", "away"]].min(axis=1).lt(11) & ~rows.missing
    summary = rows.groupby(["season", "competition_id"]).agg(
        games=("game_id", "size"), without_appearances=("missing", "sum"),
        under_11_on_one_side=("sparse", "sum")).reset_index()
    summary["league"] = summary.competition_id.map(LEAGUES)
    return summary, rows[rows.missing | rows["sparse"]]


def load_history(root, audit):
    players = read(root, "players", "player_id name date_of_birth")
    players = unique(players, ["player_id"], "players", audit).copy()
    players["date_of_birth"] = pd.to_datetime(players.date_of_birth, format="mixed")
    values = read(root, "player_valuations", "player_id date market_value_in_eur")
    values = values.rename(columns={"date": "value_date", "market_value_in_eur": "value_eur"})
    values["value_date"] = pd.to_datetime(values.value_date)
    values = unique(values, ["player_id", "value_date"], "valuations", audit)
    values = values.dropna(subset=["value_eur"]).sort_values("value_date")
    return players, values


def snapshot(frame, players, values, *, strict=False):
    frame = frame.merge(players, how="left", on="player_id", validate="m:1")
    dob = frame.pop("date_of_birth")
    day = frame.as_of
    birthday_pending = (day.dt.month < dob.dt.month) | (
        (day.dt.month == dob.dt.month) & (day.dt.day < dob.dt.day))
    frame["age"] = (day.dt.year - dob.dt.year - birthday_pending).astype("Int16")
    result = pd.merge_asof(
        frame.sort_values("as_of"), values, by="player_id",
        left_on="as_of", right_on="value_date", direction="backward",
        allow_exact_matches=not strict)
    result["value_eur"] = result.value_eur.astype("Int64")
    return result


def aggregate(apps, keys):
    groups = apps.groupby(keys)
    result = groups[STATS].sum()
    result["appearances"] = groups.size()
    result["club_count"] = groups.club_id.nunique()
    result["league_count"] = groups.competition_id.nunique()
    # Resolve ties by number of appearances, then position code.
    roles = apps.groupby(keys + ["position"]).minutes.agg(["sum", "size"]).reset_index()
    best = roles.sort_values(["sum", "size", "position"], ascending=[False, False, True])
    result["position"] = best.drop_duplicates(keys).set_index(keys).position
    result["position"] = result.position.fillna("Unknown")
    return result.reset_index()


def season_tables(games, apps, players, values, clubs):
    # A common date per season also handles the delayed 2019/20 finish.
    ends = games.groupby("season").date.max()
    totals = aggregate(apps, ["player_id", "season"])
    totals["as_of"] = totals.season.map(ends)
    totals = snapshot(totals, players, values)
    splits = aggregate(apps, ["player_id", "season", "competition_id", "club_id"])
    splits = splits.drop(columns=["club_count", "league_count"])
    splits["league"] = splits.competition_id.map(LEAGUES)
    splits["club_name"] = splits.club_id.map(clubs.set_index("club_id").name)
    return totals.sort_values(["season", "player_id"]), splits
