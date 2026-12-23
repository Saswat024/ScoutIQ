"""Shared, read-only inference for the four Phase 3B models."""
import hashlib
import json
from pathlib import Path
import warnings

import joblib
import numpy as np
import pandas as pd

from .tuning_data import derived, encode

TASKS = ("market", "fee", "career", "success")
MONEY = ("market", "fee")
UNITS = {"market": "EUR", "fee": "EUR", "career": "minutes", "success": "score_0_to_1"}
SCALES = {"market": "log_adjustment", "fee": "log_adjustment",
          "career": "minutes", "success": "score_0_to_100"}
DESCRIPTIONS = {
    "market": "First reported valuation within 90 days after the season snapshot.",
    "fee": "Estimated transfer fee conditional on a positive payment.",
    "career": "Next-season league minutes conditional on returning to a covered league.",
    "success": "First full season proxy score for covered paid arrivals. Not a probability.",
}


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def load_bundles(root):
    """Only load trusted project artifacts, checked against the locked release."""
    root = Path(root)
    lock = json.loads((root / "phase3c/frozen.json").read_text(encoding="utf8"))
    if digest(root / "phase2/manifest.json") != lock["manifest_sha256"]:
        raise ValueError("Model manifest has changed")
    models = {}
    for task in TASKS:
        entry = lock["models"][task]
        path = root / "phase3b" / entry["file"]
        if digest(path) != entry["sha256"]:
            raise ValueError(f"Model integrity failure for {task}")
        bundle = joblib.load(path)
        if (bundle["task"] != task or bundle["engine"] != entry["engine"] or
                bundle["params"]["mode"] != entry["mode"] or
                (task == "success" and bundle["threshold"] != entry["threshold"])):
            raise ValueError(f"Unexpected model settings for {task}")
        models[task] = bundle
    return models


def native_shap(bundle, x):
    """TreeSHAP on the fitted trees, before the output transform."""
    model = bundle["model"]
    if bundle["engine"] == "LightGBM":
        shap = model.booster_.predict(x, pred_contrib=True, num_threads=2)
    elif bundle["engine"] == "XGBoost":
        from xgboost import DMatrix
        shap = model.get_booster().predict(DMatrix(x, nthread=2), pred_contribs=True)
    elif bundle["engine"] == "CatBoost":
        from catboost import Pool
        shap = model.get_feature_importance(data=Pool(x), type="ShapValues", thread_count=2)
    else:
        raise ValueError("Unsupported estimator")
    if shap.shape != (len(x), x.shape[1] + 1) or not np.isfinite(shap).all():
        raise ValueError("Invalid TreeSHAP output")
    # Collapse dummy columns back to the original category using signed sums.
    numeric, encoder = bundle["encoding"]
    shap = np.asarray(shap, dtype=float)
    grouped = pd.DataFrame(shap[:, :len(numeric)], columns=numeric)
    offset = len(numeric)
    for key, entries in zip(bundle["spec"]["categorical"], encoder.categories_, strict=True):
        grouped[key] = shap[:, offset:offset + len(entries)].sum(axis=1)
        offset += len(entries)
    if offset != x.shape[1]:
        raise ValueError("Unexpected one-hot layout")
    return shap[:, -1], grouped


def infer(bundle, frame, explain=False):
    """Match the Phase 3B prediction transform exactly, including missing anchors."""
    task = bundle["task"]
    frame = frame.reset_index(drop=True)
    x, _ = encode(derived(frame, bundle["spec"]), bundle["spec"], bundle["encoding"])
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="X does not have valid feature names, but LGBM.*")
        raw = bundle["model"].predict(x)
    out = pd.DataFrame({"raw": raw})
    if task in MONEY:
        anchor = frame.value_eur.fillna(int(bundle["median"])).to_numpy(dtype=float)
        out["anchor_eur"] = anchor
        out["anchor_imputed"] = frame.value_eur.isna()
        out["prediction"] = np.maximum(0, np.expm1(raw + np.log1p(anchor)))
    elif task == "success":
        out["prediction"] = np.clip(raw / 100., 0., 1.)
        out["above_cutoff"] = out.prediction.ge(bundle["threshold"])
    else:
        out["prediction"] = np.maximum(raw, 0.)
    if not np.isfinite(out.prediction).all():
        raise ValueError("Non-finite prediction")
    if not explain:
        return out, None
    base, effects = native_shap(bundle, x)
    out["base"] = base
    residual = out.raw - (base + effects.sum(axis=1))
    if residual.abs().max() > 1e-5:
        raise ValueError(f"{task} SHAP does not reconstruct the raw prediction")
    return out, effects
