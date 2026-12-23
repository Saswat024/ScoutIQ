import unittest

from fastapi.testclient import TestClient

from scoutiq.api import create_app


class ScoutingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(create_app())
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)

    def test_directory_and_predictions(self):
        people = self.client.get("/v1/explore/2025").json()
        self.assertEqual(2684, len(people))
        self.assertEqual(len(people), len({p["player_id"] for p in people}))
        for row in people[::500]:
            result = self.client.post("/v1/predict", json={
                "player_id": row["player_id"], "season": 2025, "task": "market"}).json()
            self.assertAlmostEqual(row["forecast"], result["prediction"], delta=0.51)
            self.assertLessEqual(row["index_score"], 100)
            self.assertNotIn("actual", row)
        self.assertEqual(404, self.client.get("/v1/explore/2026").status_code)

    def test_history_and_transfer_keys(self):
        profile = self.client.get("/v1/players/598577/profile").json()
        self.assertEqual("Liverpool FC", profile["history"][-1]["club_name"])
        self.assertTrue(0 <= profile["history"][-1]["pct_minutes"] <= 100)
        move = profile["transfers"][0]
        self.assertEqual("2025-07-01", move["as_of"])
        self.assertNotIn("fee_eur", move)
        req = {key:move[key] for key in ["player_id", "as_of", "from_club_id"]}
        self.assertEqual(200, self.client.post("/v1/predict", json={**req,"task":"fee"}).status_code)
        self.assertEqual(404, self.client.get("/v1/players/999999999/profile").status_code)
        self.assertLess(self.client.get("/v1/analytics").json()["success"]["ROC_AUC"], .60)

    def test_neighbors(self):
        url = "/v1/players/418560/similar?season=2025&min_minutes=1000&max_eur=30000000"
        rows = self.client.get(url).json()
        self.assertEqual(len(rows), 10)
        self.assertTrue(all(r["position"] == "FW" and r["player_id"] != 418560 and
                            r["minutes"] >= 1000 and r["value_eur"] <= 30000000 for r in rows))
        values = [r["similarity"] for r in rows]
        self.assertEqual(sorted(values, reverse=True), values)
        self.assertEqual([],self.client.get(url.replace("30000000","1")).json())

    def test_lineup(self):
        req = dict(season=2025, budget_eur=200_000_000, formation="3-5-2",
                   league="Premier League", max_age=29, min_minutes=900, min_score=40)
        res = self.client.post("/v1/squad", json=req).json()
        rows = res["players"]
        self.assertEqual(len(set(r["player_id"] for r in rows)), 11)
        self.assertLessEqual(res["total_eur"], req["budget_eur"])
        self.assertEqual(res["total_eur"], sum(p["value_eur"] for p in rows))
        roles = [r["position"] for r in rows]
        self.assertEqual([roles.count(r) for r in ("GK","DF","MF","FW")], [1,3,5,2])
        self.assertTrue(all(p["league"]=="Premier League" and p["age"]<=29 and
                            p["minutes"]>=900 and p["index_score"]>=40 for p in rows))

    def test_retention_and_infeasible(self):
        req = dict(season=2025,budget_eur=2_000_000_000,max_signings=2,club_id=281)
        rows = self.client.post("/v1/squad",json=req).json()["players"]
        self.assertLessEqual(sum(p["club_id"]!=281 for p in rows), 2)
        for patch in (dict(club_id=None),dict(budget_eur=1),dict(min_minutes=4999),dict(formation="1-1-8")):
            self.assertEqual(self.client.post("/v1/squad",json={**req,**patch}).status_code,422)
