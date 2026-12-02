# 01 — Current state

Snapshot of the Streamlit app on `feat/gpx-time-inference` (October 2026),
which is the baseline the refactor must reach parity with. File references
are to that branch.

## Features to preserve

| Page | What the user does | Main code |
|------|--------------------|-----------|
| Home (`front/MLTrail.py`) | Static introduction | — |
| Race Results (`front/pages/1_race_results.py`) | Pick event → year → race; see per-control-point times (cumulative or time of day), real times for wave starts, paces, an interpolation mask (`*`), and a chart of control-point stats. Set a finish-time objective and get target splits/paces. Run a time prediction for the race with the user's model. Deep links via `?event=&year=&race=`. | `results.Results`, `scraper.LiveTrailScraper`, `ai.features.Features`, `ai.xgboost.XGBoostRegressorModel` |
| My Results (`front/pages/2_my_results.py`) | Search results by surname (or "surname, name"); mark rows as "mine"; toggle which of them train the model; open a result in Race Results; train / retrain / reset the model with a progress indicator. | `user_results` table, `ai.training_service` |
| GPX Time Prediction (`front/pages/3_gpx_prediction.py`) | Upload a GPX; elevation recomputed from a DEM (toggle back to GPX); split into segments by waypoints, click on the profile, even split or manual km; predict split and finish times. | `ai.gpx`, `ai.dem` |
| CLI ingestion (`src/database/loader_LiveTrail/*`, `scripts/`) | Scrape LiveTrail, load events/races/results/timing points, backfill categories, rebuild the `features` table. Run by hand. | `db_LiveTrail_loader`, `CSV_to_DB_*`, `backfill_categories`, `load_features` |

## Data volume

`data/events.db` (SQLite, 4.5 GB, ~2.2 GB of it free pages never vacuumed):

| Table | Rows |
|-------|------|
| events | 1,400 (2008–2026) |
| races | 5,798 |
| results | 2,595,738 |
| control_points | 43,997 |
| timing_points | 15,144,350 |
| features | 16,152,874 (≈1.18× duplicated rows) |
| users / user_results | 4 / 17 |

There are no indexes beyond the ones implied by primary keys and `UNIQUE`
constraints. Foreign keys are declared but not enforced, and some point at
non-unique columns.

## Problems the refactor must fix

### Correctness

1. **One model file for all users.** Training always writes
   `data/model.pkl`; every prediction loads it. User B predicts with user A's
   model if A trained last; two concurrent trainings race on the file.
2. **The app forgets a trained model on refresh.** "Trained" is
   `st.session_state.model_params`, which lives in one websocket session.
   Refresh, new tab or container restart → retrain. The params themselves
   are never used (`joblib.load` replaces the estimator they configured).
3. **Logout leaks the previous session.** It only flips `logged_in`;
   `user_id`, results and model state stay for whoever logs in next on that
   tab.
4. **Feature table duplication.** `db_LiveTrail_loader -u` without `-c`
   appends a second copy of `features`; nothing enforces uniqueness.
5. **Assorted bugs:** "Official Times" and "Real Times" render the same
   table; prediction totals rely on the last row of an unordered query;
   `elevation_neg` is loaded from `elevation_pos` in the LiveTrail loader;
   `control_points.race_id` is `INTEGER` while every other `race_id` is
   `TEXT`.

### Performance

- Race Results scrapes LiveTrail **on every rerun** (≥ 6 HTTP calls with 1–3 s
  politeness delays each, i.e. 6–18 s before anything renders), even though
  the database holds the same data.
- Feature lookups and the surname search (`LIKE '%x%'`, no `LIMIT`) scan
  multi-million-row tables with no index.
- Training (`GridSearchCV`, 108 combinations × 3 folds, `n_jobs=-1`) runs
  inside the web process and competes with every user's requests; the page
  polls with `time.sleep(2)`.
- Matplotlib figures are rendered server-side to PNGs under shared file
  names, never closed, from multiple threads.

### Security and operations

- Sessions are websocket state: no expiry, no revocation, no "remember me".
- No login rate limiting, no password policy, no registration flow, no
  roles (the `admin` user is just a name). `last_login` is never written.
- Models are loaded with `joblib.load` (pickle) from a writable shared
  volume: anyone who can write that file can execute code in the app.
- SQLite in `delete` journal mode: a running loader locks readers out
  ("database is locked" is documented in `scripts/resume_backfill.py`).
- Ingestion is manual and can run for 15 h; there is no schedule, no
  progress view and no alerting.
- CI runs only part of the test suite; there are no front-end, auth or
  end-to-end tests. `pytest` is a runtime dependency.

## What is worth keeping

The domain code is the valuable part and should be moved, not rewritten:
`results.Results` (time normalisation, interpolation, paces, objectives),
`ai.gpx` and `ai.dem`, the feature definitions, the LiveTrail scraper and
loaders (with their retry/backoff behaviour), and the existing ~150 tests
around them. SQL access is already parameterised throughout; no injection
issues were found.
