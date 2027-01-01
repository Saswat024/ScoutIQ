"""Persist only the rolling football feed state, independently of the league snapshots."""
import json
import os
import re
from urllib.request import Request, build_opener

from .news_tools import NoRedirect, RSS

FIELDS = ("reports","processed","queue","status","pending","model","batch_count","retry_at")
LIMIT = 2_000_000


def configured():
    return bool(os.getenv("SCOUTIQ_LINKS_URL"))


def rpc(action, payload):
    base = os.environ["SCOUTIQ_LINKS_URL"].rstrip("/")
    if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co",base):
        raise ValueError("Invalid database URL")
    token = os.environ["SCOUTIQ_LINKS_TOKEN"]
    if len(token)<32:
        raise ValueError("Empty or short access token")
    raw = json.dumps({"access_token":token,**payload},allow_nan=False).encode()
    if len(raw)>LIMIT:
        raise ValueError("Snapshot size exceeded")
    request = Request(base+"/rest/v1/rpc/scoutiq_links_"+action, data=raw,
                      headers={"Content-Type":"application/json","apikey":os.environ["SCOUTIQ_LINKS_KEY"]})
    with build_opener(NoRedirect()).open(request, timeout=10) as resp:
        data = resp.read(LIMIT+1)
    if len(data)>LIMIT:
        raise ValueError("Invalid response size")
    return json.loads(data)


def export_state(state):
    return {"news_check":state.get("news_check"),"news_success":state.get("news_success"),
            "news_feeds":state.get("news_feeds",[]),
            "news":state.get("news",[]),"failed":[k for k in state.get("failed",[]) if k in RSS],
            "ai":{k:v for k,v in state.get("ai",{}).items() if k in FIELDS}}


def restore(state):
    saved = rpc("read",{})
    if not saved:
        return False
    if not isinstance(saved,dict) or not isinstance(saved.get("ai"),dict):
        raise ValueError("Invalid database snapshot")
    if (saved.get("news_check") or "") <= (state.get("news_check") or ""):
        # A cold start during an outage can leave a newer but incomplete local
        # snapshot. Recover previous reports and queued stories before retrying.
        if state.get("retry_save"):
            local, old = state["ai"], saved["ai"]
            processed = {**old.get("processed",{}),**local.get("processed",{})}
            queue = {**old.get("queue",{}),**local.get("queue",{})}
            local["processed"] = processed
            local["queue"] = {k:s for k,s in queue.items() if k not in processed}
            local["pending"] = len(local["queue"])
            reports = { (r["name"],r["club"],r["url"]):r
                        for r in old.get("reports",[])+local.get("reports",[]) }
            local["reports"] = list(reports.values())
            state["news_success"] = max(state.get("news_success") or "",saved.get("news_success") or "") or None
        return False
    restored = export_state(saved)
    restored["failed"] += [k for k in state.get("failed",[]) if k not in RSS]
    state.update(restored)
    state.pop("retry_save",None)
    return True


def save(state):
    if rpc("write",{"snapshot":export_state(state)}) is not True:
        raise ValueError("Database declined update")
