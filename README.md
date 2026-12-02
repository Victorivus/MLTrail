# ML Trail Library

Work in progress.

Lib to process results, make analysis of Trail running races and eventually build models to predict performances.

# New web app (in progress)

The Streamlit app is being replaced by a FastAPI + PostgreSQL backend, a React
front end and a background worker, specified in
[`docs/refactor/`](docs/refactor/README.md). The new code lives in `backend/`,
`frontend/` and `deploy/`; it runs alongside the Streamlit app until cutover
(its Compose project is `mltrail-web`, so the two don't collide).

Requirements: Docker, [uv](https://docs.astral.sh/uv/), Node 22+ and `make`
(pnpm runs through `npx`, nothing to install).

First run, with your real data:

```
make db                                 # Postgres only
make import-legacy ADMINS=vic           # copy data/events.db into Postgres (~10 min, read-only)
make dev                                # db + api + worker + web
```

Then open **http://localhost:8080** and sign in with an imported account (they
keep their passwords; `ADMINS=` makes them admins), or create one with
`make user NAME=ana EMAIL=ana@example.com ADMIN=1`. Models trained with the
Streamlit app need one retrain: the app says so on the Model page.

| Command | What it does |
|---------|--------------|
| `make dev` | The whole stack; the built app on :8080 (Caddy), the API on :8000 with hot reload |
| `make web` | The front end with hot reload on http://localhost:5173 (against the same API) |
| `make test` / `make lint` | Backend tests against Postgres / ruff, mypy --strict, import-linter |
| `make web-test` / `make web-lint` / `make web-build` | Front-end tests / eslint, tsc, prettier / build + bundle budget |
| `make e2e` | Browser journeys with accessibility checks against the running stack |
| `make api-client` | Regenerate the front end's typed client after an API change |
| `make down` | Stop the stack (data stays in Docker volumes) |

### Deploying on a host that already runs a reverse proxy

On a server where a shared nginx + certbot already owns ports 80/443, run
the stack without its own edge and plug it into that proxy:

```
# on the server, in a copy of this repository
# deploy/.env (mode 600): POSTGRES_PASSWORD=<openssl rand -hex 24>,
#   MLTRAIL_SESSION_SECRET=<openssl rand -hex 32>, MLTRAIL_ENVIRONMENT=prod,
#   MLTRAIL_INGESTION_DAILY_SYNC=false (or true), PROXY_NETWORK=web
docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.proxy.yaml up -d --build
docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.proxy.yaml run --rm \
  -v /path/to/events.db:/import/events.db:ro migrate mltrail import-sqlite /import/events.db --admin vic
DOMAIN=mltrail.example PROXY_DIR=/path/to/proxy deploy/proxy-enable-https.sh
```

The web container joins the proxy's Docker network as `mltrail-web`
(`PROXY_NETWORK`, default `web`) and publishes no ports;
`deploy/nginx/mltrail.conf` is the virtual host, and the script issues the
certificate once the name resolves to the server.

`make import-legacy` validates the copy (row counts, per-race finish times,
1,000 sampled results) and only commits if it matches; `LEGACY_DB=…` points it
elsewhere. The `worker` service trains models and fetches terrain tiles for
GPX courses, so neither ever runs inside a web request.

# Installation

Install Poetry:

**Linux, macOS, Windows (WSL)**
```
curl -sSL https://install.python-poetry.org | python3 -
```

**Windows (Powershell)**
```
(Invoke-WebRequest -Uri https://install.python-poetry.org -UseBasicParsing).Content | py -
```
> If you have installed Python through the Microsoft Store, replace py with python in the command above.

(More details, methods or problem solving on [Poetry Installation Page](https://python-poetry.org/docs/#installation).)

Execute the following command:

```
poetry install
```

# Launch web app
Launch the following command:

```
streamlit run front/MLTrail.py
```

The app auto-discovers the pages in `front/pages/`:
- **Race Results** — analyse a race and (once a model is trained) predict times for it.
- **My Results** — find your own results and train a personal AI model on them (this is how you "become" a selectable runner).
- **GPX Time Prediction** — upload a GPX course, split it into segments (its own control points, clicking the elevation profile, or an even split), and predict split + finish times with the model you trained. Inference reuses the same model as the Race Results page. D+/D- are recomputed by default from a ~30 m terrain model (AWS Terrain Tiles: EU-DEM/SRTM) instead of the GPX `<ele>` values, which are often inflated; tiles (~26 MB per 1°×1° area) are downloaded on first use and cached in `$DATA_DIR_PATH/dem/`. You can switch back to the GPX elevation on the page.

Each user's trained model is stored in the app database (`models` table, one active model per user plus the 4 previous versions), so it survives page refreshes and restarts and is never shared between users. Models are serialized with [skops](https://skops.readthedocs.io/) (no pickle). Logging out clears the whole session.

## Upgrading an existing database
After pulling a version that adds tables or indexes, run the idempotent migration once (it takes ~30 s on a full DB and briefly locks it for writes, so don't run it while a loader is writing):

```bash
PYTHONPATH=src python -m database.migrate               # uses DATA_DIR_PATH/events.db
docker compose run --rm mltrail python -m database.migrate   # same, in Docker
```

It adds the `models` table and the indexes the app's queries rely on (features lookups go from seconds to milliseconds).

In some old macOS systems a special installation may be necessary to have streamlit working.
> Run the following only if the above installation runs but the `streamlit run`command fails.
```
conda create -n mltrail -c conda-forge python=3.9 streamlit -y
conda activate mltrail
pip install pytest python-dotenv html5lib beautifulsoup4 lxml matplotlib numpy pandas pyarrow=="1.15.0"
poetry install --only-root
```


# Download data from LiveTrail locally
Create the local DB:

```bash
python -c "from database.create_db import Database; Database.create_database('data/events.db')"

python -c "from database.create_db import Database; Database.create_user('user', 'pass', path='data/events.db')"
```


Launch the following command:

```
python src/database/loader_LiveTrail/db_LiveTrail_loader.py
```

If nothing is modified, default folder is `.data/`, inside we will find the DB (`events.db`) and a folder `csv/` containing all the downloaded results.

usage: db_LiveTrail_loader.py [-h] [-p PATH] [-d DATA_PATH] [-c] [-u]

Data loader from LiveTrail website into DB.

```bash
options:
  -h, --help            show this help message and exit
  -c, --clean           Remove all data from tables before execution.
  -u, --update          Download only events and reces not already present in DB.
```

If you want to skip races, create a text file `parsed_races.txt` containing one code and year per line wanting to be ignored, for example:

```
saintelyon 2018
saintelyon 2017
saintelyon 2016
saintelyon 2015
saintelyon 2014
saintelyon 2013
penyagolosa 2024
penyagolosa 2023
penyagolosa 2022
penyagolosa 2021
penyagolosa 2019
# lut 2016 -> parcours.php is empty
lut 2016
# oxfamtrailwalkerhk 2021 -> Password protected
oxfamtrailwalkerhk 2021
```
In order to recompute the `Results` table, the script `src/database/loader_LiveTrail/CSV_to_DB_results.py` can be used:

`CSV_to_DB_results.py -c` Will reload the full table from the data folder, emptying it first.
`CSV_to_DB_results.py -u races.txt -f` Will force the computation and loading of the races events and years specified in `races.txt` from the data folder.

```bash
options:
  -h, --help            show this help message and exit
  -c, --clean           Remove all data from table before execution.
  -f, --force-update    Remove all data from specified tables in "years" before execution.
  -s PATH, --skip PATH
                        Filepath to list of events and years to ignore during update. db_LiveTrail_loader.py generates this list as update.txt
  -u JSON/PATH, --update JSON/PATH
                        dict in "years" format containing the list of events and years to update or path for the file containing the list.

NOTE: --update and --skip options cannot be used together.
```

Same syntax and options apply to To recompute the `Timing_points` table and script `src/database/loader_LiveTrail/CSV_to_DB_timing_points.py` can be used.

More details and visual example in the notebook `examples/parse_LiveTrail_to_DB.ipynb`


## Backfilling missing categories

Some events (the Spanish 2025+ cluster — Penyagolosa, Olla de Núria, Epic Trail Costa Daurada — and a longer tail of chronic-empty races like `seoul100k`, `tnfkorea`, `3monestirs`, etc.) do not publish the `cat` attribute in LiveTrail's bulk `passages.php` XML. The per-runner `coureur.php` endpoint still exposes `sx` (sex) and sometimes `descat` (age bracket), so `src/database/loader_LiveTrail/backfill_categories.py` recovers what it can.

It runs automatically for the events a loader touches:

```bash
python -m database.loader_LiveTrail.db_LiveTrail_loader --update
```

It can also be run as a one-shot sweep over the whole DB:

```bash
python -m database.loader_LiveTrail.backfill_categories
```

```
options:
  -p, --path PATH          DB path (default: the configured events.db).
  -t, --threshold FLOAT    Empty-cat ratio that flags a race (default 0.10).
  --event-id INT           Restrict to one or more event_ids (repeatable).
  --log PATH               Progress log file (default: backfill.log).
```

The run is idempotent: races whose rows have already been filled are skipped. `backfill.log` records every completed race with `Backfilled <event> <year> <race>: attempted=N updated=M`, which `scripts/resume_backfill.py` uses to continue after an interruption:

```bash
python scripts/resume_backfill.py --path data/events.db --log backfill.log
```

```
options:
  --skip event[:year[:race]]   Short-circuit races LiveTrail cannot serve
                               (e.g. `--skip marxainfantil:2025`). Repeatable.
  --dry-run                    Print the plan without making any HTTP calls.
```

The resume helper writes to `backfill_resume.log` in the same line format so chained recoveries (crash → resume → crash → resume) do not lose state.



> :warning: **Warning:** Changing paths in scripts through the `-p` or `data-path` options is discouraged. Advanced users only.

# Collaborating

Don't hesitate to get in contact or open an issue!

## TO-DO list
- [X] Automatically parse LiveTrail data.
- [X] Add tests.
- [X] Start a simple Front-End
- [ ] Add templates for manual (csv, json) results and control points
- [X] Improve Front-End (rewritten as a React web app over a FastAPI + Postgres backend)
- [X] Integrate ML/AI predictors
- [X] Before 2014 link is different (e.g. https://livetrail.net/histo/ecotrail2013/ instead of https://livetrail.net/histo/ecotrail_2013/)


### My results
- [X] Add results manually (event and race name, date, distance, D+, finished or DNF, finish time, optional position / finishers and country) for races MLTrail doesn't import. Edit and delete them from My results.
- [ ] Optional splits (or a GPX with checkpoint times) on a manual result, so it can be used for training.
- [ ] Add results from a link (a results page on another timing site): an intelligent parser reads the page and **proposes** the parsed result (race, course, time, position, splits), which the runner checks and edits before saving. Nothing is saved unconfirmed.
- [ ] Schema work this needs (today every result hangs off a LiveTrail race):
  - [X] `results.race_id` and `results.bib` are `NOT NULL`, with `UNIQUE (race_id, bib)`, and races/events are keyed by LiveTrail codes (`UNIQUE (code, year)`, `UNIQUE (event_id, code)`). Rather than relaxing these for the scraped catalog, events, races and results have a `source` (livetrail / manual; link to come) and an `owner_user_id`: user-made rows are private to their owner, never appear in the public catalog, name search or suggestions, and use `manual-<uuid>` codes (enforced by check constraints) so they never collide with LiveTrail keys. A manual result gets a generated bib; its race stores the field size the user reported.
  - [X] A result with only a finish time has no segments: it counts in the profile totals but not in training.
  - [ ] For results from a link: fetching a user-supplied link from the server is an SSRF risk: allow-list timing sites (or http(s) on public addresses only), cap size and time, and never follow redirects to private networks.
- [X] Let a runner dismiss a suggested result ("not me") so it stops being suggested.
- [ ] Prediction page (rename "Courses"): pick an event from a de-duplicated list (no years), then one of its races; predict on the latest edition's course. GPX upload stays as the second option.

### Scraping
- [X] BUG: for some races, control point code is not unique since it gets revisited in different laps (e.g. event 'tapalpa23', 2023, 'enigma')
- [X] Scraped timestamps are different (there is no day added and it gets back to 00:00:00 after 24h in race)
- [X] Get the name of the checkpoints from the website.
- [X] Set objective directly by time and not by position.
- [X] Get a list of available races in LiveTrail.
- [X] Rename Scraper to LiveTrail Scraper (others may come later)
- [X] Change camelCase style to snake_case style naming

### Relational DB
- [X] BUG (minor): set order when renamig double control points. E.g. UTMB 2023: Courmayer and 2-Courmayeur or Vallorcine and 2-Vallorcine, times are inverted
- [X] BUG: When loading data, need to recheck category rankings.
- [X] BUG: When loading data into timing points they are shifted by one having time for point0 and missing finish time.
- [X] Change SQLite to Postgres (done with the Docker deployment; the SQLite data was imported)
- [X] Add partial passing times (timing_points)
- [X] Add control points to DB
- [ ] Races with CSV results but no control points : create default ones with numbers --> Does this happen? example of race ?
- [ ] *Tablelize* countries, categories.
- [X] Add tests.
- [ ] Add logic to control creation of objects (manage nullable or not fields) --> Seems impossible with old races
- [X] Add Events getid to tests
- [X] Add update race case into tests
- [X] Add Events to db
- [X] Add Races to DB
- [X] Need to reload races to DB due to identified bug (2696 from 3333 have a NULL departure_racetime)
- [X] Add results download
- [X] Load results to DB
- [X] Compute category results in DB
- [X] Design a way of having passing times in DB and not only final times
- [X] Fix path for data and plots (env variable)
- [X] Not sure: Departure time doesn't seem always correct, will have to figure out another way of parsing it
- [X] add add Scraper.getRacesPhysicalDetails, Scraper.getRandomRunnerBib to tests
- [X] add results download + load to DB to lib instead of notebook + script
- [X] make a proper way to import to DB so imports can be scheduled : compare scraper.get_events_years to Event.get_events_years and scapre only diff
- [X] Create profile simple table to save own results after search for model creation
- [X] Create personal features table so we cun unselect some races for model training


### ML/AI
- [X] Add inference points from models
- [X] Add modelling capabilities from own data, start simple (ensemble methods)
- [X] Generate training file with simple variables (dist_total, D_total, d_total, dist_segment, dist_cumul, D_segment, D_cumul, d_segment, d_cumul, time)
- [ ] Research constrained methods (total_estimation = sum(sections_estimation))
- [ ] Test unsupervised clustering models to generate a performance index (such as ITRA performance index, UTMB index, Niveau Betrail, etc.)
- [ ] Choose different models in function of # of training samples 


### FrontEnd
- [X] Make rows in my results pages links to races' results
- [X] Make header in my results pages clickable (for sorting)
- [X] Add a switch button to tables between cumulative race time and time of the day(s)
- [ ] Add normalized pace plot and add a switch button between it and regular pace one. --> try with st.container
- [X] Integrate printing version of times (objective plan prints)
- [ ] Show race profile from distance, D+ and D- data? Maybe too aproximative and need real gps data
- [X] Objective graph is only paces, show times / normalised pace?
- [X] Bug when races include departure time in timing_points file
- [X] Add Warinings about prediction methods not being accurate, and that more data usually shows better results.
- [X] Migrate to a more powerful technology (React + TypeScript front end, FastAPI back end)

### BackEnd
- [X] BUG: (minor) Results class, if there are more than 1 NaN in a row, the interpolated time is the same for all of them when performing the mean (e.g. penyagolosa 2022 'mim': iloc[616] has 2 NaN in a row)
- [X] BUG: Results class cannot handle a full column of NaN. We should delete the control point (e.g. mut 2023)
- [X] BUG: Results class cannot handle 2 control points with the same distance. (e.g. trailnloue 2019 - 76km2j)
- [X] BUGs: Results class. Mostly cancelled races.
- [ ] BUG: If a time is missing and it is interpolated from previous (default) or next runner, it might be less than the previous checkpoint and we would then add 24h to this time --> It is highly improbable, we will leave it for now. FOUND a case: 84th in trailnloue 2019 - 76km2j, before last control point.
- [X] Add printing version of times
- [X] Create a DB to scrape and store all results and information
- [ ] Add robustness to objective computation. i.e. if faster than first, compute std of the 5 samples and maybe decide to take less if it is too high (times too far appart)
- [X] Fix imports
- [X] Change camelCase style to snake_case style naming (Results)
- [X] Fix: Add support for front bug races having departuire in timing_points (Results)
- [X] Add this kind of races to tests (e.g. 'mbm' 2023 '42km')
- [X] BUG: Races with different start time per participant (e.g. 'Marathon du Mont-Blanc', '2014' , 'kmv', 402, 'KM Vertical').
- [X] Aberrant times/paces management (mainly for plots and analysis) (e.g. penyagolosa 2025 'mim' min paces in some sections)
- [X] Maybe add a '*' to interpolated times to prevent they're not real? (estimated times are marked, with a tooltip)

### CI/CD
- [X] Create a CI
- [X] Contenarize
- [ ] Create a CD Pipeline once contenarized
- [X] Add installation procedure
- [ ] Contenarize better not all-in-one container
