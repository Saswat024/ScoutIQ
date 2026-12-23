"""Transfer photos are display metadata. Never use a photo match for profile navigation."""
import csv
import json
from pathlib import Path

import pandas as pd

from .news_tools import canonical


# These players are outside the historical dataset. Restrict their portraits to the
# reviewed move and keep the source URL alongside the local thumbnail.
EXTRA = {
    ("louey ben farhat", "karlsruhe"): (
        1045852, "https://img.a.transfermarkt.technology/portrait/header/1045852-1752072611.jpg?lm=1"),
    ("luca podlech", "aalesunds"): (
        774531, "https://assets.bundesliga.com/player/dfl-obj-j01kez-dfl-clu-000009-dfl-sea-0001k9.png"),
    ("cristian perea", "real madrid"): (
        948255, "https://publish.realmadrid.com/content/dam/portals/realmadrid-com/es-es/sports/"
                "football/3kibouup3gxwnnxp3vhz83af7/players/cristian-david-perea-cajiao/assets/"
                "CRISTIAN_DAVID_550x650.jpg"),
}


def unique_names(players):
    """Keep only full names unique across recent squads, including players without a photo."""
    names = {}
    for p in players:
        if int(p["last_season"] or 0) < 2023:
            continue
        name = canonical(p["name"])
        if " " in name:
            names[name] = int(p["player_id"]) if name not in names else None
    return {name: pid for name, pid in names.items() if pid}


def attach(root, rows):
    photos = pd.read_parquet(root / "phase2/display_photos.parquet").set_index("player_id")
    urls = photos.image_url.dropna().to_dict()
    index = root / "live/portrait_ids.json"
    names = json.loads(index.read_bytes()) if index.exists() else {}
    for row in rows:
        pid = row.get("tm")
        row.pop("photo_id", None)
        if not pid:
            name = canonical(row["name"])
            extra = EXTRA.get((name, canonical(row.get("origin", ""))))
            if extra:
                row["photo_id"], row["image"] = extra
                continue
            pid = names.get(name)
            if pid:
                row["photo_id"] = pid
        url = urls.get(pid)
        row["image"] = url if url and "/default." not in url else None


if __name__ == "__main__":
    # Only needed when replacing the underlying Transfermarkt dataset.
    project = Path(__file__).resolve().parents[1]
    with (project / "Transfermarkt dataset/players.csv").open(encoding="utf-8-sig", newline="") as source:
        names = unique_names(csv.DictReader(source))
    path = project / "data/live/portrait_ids.json"
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(names, separators=(",", ":"), sort_keys=True), encoding="utf8")
