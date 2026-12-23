"""Time-aware Phase 3B inputs. No final-test reader or unpickling of imported models."""
import io
import json
from pathlib import Path
import zipfile

import numpy as np
import pandas as pd
from sklearn.metrics import (average_precision_score, f1_score, mean_absolute_error,
                             mean_squared_error, r2_score, roc_auc_score, precision_score, recall_score)
from sklearn.preprocessing import OneHotEncoder

TASKS = ("market", "fee", "career", "success")
FOLDS = (2020, 2021, 2022)
SEED = 42
SPLITS = ["train", "validation"]


def metrics(task, y, pred, cutoff=0.5):
    if not np.isfinite(pred).all():
        raise ValueError("Non-finite predictions")
    if task == "success":
        hard = np.asarray(pred) >= cutoff
        return dict(AP=average_precision_score(y, pred), ROC_AUC=roc_auc_score(y, pred),
                    macro_F1=f1_score(y, hard, average="macro"), F1=f1_score(y, hard, zero_division=0),
                    precision=precision_score(y, hard, zero_division=0), recall=recall_score(y, hard),
                    threshold=cutoff)
    return dict(MAE=mean_absolute_error(y, pred), RMSE=np.sqrt(mean_squared_error(y, pred)),
                R2=r2_score(y, pred), RMSLE=np.sqrt(mean_squared_error(np.log1p(y), np.log1p(pred))))


def data(task, folder=Path("data/phase2")):
    folder = Path(folder)
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
    spec = manifest["tasks"][task]
    m = manifest["matrices"][spec["matrix"]]
    keys, target = m["keys"], spec["targets"][0]
    extra = {"market": ["target_date"], "fee": ["target_season"],
             "career": ["target_season"], "success": ["target_season", "target_end", "score"]}[task]
    labels = pd.read_parquet(folder / f"{task}_labels.parquet",
                             columns=keys + [target, "split"] + extra,
                             filters=[("eligible", "=", True), ("split", "in", SPLITS)])
    # Read the two input matrices only up to the validation boundary.
    filters = [("as_of", "<", pd.Timestamp("2025-07-01"))]
    cols = list(dict.fromkeys(keys + ["as_of"] + m["features"]))
    features = pd.read_parquet(folder / (spec["matrix"] + "_features.parquet"),
                               columns=cols, filters=filters)
    frame = labels.merge(features, on=keys, how="inner", validate="1:1").sort_values(
        ["as_of", "player_id"]).reset_index(drop=True)
    counts = frame.groupby("split").size().to_dict()
    if counts != {s: spec["eligible"][s] for s in SPLITS} or frame[target].isna().any():
        raise ValueError("Unexpected rows for " + task)
    if task == "market":
        frame["target_season"] = frame.season
        frame["known"] = frame.target_date
    elif task == "fee":
        frame["known"] = frame.as_of
    elif task == "career":
        frame["known"] = frame.target_season.map(features.groupby("season").as_of.max())
    else:
        frame["known"] = frame.target_end
    train = frame.split.eq("train")
    if (frame.known.isna().any() or frame.known.lt(frame.as_of).any()
            or frame.loc[train, "known"].max() > frame.loc[~train, "as_of"].min()):
        raise ValueError("Outer split date overlap")
    return frame, m, target, features


def fold_indices(frame, season):
    train = frame.split.eq("train")
    assessment = train & frame.target_season.eq(season)
    cutoff = frame.loc[assessment, "as_of"].min()
    # A prior outcome year may still be unknown on an incoming player's move date.
    earlier = train & frame.target_season.lt(season) & frame.known.le(cutoff)
    if not (earlier.any() and assessment.any()):
        raise ValueError("Empty chronological fold")
    return np.flatnonzero(earlier), np.flatnonzero(assessment)


def derived(frame, spec):
    x = frame[spec["features"]].copy()
    if "recent_minutes" in x:
        x["recent_minutes_per_match"] = x.recent_minutes / x.recent_appearances.replace(0, np.nan)
        x["recent_minus_prior"] = x.recent_minutes - x.prior_minutes
        x["prior_share"] = x.prior_minutes / (90 * x.prior_appearances.replace(0, np.nan))
        x["minutes_per_season"] = x.prior_career_minutes / x.prior_seasons_played
        x["recent_form"] = ((x.recent_goals + x.recent_assists) * 90 /
                            x.recent_minutes.clip(lower=450))
        x["value_per_minute"] = x.value_eur / x.recent_minutes.clip(lower=450)
        x["age_squared"] = x.age.astype(float).pow(2)
        x["form_change"] = x.recent_form - x.prior_contributions_mean_3
    else:
        x["minutes_per_season"] = x.career_minutes / x.seasons_played
        x["contributions"] = x.goals + x.assists
        x["relative_minutes"] = x.minutes - x.minutes_mean_3
        x["minutes_share"] = x.minutes / (90 * x.appearances.replace(0, np.nan))
    return x


def encode(x, spec, fitted=None):
    cats = spec["categorical"]
    categorical = x[cats].astype("string").fillna("missing").astype(object)
    if fitted is None:
        numeric = [c for c in x.columns if c not in cats]
        encoder = OneHotEncoder(handle_unknown="ignore", sparse_output=False, dtype=np.float32)
        encoder.fit(categorical)
        fitted = (numeric, encoder)
    numeric, encoder = fitted
    a = x[numeric].to_numpy(dtype=np.float32, na_value=np.nan)
    a[~np.isfinite(a)] = np.nan
    # All three tree libraries handle numerical missingness natively.
    return np.column_stack([a, encoder.transform(categorical)]), fitted


def baseline(path, folder, task, frame, spec, target):
    """Audit saved validation predictions using exact keys, labels and metrics."""
    with zipfile.ZipFile(path) as z:
        if z.testzip() is not None:
            raise ValueError("Archive checksum failure")
        if json.loads(z.read("manifest.json")) != json.loads((folder / "manifest.json").read_text()):
            raise ValueError("Phase 2 manifest mismatch")
        csv = pd.read_csv(io.BytesIO(z.read(task + "_validation.csv")))
        ref = pd.read_csv(io.BytesIO(z.read("validation_metrics.csv"))).set_index("task").loc[task]
    csv["as_of"] = pd.to_datetime(csv.as_of)
    keys = list(dict.fromkeys(spec["keys"] + ["as_of"]))
    actual = frame.loc[frame.split.eq("validation"), keys + [target]]
    joined = actual.merge(csv, on=keys, validate="1:1", how="left")
    if len(csv) != len(actual) or not np.allclose(joined.actual, joined[target].astype(float)):
        raise ValueError("Validation mismatch for " + task)
    threshold = float(ref.threshold) if task == "success" else 0.5
    stats = metrics(task, joined.actual, joined.prediction, threshold)
    for k, v in stats.items():
        if not np.isclose(ref[k], v, rtol=1e-5, atol=1e-6):
            raise ValueError(f"Saved {task} metric disagrees with predictions: {k}")
    return {"task": task, "model": "Colab " + ref.model, **stats}, joined.prediction.to_numpy()
