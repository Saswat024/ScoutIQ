"""All offline. The saved snapshot is tested separately from deterministic source samples."""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from fastapi.testclient import TestClient
from scoutiq import current_data as cd, live, news_tools as nt, portraits
from scoutiq.api import create_app


NOW = datetime(2026,12,22,12,tzinfo=timezone.utc)
SAMPLE = b"""<rss><channel><item>
<title>North United target Jon Smith</title>
<description>North United are interested in Jon Smith.</description>
<link>https://www.bbc.co.uk/sport/football/123?tracking=x</link>
<pubDate>Mon, 21 Dec 2026 14:20:00 GMT</pubDate>
</item></channel></rss>"""


class SourceTests(unittest.TestCase):
    def test_dates_and_duplicate_rows(self):
        header = "date,team,player_id,name,side,position,home,away,"+",".join(cd.STATS)+"\n"
        row = "2026-12-20,Home,3,Jon Smith,H,F,Home,Away,82,2,0,3,2,0,1,1,0\n"
        result = cd.parse_matches((header+row+row+row.replace("12-20","12-31")).encode(),
                                  "ENG_1_premier-league",NOW.date())
        player = cd.aggregate(result,[])[0]
        self.assertEqual((player["apps"],player["goals"],player["tm"]),(1,2,None))
        with self.assertRaises(ValueError):
            cd.parse_matches((header+row+row.replace(",82,",",45,")).encode(),
                             "ENG_1_premier-league",NOW.date())

    def test_same_name_different_teams(self):
        row = dict(om=1,league="La Liga",team="Espanyol",name="Roberto Fernández",
                   date="2026-12-10",position="F",opponent="Sevilla",**dict.fromkeys(cd.STATS,1))
        hist = dict(player_id=900,season=2025,name="Roberto Fernandez",club_name="Espanyol",
                    age=24,position="FW",image_url=None,minutes=1200,goals=9,assists=1,appearances=23)
        players = cd.aggregate([row,dict(row,om=2,team="Other")],[hist])
        self.assertEqual({p["om"]:p["tm"] for p in players},{1:900,2:None})
        ambiguous = cd.aggregate([row],[hist,dict(hist,player_id=123)])
        self.assertIsNone(ambiguous[0]["tm"])

    def test_unsupported_minutes_remain_flagged(self):
        p=dict(name="Jon Smith",team="City",league="Premier League",minutes=91,apps=2,
               teams=["City"],starter=1,goals=1)
        source=dict(names=["jon smith"],team="city",goals=1,starts=1,minutes=130,source="Test")
        live.apply_minutes([p],[dict(source,goals=3)])
        self.assertEqual((p["minute_source"],p["minutes"]),(None,91))
        live.apply_minutes([p],[source])
        self.assertEqual((p["minute_source"],p["minutes"]),("Test",130))

    def test_feed_safety(self):
        self.assertEqual(len(nt.feed(SAMPLE,"BBC Sport",NOW)),1)
        self.assertFalse(nt.feed(SAMPLE.replace(b"bbc.co.uk",b"bbc.co.uk.bad.example"),"BBC Sport",NOW))
        self.assertFalse(nt.feed(SAMPLE,"BBC Sport",NOW-timedelta(days=7)))
        self.assertFalse(nt.feed(SAMPLE,"BBC Sport",NOW+timedelta(days=11)))
        with self.assertRaises(ValueError):
            nt.feed(b'<!DOCTYPE html>'+SAMPLE,"BBC Sport",NOW)

    def test_schedule_and_atomic_cache(self):
        self.assertFalse(live.due(NOW.isoformat(),NOW+timedelta(hours=5),6))
        self.assertTrue(live.due(NOW.isoformat(),NOW+timedelta(hours=6),6))
        with TemporaryDirectory() as tmp:
            folder=Path(tmp)/"live"
            state=dict(matches={"ENG_1_premier-league":[{"date":"2026-11-20"}]},
                       updated={"ENG_1_premier-league":NOW.isoformat()})
            live.write(folder/"feeds.json",state)
            def unavailable(*args):
                raise OSError()
            with patch.object(live,"assemble",return_value={"status":{}}):
                live.refresh(Path(tmp),fetch=unavailable,send=unavailable,now=NOW)
            cached=live.read(folder/"feeds.json",{})
            self.assertEqual(cached["matches"],state["matches"])
            self.assertIn("ENG_1_premier-league",cached["failed"])

    def test_no_double_registration(self):
        player=dict(om=1,tm=13,name="Jon Smith",team="New",teams=["Old","New"])
        report=dict(name="Jon Smith",date="2026-12-15",club="New",stage="Interest")
        deal=dict(name="Jon Smith",date="2026-12-20",club="New",origin="Old",official=None)
        moves,links=cd.attach([player],[],[deal],[report],[],NOW.date())
        self.assertEqual(len(moves),1)
        self.assertFalse(links)


class TransferPortraitTests(unittest.TestCase):
    def test_recent_names_exclude_homonyms_and_mononyms(self):
        rows = [dict(name=name, player_id=i, last_season=year) for i, (name, year) in enumerate([
            ("Jo Smith", 2025), ("Jo Smith", 2024), ("Jo", 2025), ("Jay Fox", 2022),
            ("Kim Jones", 2025)], 1)]
        self.assertEqual(portraits.unique_names(rows), {"kim jones": 5})

    def test_photo_match_never_changes_navigation(self):
        rows = [
            dict(name="David Akintola", tm=None, om=None),
            dict(name="David Akintola", tm=720518, om=1),
            dict(name="Unknown Player", tm=None, om=None),
            dict(name="Luca Podlech", origin="Other", tm=None, om=None),
        ]
        portraits.attach(live.DEFAULT, rows)
        self.assertIn("/353775-", rows[0]["image"])
        self.assertIsNone(rows[0]["tm"])
        self.assertIsNone(rows[0]["om"])
        self.assertIn("/720518-", rows[1]["image"])
        self.assertIsNone(rows[2]["image"])
        self.assertIsNone(rows[3]["image"])


class GroqToolsTests(unittest.TestCase):
    def test_reported_prices(self):
        self.assertEqual(nt.reported_fee("North United bid €35m for Jon Smith"),"€35m")
        self.assertIsNone(nt.reported_fee("An offer of £50k per week in wages"))
        self.assertIsNone(nt.reported_fee("An offer of £30m plus £5m bonuses"))
        self.assertIsNone(nt.reported_fee("An offer would trigger his €40m release clause"))

    def test_loop_validates_names_and_prevents_invented_clubs(self):
        story=next(iter(nt.feed(SAMPLE,"BBC Sport",NOW).values()))
        calls=[]
        link=dict(article="1",player="Jon Smith",destination="North United",
                  evidence=story["summary"],stage="Interest")
        def send(messages,schema):
            name=schema["function"]["name"]
            calls.append(name)
            args={}
            if name=="submit_links":
                self.assertEqual(messages[-1]["role"],"tool")
                self.assertEqual(messages[-1]["tool_call_id"],"c1")
                args={"links":[link,dict(link,destination="Fake City"),dict(link,stage="Bid"),
                               dict(link,article="2"),dict(link,stage="Confirmed")]}
            return {"tool_calls":[{"id":"c1","function":{"name":name,"arguments":json.dumps(args)}}]}
        out=nt.extract([story],send)
        self.assertEqual(calls,["read_reports","submit_links"])
        self.assertEqual(len(out),1)
        self.assertEqual(out[0]["url"],story["url"])
        self.assertNotIn("evidence",out[0])

    def test_no_key_rate_limit_and_duplicates(self):
        items=nt.feed(SAMPLE,"BBC Sport",NOW)
        def limited(*args):
            raise HTTPError(nt.ENDPOINT,429,"Rate limit",None,None)
        with patch.object(nt,"key",return_value=""):
            self.assertEqual(nt.analyse(items,{},NOW,limited)["status"],"Key needed")
        with patch.object(nt,"key",return_value="fake"):
            failed=nt.analyse(items,{},NOW,limited)
            self.assertEqual(failed["status"],"Rate limited")
            self.assertFalse(failed["processed"])
            old={"processed":{next(iter(items)):"2026-12-21"}}
            self.assertEqual(nt.analyse(items,old,NOW,limited)["status"],"Up to date")

    def test_no_unexpected_tool(self):
        def bad(*args):
            return {"tool_calls":[{"id":"c","function":{"name":"open_url","arguments":"{}"}}]}
        with self.assertRaises(ValueError):
            nt.extract([{}],bad)


class SnapshotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client=TestClient(create_app())
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None,None,None)

    def test_current_and_archive_isolation(self):
        current=self.client.get("/v1/current")
        self.assertNotIn("gsk_",current.text)
        data=current.json()
        self.assertEqual(len(data["status"]["coverage"]),5)
        self.assertGreaterEqual(len(data["players"]),2300)
        self.assertGreaterEqual(len(data["moves"]),1500)
        self.assertTrue(all("forecast" not in row for row in data["players"]))
        self.assertEqual(self.client.get("/v1/explore/2026").status_code,404)
        self.assertEqual(self.client.post("/v1/predict",json=dict(task="market",player_id=418560,
                                                                  season=2026)).status_code,422)

    def test_all_seasons_contains_one_row_per_player_and_year(self):
        result = self.client.get("/v1/stats/history")
        self.assertEqual(result.status_code, 200)
        history = result.json()
        self.assertEqual({p["season"] for p in history}, set(range(2015, 2026)))
        self.assertEqual(len(history), len({(p["tm"], p["season"]) for p in history}))
        self.assertEqual(len(history), 28957)
        self.assertFalse(any("forecast" in r or "shots" in r for r in history))
        haaland = next(r for r in history if r["tm"] == 418560 and r["season"] == 2025)
        self.assertEqual((haaland["goals"], haaland["apps"]), (27, 35))
        self.assertEqual(haaland["value_date"], "2025-12-09")

    def test_latest_values_only_for_matched_players(self):
        players = self.client.get("/v1/current").json()["players"]
        haaland = next(p for p in players if p["tm"] == 418560)
        self.assertEqual((haaland["value_eur"], haaland["value_date"]), (200000000, "2026-06-03"))
        for p in players:
            self.assertEqual(p["value_eur"] is None, p["value_date"] is None)
            if not p["tm"]:
                self.assertIsNone(p["value_eur"])

    def test_spotlight_uses_current_totals(self):
        player = self.client.get("/v1/current/players/om/253989").json()["player"]
        points = player["progress"]
        self.assertEqual(len(points), 6)
        for field in ["goals", "assists", "date"]:
            self.assertEqual(points[-1][field], player[field])
            self.assertEqual([p[field] for p in points], sorted(p[field] for p in points))
        self.assertEqual(player["club_id"], 281)

    def test_profile_source_identity(self):
        path="/v1/current/players/"
        x=self.client.get(path+"tm/648195").json()
        y=self.client.get(path+"om/285450").json()
        self.assertEqual(x,y)
        self.assertEqual(x["player"]["name"],"Enzo Fernández")
        self.assertEqual(len(x["player"]["recent"]),5)
        self.assertTrue(any(m["official"] and "mancity.com" in m["official"] for m in x["moves"]))
        self.assertEqual(self.client.get(path+"bad/1").status_code,404)
