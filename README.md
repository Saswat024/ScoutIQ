# ScoutIQ

A football scouting dashboard for the five major European leagues. Explore the 2026/27 season, check transfers and reported club links, compare players, find replacements, and build a starting XI under a budget. The React and TypeScript frontend and the FastAPI service run at one origin.

## Run with Docker

```sh
docker build -t scoutiq .
docker run --rm -p 127.0.0.1:8000:10000 -e SCOUTIQ_REFRESH=0 scoutiq
```

Open [ScoutIQ](http://127.0.0.1:8000), [API docs](http://127.0.0.1:8000/docs), or the [model report](http://127.0.0.1:8000/report). The container listens on `PORT` and exposes `/health` after loading its data.

## Develop locally

Use Python 3.12 in a virtual environment and Node 22. Run these commands from the repository root.

```sh
python -m pip install -r requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
python -m scoutiq.launch --offline
```

To run the backend tests and React integration checks, build the frontend first.

```sh
python -m scoutiq.precompute .cache/forecasts
export SCOUTIQ_PRECOMPUTED=.cache/forecasts
python -m unittest discover -s tests
python -m scoutiq.check_web
```

In PowerShell, replace the export line with `$env:SCOUTIQ_PRECOMPUTED = ".cache/forecasts"`. Omit the variable to serve predictions directly from the models.

## Deployment

Render runs the Dockerfile as a single web service. Use the free plan, branch `main`, Singapore region, and health check `/health`. The blueprint records these settings. Keep one worker to avoid duplicating the data and the refresh loop.

The build verifies four frozen models and the historical feature tables against SHA-256 digests. It calculates forecasts and TreeSHAP contributions for every supported snapshot. At runtime the server reads these results from memory-mapped arrays. The original model files and training libraries stay in the build stage. The solver and player similarity search run on demand.

The container starts with a saved dashboard. With `SCOUTIQ_REFRESH=1`, it checks at startup and every 15 minutes. League and cup stats are due daily, completed transfers every six hours and news once per two-hour UTC window. The Linked clubs workflow visits `/v1/links/status` at 17 minutes past every even UTC hour so that a sleeping service can resume. It checks for a successful refresh and needs no credentials or checkout. The endpoint only returns status and counts. A failed feed preserves earlier reports.

Linked clubs collects transfer headlines from BBC Sport, ESPN, The Guardian, Football Italia, Football España and Sky Sports. Up to four batches of four stories run per check. Transient Groq failures retry only the failed call up to three times with delays of 2, 4 and 8 seconds. A short Retry-After can extend those delays. Longer waits and rate limits without a reset hint defer to the scheduler. A failed extraction can get one additional pass in the same two-hour window after 15 minutes, even after a restart. Render logs include the tool name, attempt and HTTP status or exception class. Unfinished snippets stay queued for up to ten days (300 maximum). Every accepted link needs direct source evidence and a player match. The newest report leads each player and club pair. Other sources and differences in stage remain visible. Reports expire after 30 days or when superseded by a completed move. The original manual reviews expire the same way.

For persistence across restarts use a dedicated Supabase project. Generate a private random token with at least 32 bytes of entropy. Replace `__TOKEN_SHA256__` in a private copy of `supabase/linked_clubs.sql` with its SHA-256 hex digest and apply it to that project. Set `SCOUTIQ_LINKS_URL` to the project URL, `SCOUTIQ_LINKS_KEY` to its publishable key and `SCOUTIQ_LINKS_TOKEN` to the original token on the server. Anonymous table access is disabled. Only the two token-checked functions read and update the snapshot. Without these settings, local changes may be lost on a restart.

Optional club-link extraction uses `openai/gpt-oss-120b` through Groq. Set `GROQ_API_KEY` as a server-side secret to enable new extractions. Without it, previously saved links and public feeds remain available. Only public story text is sent to the model. Never put credentials in Git or frontend variables.

## Data and limitations

Player explorer, All seasons, profiles and comparisons default to all covered competitions. The competition control switches between league, European ties, qualifying, domestic cups and super cups. Only players with a covered league appearance that season are listed. The league club remains the directory label after a move. The model inputs, forecasts, radar percentiles, replacement search and squad builder remain league-only.

The archive uses Transfermarkt game and player IDs. Run `python -m scoutiq.cup_history` with the raw export available locally to regenerate the historical cup file. Carabao Cup seasons follow fixture dates. Conference League main-round estimates use recorded lineups and substitution, dismissal and goal events with score checks. The first two editions lack usable lineups. Some other competitions miss fixtures and the Coupe de France has no player feed in this snapshot.

Daily refreshes match Open Matchday IDs and names to the current league directory. Each failed cup feed retains its last saved records. Open the coverage details for dates and missing competitions. The API at `/v1/competitions/{season}` accepts season start years, or 0 for all, and an optional competition code such as `?competition=CL`. Each player maps to lists ordered by code, club name, appearances, minutes, goals and assists. Live splits append shots, shots on target, saves, starts, yellow and red cards.

- Historical features cover 2015/16 through 2025/26 and use the [Transfermarkt export](https://www.kaggle.com/datasets/davidcariboo/player-scores). Market values are dated observations. The 2026/27 feed does not retrain the models.
- The models estimate next valuation, paid fee, future league minutes, and an experimental first-season transfer outcome. The last score is not a calibrated probability. See the evaluation report before using it.
- [Open Matchday](https://github.com/oladeeayo/open-matchday) supplies current results. An asterisk marks provisional minutes. Selected corrections use Fantasy Premier League and LaLiga. Transfers use The Guardian, the Bundesliga and club announcements. Reported interest is separate from confirmed moves.
- Images come from the Premier League and Transfermarkt. Third-party images, badges, headlines and statistics remain subject to their providers' terms. Font licenses are in `frontend/public`.
- This repository contains deployment inputs and tests. Raw exports, notebooks, training runs, holdout labels, local secrets, virtual environments, and generated builds are excluded.
