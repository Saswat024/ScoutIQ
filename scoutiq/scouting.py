"""Read-only player views and position-aware recruitment tools."""
from functools import lru_cache
import json
from typing import Literal

from fastapi import HTTPException, Query, Response
import numpy as np
import pandas as pd
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sklearn.decomposition import PCA
from sklearn.neighbors import NearestNeighbors
from sklearn.preprocessing import StandardScaler

from .seasons import FIRST, LAST, LEAGUES

ROLES = ["GK", "DF", "MF", "FW"]
STATS = ["appearances", "minutes", "minutes_per_game", "goals_p90", "assists_p90",
         "contributions_p90"]
DISPLAY = ["player_id", "name", "season", "age", "club_id", "club_name", "league", "position",
           "as_of", "goals", "assists", "value_eur", "value_date", "forecast", "index_score",
           "country_of_citizenship", "height_in_cm", "foot", "image_url", *STATS]


def records(frame):
    # pandas extension types and missing numeric values must become valid JSON.
    return json.loads(frame.to_json(orient="records", double_precision=6))


class Squad(BaseModel):
    model_config = ConfigDict(extra="forbid")
    season: int = Field(ge=FIRST, le=LAST)
    formation: Literal["4-3-3", "4-4-2", "3-5-2", "3-4-3", "4-5-1"] = "4-3-3"
    budget_eur: int = Field(gt=0, le=10_000_000_000)
    max_age: int | None = Field(None, ge=15, le=65)
    min_minutes: int = Field(450, ge=0, le=5000)
    min_score: int = Field(0, ge=0, le=100)
    league: str | None = None
    club_id: int | None = Field(None, gt=0)
    max_signings: int = Field(11, ge=0, le=11)

    @model_validator(mode="after")
    def check_club(self):
        if self.league is not None and self.league not in LEAGUES.values():
            raise ValueError("Unsupported league")
        if self.max_signings < 11 and self.club_id is None:
            raise ValueError("Choose a club before limiting new signings")
        return self


class Directory:
    def __init__(self, root, service):
        self.root = root
        self.service = service
        self.seasons = service.frames["season"].reset_index(drop=True)
        clubs = pd.read_parquet(root / "processed/player_club_seasons.parquet",
                                columns=["player_id", "season", "club_id", "competition_id", "club_name"])
        view = self.seasons.merge(clubs, how="left", validate="1:1")
        for filename in ["profiles", "display_photos"]:
            view = view.merge(pd.read_parquet(root / f"phase2/{filename}.parquet"),
                              how="left", on="player_id", validate="m:1")
        view["league"] = view.competition_id.map(LEAGUES)
        for field in ["as_of", "value_date"]:
            view[field] = view[field].dt.strftime("%Y-%m-%d")
        # A descriptive index. These data contain no saves, pressing or tackling.
        ranks = view.groupby(["season", "position"])[STATS].rank(pct=True)
        usage = .7 * ranks.minutes + .3 * ranks.minutes_per_game
        attack = .5 * ranks.goals_p90 + .5 * ranks.assists_p90
        weight = view.position.map({"FW": .5, "MF": .4, "DF": .1, "GK": 0}).fillna(0)
        view["index_score"] = (100 * (usage * (1-weight) + attack * weight)).round(1)
        self.view = view.join(ranks.mul(100).round().add_prefix("pct_"))
        events = pd.read_parquet(root / "processed/transfers.parquet", columns=[
            "player_id","transfer_date","from_club_id","from_club_name","to_club_name"])
        keys = ["player_id","as_of","from_club_id"]
        events = events.rename(columns={"transfer_date":"as_of"})
        self.moves = (service.frames["transfer"].reset_index(drop=True)[keys]
                      .merge(events.drop_duplicates(keys, keep=False), on=keys, how="left", validate="1:1")
                      .sort_values("as_of", ascending=False))
        self.moves["as_of"] = self.moves.as_of.dt.strftime("%Y-%m-%d")
        # Keep caches per app instance. No data from other model releases is reused.
        self.season = lru_cache(maxsize=2)(self._season)

    def _season(self, year):
        if not FIRST <= year <= LAST:
            raise HTTPException(404, "Season outside the available range")
        rows = self.view[self.view.season == year].copy()
        raw = self.seasons[self.seasons.season == year]
        forecasts, _ = self.service.predict_rows("market", raw, raw.index)
        rows["forecast"] = forecasts.prediction.round().to_numpy()
        return rows.sort_values(["value_eur", "name"], ascending=[False, True])

    def profile(self, player_id):
        rows = self.view[self.view.player_id == player_id].sort_values("season")
        events = self.moves[self.moves.player_id == player_id]
        if rows.empty and events.empty:
            raise HTTPException(404, "Unknown player")
        return {"history": records(rows[[x for x in DISPLAY if x != "forecast"] +
                                        ["pct_" + x for x in STATS]]),
                "transfers": records(events)}

    def similar(self, player_id, year, min_minutes, max_eur, limit):
        season = self.season(year)
        reference = season[season.player_id == player_id]
        if reference.empty:
            raise HTTPException(404, "Player has no record in this season")
        role = reference.position.iloc[0]
        if role not in ROLES:
            raise HTTPException(422, "No known position for this player")
        group = season[(season.position == role) &
                       ((season.minutes >= min_minutes) | (season.player_id == player_id))].copy()
        columns = ["minutes", "appearances", "minutes_per_game", "minutes_mean_3",
                   "seasons_played", "age"]
        if role != "GK":
            columns.extend(["goals_p90", "assists_p90", "contributions_mean_3"])
        candidates = group.player_id != player_id
        if max_eur is not None:
            candidates &= group.value_eur.le(max_eur).fillna(False)
        if not candidates.any():
            return []
        # Price is a filter only. Fit on season peers before the budget filter.
        data = group[columns].astype(float)
        data = data.fillna(data.median()).fillna(0)
        data = data.clip(data.quantile(.01), data.quantile(.99), axis=1)
        features = StandardScaler().fit_transform(data)
        if len(group) > 2 and np.any(features):
            features = PCA(n_components=.99, svd_solver="full").fit_transform(features)
        mask = candidates.to_numpy(dtype=bool)
        finder = NearestNeighbors(metric="cosine", algorithm="brute", n_neighbors=min(limit, sum(mask)))
        finder.fit(features[mask])
        distances, indices = finder.kneighbors(features[(group.player_id == player_id).to_numpy(dtype=bool)])
        result = group.loc[candidates, DISPLAY].iloc[indices[0]].copy()
        result["similarity"] = (1 - distances[0]).clip(-1, 1)
        return records(result)

    def squad(self, req):
        from ortools.sat.python import cp_model

        pool = self.season(req.season)
        pool = pool[pool.position.isin(ROLES) & pool.minutes.ge(req.min_minutes) &
                    pool.index_score.ge(req.min_score) & pool.value_eur.gt(0)]
        if req.max_age is not None:
            pool = pool[pool.age <= req.max_age]
        if req.league:
            pool = pool[pool.league == req.league]
        pool = pool.reset_index(drop=True)
        model = cp_model.CpModel()
        chosen = [model.new_bool_var(str(i)) for i in pool.index]
        for role, count in zip(ROLES, [1, *map(int, req.formation.split("-"))], strict=True):
            model.add(sum(chosen[i] for i in pool.index[pool.position == role]) == count)
        if req.club_id is not None:
            model.add(sum(chosen[i] for i in pool.index[pool.club_id != req.club_id]) <= req.max_signings)
        model.add(sum(int(v) * c for v, c in zip(pool.value_eur, chosen)) <= req.budget_eur)
        model.maximize(sum(round(s*10) * c for s, c in zip(pool.index_score, chosen)))
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = 4
        solver.parameters.num_search_workers = 2
        status = solver.solve(model)
        if status == cp_model.INFEASIBLE:
            raise HTTPException(422, "No XI fits these limits. Increase the budget or relax a filter.")
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            raise HTTPException(503, "The solver timed out. Narrow the pool and try again.")
        team = pool.loc[[i for i, c in enumerate(chosen) if solver.value(c)]]
        return {"players": records(team[DISPLAY]), "total_eur": int(team.value_eur.sum()),
                "optimal": status == cp_model.OPTIMAL}


def register(api, root):
    def directory():
        return api.state.service.directory

    @api.get("/v1/explore/{season}")
    def explore(season: int):
        return records(directory().season(season)[DISPLAY])

    @lru_cache(maxsize=1)
    def archive_rows():
        # The historical seasons are frozen. This view needs no valuation inference.
        columns = ["season", "player_id", "name", "image_url", "club_name", "club_id", "league",
                   "position", "appearances", "minutes", "goals", "assists", "value_eur", "value_date"]
        return directory().view[columns].rename(columns={
            "player_id": "tm", "image_url": "image", "club_name": "team", "appearances": "apps",
        }).to_json(orient="records").encode()

    @api.get("/v1/stats/history")
    def stats_history():
        return Response(archive_rows(), media_type="application/json")

    @api.get("/v1/players/{player_id}/profile")
    def profile(player_id: int):
        return directory().profile(player_id)

    @api.get("/v1/players/{player_id}/similar")
    def similar(player_id: int, season: int, min_minutes: int = Query(450, ge=0, le=5000),
                max_eur: int | None = Query(None, gt=0), limit: int = Query(10, ge=1, le=50)):
        return directory().similar(player_id, season, min_minutes, max_eur, limit)

    @api.post("/v1/squad")
    def squad(request: Squad):
        return directory().squad(request)

    @api.get("/v1/analytics")
    def analytics():
        return json.loads((root / "phase3c/metrics.json").read_text(encoding="utf8"))
