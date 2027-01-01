# <img src="frontend/public/scout.svg" alt="" width="34" height="34"> ScoutIQ

**Football scouting and transfer analysis across Europe's five major leagues.**

ScoutIQ helps you find affordable replacements, compare players across seasons and build a starting XI under a budget. It combines historical performance and market values with 2026/27 match statistics, confirmed transfers and reports of club interest.

[Open ScoutIQ](https://scoutiq-saswat024.onrender.com/) · [Model evaluation](https://scoutiq-saswat024.onrender.com/report) · [API docs](https://scoutiq-saswat024.onrender.com/docs) · [Run locally](#run-locally)

| Coverage | Scope |
| --- | --- |
| Leagues | Premier League, La Liga, Bundesliga, Serie A and Ligue 1 |
| Historical archive | 11 seasons from 2015/16 through 2025/26 |
| Model inputs | [28,957 player-season records and 22,157 transfer snapshots](data/phase2/manifest.json) |
| Current season | 2026/27 league and cup statistics, transfers and news |

## Try a scouting search

**Which midfielders had a similar statistical profile to Florian Wirtz in 2025/26 and a market value of €20 million or less?**

1. Open [Replacements](https://scoutiq-saswat024.onrender.com/#similar/598577) and select **2025/26** with **Florian Wirtz** as the reference player.
2. Set **Max. value (€M)** to **20** and **Minimum minutes** to **900**.
3. Select **Compare** beside Paul Nebel. He played 2,078 league minutes and had a recorded value of €15 million in this snapshot. Compare his output per 90 minutes with Wirtz's and check how much playing time each figure represents.

The [same query through the API](https://scoutiq-saswat024.onrender.com/v1/players/598577/similar?season=2025&min_minutes=900&max_eur=20000000) returns the ranked candidates. Price filters the list without affecting the similarity score.

## What you can do

| Feature | How to use it |
| --- | --- |
| [Player explorer](https://scoutiq-saswat024.onrender.com/#players) | Filter players, open profiles and save a shortlist in your browser. |
| [All seasons](https://scoutiq-saswat024.onrender.com/#current) | Explore career totals and switch between league, domestic cup and European competitions. |
| [Compare](https://scoutiq-saswat024.onrender.com/#compare) | Review two players side by side using totals, per-90 statistics and position percentiles. |
| [Squad builder](https://scoutiq-saswat024.onrender.com/#squad) | Choose one of five formations, set a budget and limit new signings. Drag players around the pitch, swap teammates or reset the formation. |
| [Linked clubs](https://scoutiq-saswat024.onrender.com/#current/links) | Check sources and disagreements about a reported move. View [confirmed transfers](https://scoutiq-saswat024.onrender.com/#current/moves) separately. |
| [Models](https://scoutiq-saswat024.onrender.com/#models) | Inspect historical forecasts, feature contributions and evaluation results. |

## Implementation

The [dashboard](frontend/src/App.tsx) uses React and TypeScript. Vite builds the frontend, and [FastAPI](scoutiq/api.py) serves both the web app and the API from one origin. Historical forecasts and current-season updates follow separate paths so that new headlines and match results leave the evaluated models unchanged.

```mermaid
flowchart TD
    A["Historical player and transfer data"] --> B["Forecasts and TreeSHAP values"]
    A --> C["Replacement search and squad solver"]
    D["Match results and news feeds"] --> E["Current statistics and reported club links"]
    B --> F["FastAPI"]
    C --> F
    E --> F
    F --> G["React dashboard"]
```

### Recruitment tools

- **[Replacement search](scoutiq/scouting.py)** compares players in the same season and position. It standardizes age, experience, playing time and, for outfield players, attacking output. It uses PCA to reduce correlated features and cosine similarity to rank candidates. The data cannot capture tactical fit or off-ball movement.
- **Squad builder** uses [OR-Tools CP-SAT](scoutiq/scouting.py) to select players for the [interactive pitch](frontend/src/Pitch.tsx). The solver aims to maximize the combined position index under formation, budget and eligibility constraints. The budget covers the recorded values of all 11 players, including those retained from a base club. The index gives more weight to attacking output for forwards. It mainly reflects playing time for defenders and goalkeepers because the archive lacks defensive actions and saves.

### Models and evaluation

ScoutIQ evaluates the four [frozen models](data/phase3c/frozen.json) on the [2025/26 holdout set](data/phase3c/metrics.json).

| Prediction | Model | Examples | Result |
| --- | --- | ---: | ---: |
| First reported valuation within 90 days | LightGBM | 2,430 | €1.41M MAE |
| Transfer fee for a paid move | XGBoost | 751 | €3.83M MAE |
| Next-season minutes for players returning to a covered league | CatBoost | 1,801 | 638 min MAE |
| First-season outcome for paid arrivals | CatBoost | 323 | 0.605 average precision |

Mean absolute error (MAE) measures the average size of a prediction error. The valuation model reduced MAE by **14.8%** against its reference baseline. For fees, the 95% interval for the improvement includes zero. The first-season score is experimental, with a ROC AUC of 0.57. It ranks players but cannot tell you the probability that a signing will succeed.

The [Docker build](Dockerfile) checks the SHA-256 digests of the frozen models and feature tables, then [precomputes forecasts](scoutiq/precompute.py) and [TreeSHAP contributions](scoutiq/inference.py) for each supported snapshot. The running service reads memory-mapped arrays, keeping model files and training libraries out of the final image. Search and lineup optimization run on demand.

### Transfer news

The [updater](scoutiq/live.py) reads BBC Sport, ESPN, The Guardian, Football Italia, Football España and Sky Sports. With Groq enabled, [the extractor](scoutiq/news_tools.py) sends public headlines and summaries to `openai/gpt-oss-120b`. ScoutIQ checks that the quoted evidence contains the player and destination, then matches the player to its directory. The newest report leads each player–club pair, with other sources and conflicting stages available for review.

## Run locally

### Docker

Run from the repository root. The saved dashboard works without API keys or model training.

```sh
docker build -t scoutiq .
docker run --rm -p 127.0.0.1:8000:10000 -e SCOUTIQ_REFRESH=0 scoutiq
```

Open the [dashboard](http://127.0.0.1:8000/), [API docs](http://127.0.0.1:8000/docs) or [evaluation report](http://127.0.0.1:8000/report).

### Python and Node.js

Use Python 3.12 in an activated virtual environment and Node.js 22. Run from the repository root.

```sh
python -m pip install -r requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
python -m scoutiq.launch --offline
```

Omit `--offline` to enable background refreshes. The launcher opens the dashboard in your browser.

### Tests

Build the frontend as shown above. Generate the forecast cache to include the deployment comparison test.

```sh
python -m scoutiq.precompute .cache/forecasts
export SCOUTIQ_PRECOMPUTED=.cache/forecasts
python -m unittest discover -s tests
python -m scoutiq.check_web
```

In PowerShell, replace the `export` line with `$env:SCOUTIQ_PRECOMPUTED = ".cache/forecasts"`. Leave the variable unset for direct model inference. The final command starts a temporary API server, checks the web assets and runs the React integration tests.

## Deployment and configuration

The [Render blueprint](render.yaml) deploys the Docker image from `main` to a single web service in Singapore on the free plan. The container listens on `PORT` and exposes `/health` after loading the data. Keep one worker to avoid duplicating the dataset and refresh loop.

<details>
<summary><strong>Refresh schedule, retries and monitoring</strong></summary>

With `SCOUTIQ_REFRESH=1`, the service checks for updates at startup and every 15 minutes while running.

| Data | Refresh interval |
| --- | --- |
| League and cup statistics | Daily |
| Completed transfers | Every six hours |
| Transfer news | Once per two-hour UTC window |

The [GitHub Actions workflow](.github/workflows/linked-clubs.yml) polls the [public status endpoint](https://scoutiq-saswat024.onrender.com/v1/links/status) at 17 minutes past each even UTC hour to wake the service and verify a successful check. It needs no checkout or secrets.

Each check processes up to four batches of four stories. Temporary Groq failures can trigger three retries after 2, 4 and 8 seconds. A short `Retry-After` can extend the wait. Longer delays and rate limits without a reset hint defer to the scheduler. Eligible failures get one more pass in the same window after at least 15 minutes, even across restarts with persistence enabled.

Render logs record the failed tool, attempt and HTTP status or exception class. The queue holds up to 300 snippets for ten days. Failed feeds retain earlier reports. Reports and manual reviews expire after 30 days or when a completed move supersedes them.

</details>

<details>
<summary><strong>Optional Groq and Supabase setup</strong></summary>

Keep all credentials on the server and out of Git and frontend variables.

| Variable | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Enable new club-link extractions. Saved links and public feeds work without it. |
| `SCOUTIQ_LINKS_URL` | URL of a dedicated Supabase project. |
| `SCOUTIQ_LINKS_KEY` | Publishable key for that project. |
| `SCOUTIQ_LINKS_TOKEN` | Private token used by the server to read and write the news snapshot. |

To persist reports and retries across restarts, generate a private token with at least 32 random bytes. Replace `__TOKEN_SHA256__` in a private copy of [linked_clubs.sql](supabase/linked_clubs.sql) with the token's SHA-256 hex digest and run the SQL in Supabase. Set the three `SCOUTIQ_LINKS_*` variables with the original token as `SCOUTIQ_LINKS_TOKEN`. The [storage client](scoutiq/link_store.py) uses two token-checked functions. Anonymous table access is disabled. Without persistence, local updates may be lost on restart.

</details>

## Data sources and limitations

- **Archive.** The [Transfermarkt export](https://www.kaggle.com/datasets/davidcariboo/player-scores) supplies historical records. Market values reflect dated observations. The repository includes deployment inputs and tests. Raw exports, training runs, notebooks, holdout labels, secrets and generated builds are excluded.
- **Current season.** [Open Matchday](https://github.com/oladeeayo/open-matchday) supplies results. An asterisk marks provisional minutes. Selected corrections use Fantasy Premier League and LaLiga. Transfer sources include The Guardian, the Bundesliga and club announcements.
- **Competition coverage.** Profiles and comparisons default to all covered competitions. The directory requires a league appearance and keeps the league club as the player label. Forecasts, radar percentiles, replacement search and squad selection use league data only.
- **Attribution.** Player images come from the Premier League and Transfermarkt. Third-party images, badges, statistics and headlines remain subject to provider terms. Font licenses are in [frontend/public](frontend/public).

<details>
<summary><strong>Cup coverage and API format</strong></summary>

Run `python -m scoutiq.cup_history` with the raw export in `Transfermarkt dataset/` to rebuild historical splits. Carabao Cup seasons follow fixture dates. Conference League main-round estimates use lineups, substitutions, dismissals and goals with score checks. The first two editions lack usable lineups. Some competitions have missing fixtures, and this snapshot has no Coupe de France player feed.

Daily updates match Open Matchday IDs and names to the league directory. Failed cup feeds retain their last saved records. Check coverage details in the dashboard for missing competitions and dates.

Use a season start year in [`/v1/competitions/2025?competition=CL`](https://scoutiq-saswat024.onrender.com/v1/competitions/2025?competition=CL), or use `0` for all seasons. The competition filter is optional. Each player's rows list competition code, club, appearances, minutes, goals and assists. Current-season rows append shots, shots on target, saves, starts, yellow cards and red cards.

</details>
