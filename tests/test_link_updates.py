"""Offline checks for the two-hour news updater, including interrupted runs."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from fastapi import FastAPI
from fastapi.testclient import TestClient
from scoutiq import current_data as cd, link_store, live, news_tools as nt


NOW = datetime(2026,12,23,12,17,tzinfo=timezone.utc)
STAMP = NOW.isoformat()


def stories(n):
    return {str(i):dict(id=str(i), url=f"https://www.bbc.co.uk/sport/{i}", outlet="BBC Sport",
                        title="Transfer target", summary="Test story", published=STAMP) for i in range(n)}


@patch.object(nt,"key",return_value="test")
class UpdateTests(unittest.TestCase):
    def test_batches_and_queue_survive_short_feeds(self, key):
        with patch.object(nt,"extract",return_value=[]) as extract:
            first = nt.analyse(stories(19),{},NOW)
            self.assertEqual((extract.call_count, first["batch_count"],first["pending"]),(4,16,3))
            second = nt.analyse({},first,NOW+timedelta(hours=2))
            self.assertEqual((len(second["processed"]),second["pending"]),(19,0))
            self.assertEqual(nt.analyse(stories(19),second,NOW)["status"],"Up to date")
            self.assertEqual(extract.call_count,5)

    def test_provider_failure_preserves_completed_batches(self, key):
        limit = HTTPError(nt.ENDPOINT,429,"Too many requests",None,None)
        with patch.object(nt,"extract",side_effect=[[],limit]) as extract:
            result = nt.analyse(stories(10),{},NOW)
            self.assertEqual(result["status"],"Rate limited")
            self.assertEqual((result["pending"],len(result["processed"]),extract.call_count),(6,4,2))
        with patch.object(nt,"extract",return_value=[]):
            self.assertEqual(nt.analyse({},result,NOW+timedelta(days=11))["batch_count"],0)

    def test_invalid_batch_rotates_and_retries(self, key):
        items = stories(6)
        with patch.object(nt,"extract",side_effect=[ValueError(),[]]):
            failed = nt.analyse(items,{},NOW)
        self.assertEqual(failed["pending"],4)
        self.assertNotIn("attempts",items["0"])
        with patch.object(nt,"extract",side_effect=ValueError()):
            again = nt.analyse(items,failed,NOW)
        self.assertEqual(again["queue"]["0"]["attempts"],2)

    def test_schedule_and_failed_feeds(self,key):
        self.assertFalse(live.news_due(STAMP,NOW.replace(hour=13,minute=59)))
        self.assertTrue(live.news_due(STAMP,NOW.replace(hour=14,minute=0)))
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root/"live/feeds.json"
            live.write(path,dict(matches={"test":[{}]},stats_check=STAMP,moves_check=STAMP))
            with patch.object(live,"assemble",return_value={"status":{}}), patch.object(
                    link_store,"configured",return_value=False):
                def fetch(name,url):
                    if name!="BBC Sport":
                        raise OSError()
                    return b"<rss><channel><item><title>Match result</title></item></channel></rss>"
                live.refresh(root,fetch=fetch,now=NOW)
                self.assertEqual(live.read(path,{})["news_success"],STAMP)
                self.assertIsNone(live.refresh(root,fetch=fetch,now=NOW+timedelta(minutes=10)))
                with patch.dict(live.FEEDS,{"Second feed":"https://example.org/rss"}):
                    live.refresh(root,fetch=fetch,now=NOW+timedelta(minutes=12))
                    self.assertIn("Second feed",live.read(path,{})["news_feeds"])
                live.refresh(root,fetch=fetch,now=NOW+timedelta(minutes=14))
                def unavailable(*args):
                    raise OSError()
                live.refresh(root,fetch=unavailable,now=NOW+timedelta(hours=2))
                state = live.read(path,{})
                self.assertEqual(state["news_success"],(NOW+timedelta(minutes=14)).isoformat())
                self.assertEqual(set(state["failed"]),set(nt.RSS))


class StorageTests(unittest.TestCase):
    def test_fee_cannot_change_currency(self):
        original = "North United bid £35m for Jon Smith"
        self.assertEqual(nt.reported_fee(original,original),"£35m")
        self.assertIsNone(nt.reported_fee(original.replace("£","€"),original))

    def test_scope_and_restore(self):
        original = dict(news_check=STAMP,failed=["fpl","ESPN"],ai=dict(queue=stories(2),secret="ignored"),
                        matches={"test":[]},irrelevant="must remain local")
        state = dict(failed=["llp"],matches={"cached":[]})
        with patch.object(link_store,"rpc",return_value=True) as rpc:
            link_store.save(original)
            saved = rpc.call_args.args[1]["snapshot"]
            self.assertFalse({"matches","irrelevant"} & saved.keys())
            self.assertNotIn("secret",saved["ai"])
            rpc.return_value = saved
            self.assertTrue(link_store.restore(state))
            self.assertEqual(state["failed"],["ESPN","llp"])
            self.assertEqual(state["matches"],{"cached":[]})
            self.assertEqual(state["ai"]["queue"],stories(2))
            self.assertFalse(link_store.restore(state))

    def test_reconnect_recovers_remote_history(self):
        old = dict(news_check=STAMP,ai=dict(queue=stories(2),reports=[
            dict(name="Alex Smith",club="Forest",url="https://www.bbc.com/1")]))
        local = dict(news_check=(NOW+timedelta(hours=2)).isoformat(),retry_save=True,
                     ai=dict(processed={"0":STAMP[:10]}))
        with patch.object(link_store,"rpc",return_value=old):
            link_store.restore(local)
        self.assertEqual(set(local["ai"]["queue"]),{"1"})
        self.assertEqual(local["ai"]["reports"],old["ai"]["reports"])

    def test_status_excludes_server_fields(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            api = FastAPI()
            live.register(api,root)
            live.write(root/"live/dashboard.json",{"status":{"pending":7,"news_success":STAMP,"private":"test"}})
            response = TestClient(api).get("/v1/links/status")
            self.assertEqual(response.headers["cache-control"],"no-store")
            self.assertEqual(response.json()["pending"],7)
            self.assertNotIn("private",response.json())

    def test_outlets_and_mixed_stages(self):
        player = dict(name="Jon Smith",tm=2,om=3,team="Home",teams=["Home"])
        primary = dict(name="Jon Smith",club="Away",source="BBC Sport",url="a",date="2026-12-23",stage="Bid",published=STAMP)
        reports = [primary,primary,dict(primary,url="b"),dict(primary,url="c",source="ESPN"),
                   dict(primary,url="d",source="The Guardian",stage="Interest",published="2026-12-23T10:00:00+00:00"),
                   dict(primary,url="e",club="Expired",date="2026-11-22")]
        links = cd.attach([player],[],[],reports,[],NOW.date())[1]
        self.assertEqual(len(links),1)
        self.assertEqual(links[0]["stage"],"Bid")
        self.assertEqual((links[0]["source_count"],links[0]["support_count"],links[0]["mixed"]),(3,2,True))
        self.assertEqual(len(links[0]["other_sources"]),3)
