"""Compare the build-time lookup against direct inference for all four tasks."""
import os
from pathlib import Path
import unittest

import numpy as np
from fastapi.testclient import TestClient

from scoutiq.api import create_app

CACHE = os.getenv("SCOUTIQ_PRECOMPUTED")


@unittest.skipUnless(CACHE, "Run scoutiq.precompute and set SCOUTIQ_PRECOMPUTED for deployment checks")
class DeploymentTests(unittest.TestCase):
    def test_host_matches_models(self):
        with TestClient(create_app(cache=Path(CACHE))) as host, TestClient(create_app()) as direct:
            self.assertEqual(host.get("/health").json(), direct.get("/health").json())
            self.assertEqual(host.get("/v1/models").json(), direct.get("/v1/models").json())
            for path in ("/v1/explore/2025", "/v1/explore/2015", "/v1/players/418560/similar?season=2025"):
                a, b = host.get(path), direct.get(path)
                self.assertEqual(a.status_code, 200)
                self.assertEqual(a.json(), b.json())
            for kind, frame in host.app.state.service.frames.items():
                tasks = ("market", "career") if kind == "season" else ("fee", "success")
                for i in (0, 2047, 2048, len(frame)//2, len(frame)-1):
                    row = frame.iloc[i]
                    keys = dict(player_id=int(row.player_id))
                    if kind == "season":
                        keys.update(season=int(row.season))
                    else:
                        keys.update(as_of=row.as_of.date().isoformat(), from_club_id=int(row.from_club_id))
                    for task in tasks:
                        request = dict(task=task, explain=True, **keys)
                        with self.subTest(task=task, i=i):
                            actual = host.post("/v1/predict", json=request)
                            expected = direct.post("/v1/predict", json=request)
                            self.assertEqual(actual.status_code, 200)
                            a, b = actual.json(), expected.json()
                            ca = a["explanation"].pop("contributions")
                            cb = b["explanation"].pop("contributions")
                            self.assertEqual(a, b)
                            self.assertEqual(ca.keys(), cb.keys())
                            np.testing.assert_allclose(list(ca.values()), [cb[k] for k in ca], atol=1e-6)
