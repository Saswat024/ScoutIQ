"""Build exact, memory-mapped forecasts for the fixed historical snapshots."""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from .inference import TASKS, digest, infer


def build(root, target):
    from .api import Service, SEASON_TASKS
    service = Service(root)
    target.mkdir(parents=True, exist_ok=True)
    manifest = {"release": digest(root / "phase3c/frozen.json"), "models": {}}
    for task, bundle in service.models.items():
        frame = service.frames["season" if task in SEASON_TASKS else "transfer"]
        print(f"Computing {task} for {len(frame)} snapshots", flush=True)
        path = target / f"{task}.npy"
        for start in range(0, len(frame), 2048):
            out, effects = infer(bundle, frame.iloc[start:start+2048], explain=True)
            if start == 0:
                columns = list(out.columns)
                matrix = np.lib.format.open_memmap(path, mode="w+", dtype="float64",
                    shape=(len(frame), len(columns) + len(effects.columns)))
            matrix[start:start+len(out)] = np.column_stack(
                (out.to_numpy(dtype=float), effects.to_numpy(dtype=float)))
        del matrix
        manifest["models"][task] = dict(engine=bundle["engine"], threshold=bundle.get("threshold"),
            spec={"keys": bundle["spec"]["keys"]}, columns=columns, effects=list(effects.columns),
            sha256=digest(path))
    (target / "index.json").write_text(json.dumps(manifest), encoding="utf8")


class ForecastStore:
    def __init__(self, root, target):
        info = json.loads((target / "index.json").read_text(encoding="utf8"))
        self.models = info["models"]
        if info["release"] != digest(root / "phase3c/frozen.json") or set(self.models) != set(TASKS):
            raise ValueError("Forecasts are from a different release")
        self.arrays = {}
        for task, meta in self.models.items():
            path = target / f"{task}.npy"
            if digest(path) != meta["sha256"]:
                raise ValueError(f"Forecast integrity failure for {task}")
            self.arrays[task] = np.load(path, mmap_mode="r", allow_pickle=False)

    def read(self, task, positions, explain=False):
        meta = self.models[task]
        count = len(meta["columns"])
        matrix = self.arrays[task]
        output = pd.DataFrame(matrix[positions, :count], columns=meta["columns"])
        effects = pd.DataFrame(matrix[positions, count:], columns=meta["effects"]) if explain else None
        return output, effects


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    build(Path(__file__).resolve().parents[1] / "data", parser.parse_args().target)
