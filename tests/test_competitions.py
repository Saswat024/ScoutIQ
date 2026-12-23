import unittest
from concurrent.futures import Future
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import FastAPI
from fastapi.testclient import TestClient
from scoutiq import competitions as cups, current_data as cd


class CompetitionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        api = FastAPI()
        cups.register(api, Path(__file__).resolve().parents[1]/"data")
        cls.client = TestClient(api)

    def test_historical_splits_and_season_correction(self):
        result = self.client.get("/v1/competitions/2024").json()["seasons"]["2024"]
        rows = {r[0]:r[2:] for r in result["players"]["342229"]}
        self.assertEqual(rows["CL"], [14,1133,7,1])
        self.assertEqual(rows["CDR"], [4,234,2,0])
        self.assertEqual(sum(r[2] for r in rows.values()), 11)
        self.assertEqual(result["coverage"]["CGB"]["through"], "2024-08-28")
        self.assertGreater(result["coverage"]["UCOL"]["sides"],0)
        self.assertNotIn("CDF",result["coverage"])
        self.assertEqual(self.client.get("/v1/competitions/2027").status_code,404)
        self.assertEqual(self.client.get("/v1/competitions/2025?competition=XX").status_code,422)

    def test_current_match_log_and_totals(self):
        result = self.client.get("/v1/competitions/2026?competition=CL").json()["seasons"]["2026"]
        self.assertTrue(all(r[0]=="CL" for rows in result["players"].values() for r in rows))
        log = self.client.get("/v1/competitions/current/253989/matches").json()
        games = [m for m in log if m["code"]=="CL"]
        rows = result["players"]["253989"]
        self.assertGreater(len(games),0)
        self.assertEqual(sum(r[2] for r in rows), len(games))
        for i,k in enumerate(cd.STATS,3):
            self.assertEqual(sum(r[i] for r in rows),sum(m[k] for m in games))

    def test_last_good_feed_and_conflicting_namesakes(self):
        header = "date,team,player_id,name,side,position,home,away,"+",".join(cd.STATS)+"\n"
        row = "2026-12-20,Home,3,Jon Smith,H,F,Home,Away,82,2,0,3,2,0,1,1,0\n"
        collision = row.replace("3,Jon","4,Joe")
        body = header+row+row+collision+collision.replace("Home","Other")
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            def update(raw):
                job = Future()
                job.set_result(raw.encode())
                cups.snapshot(root, {"CL":job}, [{"name":"Jon Smith","om":3},{"name":"Joe Smith","om":4}],
                              {}, date(2026,12,22))
                return cups.read(root/"live/cup_live.json.gz")
            good = update(body)
            self.assertEqual(list(good["players"]), ["3"])
            self.assertEqual(good["players"]["3"][0][2:6],[1,82,2,0])
            failed = update(header)
            self.assertTrue(failed["coverage"]["CL"]["failed"])
            self.assertEqual(failed["players"], good["players"])
