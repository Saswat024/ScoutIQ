"""Local ScoutIQ service. This module never loads labels or evaluation predictions."""
from contextlib import asynccontextmanager
from datetime import date
import json
import os
from pathlib import Path
from threading import Event, Lock, Thread
from typing import Literal

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .inference import DESCRIPTIONS, SCALES, TASKS, UNITS, digest, infer, load_bundles
from .scouting import Directory, register, STATS
from .precompute import ForecastStore
from . import competitions, live

Task = Literal["market", "fee", "career", "success"]
SEASON_TASKS = ("market", "career")
VIEW_COLUMNS = {
    "season": ["player_id", "season", "as_of", "name", "age", "position", "club_id",
               "competition_id", "value_date", "value_eur", "goals", "assists",
               "minutes_mean_3", "seasons_played", "contributions_mean_3", *STATS],
    "transfer": ["player_id", "as_of", "from_club_id", "name", "prior_position"],
}


class Forecast(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra={"examples":[
        {"task":"market", "player_id":342229, "season":2025, "explain":True},
        {"task":"fee", "player_id":598577, "as_of":"2025-07-01", "from_club_id":15},
    ]})
    task: Task
    player_id: int = Field(gt=0, strict=True)
    season: int | None = Field(None, ge=2015, le=2025, strict=True, description="Input season start year")
    as_of: date | None = Field(None, description="Exact transfer date in YYYY-MM-DD")
    from_club_id: int | None = Field(None, gt=0, strict=True)
    explain: bool = False

    @model_validator(mode="after")
    def validate_keys(self):
        if self.task in SEASON_TASKS:
            if self.season is None or self.as_of is not None or self.from_club_id is not None:
                raise ValueError("Market and career require season and player_id only")
        elif self.season is not None or self.as_of is None or self.from_club_id is None:
            raise ValueError("Fee and success require player_id, as_of and from_club_id")
        return self


class Explanation(BaseModel):
    scale: str
    base: float
    raw_output: float
    contributions: dict[str, float]
    transform: str


class Result(BaseModel):
    task: Task
    model: str
    player_id: int
    name: str | None
    as_of: date
    prediction: float
    unit: str
    scope: str
    anchor_eur: float | None = None
    anchor_imputed: bool | None = None
    experimental: bool = False
    coverage_warning: str | None = None
    threshold: float | None = None
    above_cutoff: bool | None = None
    explanation: Explanation | None = None


class Service:
    def __init__(self, root, cache=None):
        self.cache = ForecastStore(root, Path(cache)) if cache else None
        self.models = self.cache.models if self.cache else load_bundles(root)
        inputs = json.loads((root / "phase3c/frozen.json").read_text(encoding="utf8"))["inputs"]
        self.frames = {}
        self.lock = Lock()
        for kind, keys in [("season", ["player_id","season"]),
                           ("transfer", ["player_id","as_of","from_club_id"])]:
            path = root / "phase2" / f"{kind}_features.parquet"
            if digest(path) != inputs[path.name]:
                raise ValueError("The snapshot file differs from the verified release.")
            columns = VIEW_COLUMNS[kind] if self.cache else None
            self.frames[kind] = pd.read_parquet(path, columns=columns).set_index(
                keys, verify_integrity=True, drop=False).sort_index()
        names = pd.concat([f[["player_id","name"]].reset_index(drop=True)
                           for f in self.frames.values()], ignore_index=True)
        self.people = names.dropna().drop_duplicates("player_id").sort_values("name")
        for task, bundle in self.models.items():
            kind = "season" if task in SEASON_TASKS else "transfer"
            if self.cache:
                if len(self.cache.arrays[task]) != len(self.frames[kind]):
                    raise ValueError("Incomplete forecast table")
            elif not set(bundle["spec"]["features"]).issubset(self.frames[kind].columns):
                raise ValueError("Incomplete feature table")

    def predict_rows(self, task, rows, positions, explain=False):
        if self.cache:
            return self.cache.read(task, positions, explain)
        with self.lock:
            return infer(self.models[task], rows, explain=explain)

    def forecast(self, req):
        if req.task in SEASON_TASKS:
            kind, key = "season", (req.player_id, req.season)
        else:
            kind, key = "transfer", (req.player_id, pd.Timestamp(req.as_of), req.from_club_id)
        try:
            position = self.frames[kind].index.get_loc(key)
            row = self.frames[kind].iloc[[position]].reset_index(drop=True)
        except KeyError:
            raise HTTPException(404, "No matching historical snapshot") from None
        task = req.task
        bundle = self.models[task]
        result, effects = self.predict_rows(task, row, [position], req.explain)
        info = row.iloc[0]
        rec = result.iloc[0]
        payload = dict(task=task, model=bundle["engine"], player_id=req.player_id,
                       name=info["name"] if pd.notna(info["name"]) else None, as_of=info.as_of.date(),
                       prediction=float(rec.prediction), unit=UNITS[task], scope=DESCRIPTIONS[task])
        if task in ("fee","market"):
            payload.update(anchor_eur=float(rec.anchor_eur), anchor_imputed=bool(rec.anchor_imputed))
            transform = "max(0, expm1(log1p(anchor_eur) + raw_output))"
        elif task == "success":
            payload.update(experimental=True, threshold=bundle["threshold"], above_cutoff=bool(rec.above_cutoff))
            if pd.isna(info["prior_position"]):
                payload["coverage_warning"] = (
                    "Prior position unavailable. The model missed every positive case in this "
                    "subgroup during evaluation. Do not use the cutoff to screen this player.")
            transform = "clip(raw_output / 100, 0, 1)"
        else:
            transform = "max(0, raw_output)"
        if effects is not None:
            values = effects.iloc[0].sort_values(key=lambda s:s.abs(), ascending=False)
            payload["explanation"] = Explanation(scale=SCALES[task], base=float(rec.base),
                raw_output=float(rec.raw), contributions=values.to_dict(), transform=transform)
        return Result(**payload)


def create_app(root=None, *, cache=None, refresh=False):
    data_root = Path(root) if root is not None else Path(__file__).resolve().parents[1] / "data"

    @asynccontextmanager
    async def lifespan(app):
        app.state.service = Service(data_root, cache)
        app.state.service.directory = Directory(data_root, app.state.service)
        stop = Event()
        if refresh:
            worker = Thread(target=live.run_schedule, args=(stop, data_root), daemon=True)
            worker.start()
        try:
            yield
        finally:
            stop.set()
            if refresh:
                worker.join(timeout=2)
            del app.state.service

    api = FastAPI(title="ScoutIQ", version="0.6.0", lifespan=lifespan,
                  description="Search a player, choose a historical snapshot and request a prediction.")

    @api.get("/health")
    def health():
        return {"ready": True, "models": {k:v["engine"] for k,v in api.state.service.models.items()}}

    @api.get("/v1/models")
    def models():
        return [{"task":task, "unit":UNITS[task], "scope":DESCRIPTIONS[task],
                 "keys":api.state.service.models[task]["spec"]["keys"]} for task in TASKS]

    @api.get("/v1/players")
    def search(q: str = Query(min_length=2, max_length=80), limit: int = Query(10,ge=1,le=50)):
        players = api.state.service.people
        return players[players.name.str.contains(q, regex=False, case=False)].head(limit).to_dict("records")

    @api.get("/v1/players/{player_id}/snapshots")
    def snapshots(player_id: int):
        frames = api.state.service.frames
        result = {}
        for kind, frame in frames.items():
            cols = ["season","as_of"] if kind=="season" else ["as_of","from_club_id"]
            rows = frame.loc[frame.player_id.eq(player_id),cols].reset_index(drop=True)
            rows["as_of"] = rows.as_of.dt.strftime("%Y-%m-%d")
            result[kind] = rows.to_dict("records")
        if not any(result.values()):
            raise HTTPException(404,"Unknown player")
        return result

    @api.post("/v1/predict", response_model=Result, response_model_exclude_none=True)
    def predict(request: Forecast):
        """Use the input season for market or career, or the exact move key for fee or success."""
        return api.state.service.forecast(request)

    register(api, data_root)
    live.register(api, data_root)
    competitions.register(api, data_root)
    api.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=4)
    project = Path(__file__).resolve().parents[1]
    report = project / "ScoutIQ-2025-26.html"
    if report.is_file():
        @api.get("/report", include_in_schema=False)
        def evaluation():
            return FileResponse(report)

    web = project / "frontend/dist"
    if (web / "index.html").is_file():
        api.mount("/", StaticFiles(directory=web, html=True), name="frontend")
    return api


app = create_app(cache=os.getenv("SCOUTIQ_PRECOMPUTED"), refresh=os.getenv("SCOUTIQ_REFRESH") == "1")
