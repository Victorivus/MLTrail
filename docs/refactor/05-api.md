# 05 — HTTP API

## Conventions

- Base path `/api`. JSON in and out, `snake_case` fields. The OpenAPI
  schema at `/api/openapi.json` is the contract; the front-end client is
  generated from it, and CI fails if the generated client is out of date.
- **Units are explicit and unformatted**: durations in integer seconds
  (`*_seconds`), distances in km (`*_km`), elevation in metres (`*_m`),
  timestamps in ISO 8601 UTC. Formatting (`27:41:05`, local time) happens
  in the browser.
- **Auth** uses the session cookie (07). Unsafe methods (`POST`, `PUT`,
  `PATCH`, `DELETE`) also require the `X-CSRF-Token` header.
- **Errors** follow RFC 9457 (`application/problem+json`):
  `{type, title, status, detail}`, plus `errors: [{loc, msg}]` for
  validation failures. Never return stack traces, SQL or file paths.
- **Lists** use `?limit=` (default 50, max 200) and an opaque `cursor`. The
  response is `{items, next_cursor}`.
- **Authorization** comes from the session only. `/api/me/...` resources
  are always filtered by the session's `user_id`. Ids in URLs never grant
  access by themselves, and another user's resource returns `404` (not
  `403`) so ids can't be enumerated.
- **Long work returns `202`** with a job or model id to poll. No endpoint
  blocks on scraping or training.

## Endpoints

### Auth

| Method & path | Body → Response | Notes |
|---------------|-----------------|-------|
| `POST /api/auth/login` | `{username, password, remember_me}` → `204` + `Set-Cookie` | Rate limited (07); a generic error on failure |
| `POST /api/auth/logout` | → `204` | Deletes the server session and clears the cookie |
| `GET /api/auth/me` | → `{id, username, email, role}` | `401` if not logged in. Also (re)issues the CSRF cookie |
| `POST /api/auth/password` | `{current_password, new_password}` → `204` | Revokes the user's other sessions |
| `GET /api/auth/sessions` · `DELETE /api/auth/sessions/{id}` | list / revoke own sessions | "Log out other devices" |
| `POST /api/invites/{token}/accept` | `{username, password}` → `204` + `Set-Cookie` | Single use, expires |

### Catalog (any logged-in user)

| Method & path | Response |
|---------------|----------|
| `GET /api/events?q=&year=` | Events with race counts |
| `GET /api/events/latest` | One entry per event code: its latest edition that has races, with those races and how many control points each has with a distance and D+ (the Prediction page's picker) |
| `GET /api/events/{event_id}` | Event plus its races |
| `GET /api/races/{race_id}` | Race metadata plus ordered control points |
| `GET /api/races/{race_id}/results` | Columnar table: `runners[]` (id, bib, names, category, status, finish), `splits[cp][runner]` elapsed seconds (null = missing), `interpolated[cp][runner]` bool, wave offsets |
| `GET /api/races/{race_id}/stats` | Per control point: quantiles of elapsed time and pace, number of runners passing |
| `POST /api/races/{race_id}/objective` | `{finish_seconds}` → target elapsed time and pace per control point, from the closest finishers (port of `Results.*objective*`) |
| `GET /api/results/search?q=&limit=` | Trigram name search: `{result_id, surname, name, event, year, race, finish_seconds, position}` |
| `POST /api/imports` | `{event_code, year, race_code}` → `202 {job_id}`. Admins: always allowed. Users: up to 10 per day, only for races not yet in the database |
| `GET /api/jobs/{job_id}` | `{status, progress, message, result}` for jobs the caller created (admins: all) |

### My results and models

| Method & path | Body → Response |
|---------------|-----------------|
| `GET /api/me/results` | Claimed results with race info and `include_in_training` |
| `POST /api/me/results` | `{result_ids: [...]}` → `204` (idempotent) |
| `PATCH /api/me/results/{result_id}` | `{include_in_training}` |
| `DELETE /api/me/results/{result_id}` | Unclaim |
| `GET /api/me/models` | Model versions (no artifact): status, metrics, created/finished, `is_active` |
| `POST /api/me/models` | `{}` (trains on the current training selection) → `202 {model_id}`; `409` if a training is already in flight |
| `GET /api/me/models/{model_id}` | Status, progress and message, metrics. Polled by the UI |
| `POST /api/me/models/{model_id}/activate` | Roll back to a kept model |
| `DELETE /api/me/models/{model_id}` | Cancel if queued/running, otherwise delete (not the active one) |

### Courses (GPX) and predictions

Uploaded GPX files become **courses** the user can come back to (a feature
the Streamlit page can't offer, and it lets the server keep the dense profile
instead of re-sending it).

| Method & path | Body → Response |
|---------------|-----------------|
| `POST /api/courses` | multipart `file` (≤ 10 MB, `.gpx`, parsed with an XML parser hardened against entity expansion) → `201 {course}`: name, distance, waypoints (km, name), and a downsampled profile (≤ 2,000 points) with `ele_gpx` and `ele_dem`, `dem_coverage`, D+/D- for both sources at the default smoothing. DEM work runs inline when tiles are cached, otherwise as a job (`202`) |
| `GET /api/courses` · `GET /api/courses/{id}` · `DELETE /api/courses/{id}` | Own courses |
| `PATCH /api/courses/{id}` | `{name, boundaries_km[], elevation_source, smoothing_m}`: saved segmentation |
| `POST /api/predictions` | One of `{race_id}` or `{course_id, boundaries_km[], elevation_source, smoothing_m}` → `{model_id, segments: [{from_km, to_km, dist_km, gain_m, loss_m, seconds}], total_seconds, warnings[]}` |

Predictions use the caller's active model. With no model the response is
`409` with `type: .../no-active-model`, which the UI turns into a "train a
model" call to action.

### Admin (`role = admin`)

| Method & path | Purpose |
|---------------|---------|
| `GET /api/admin/users` · `PATCH /api/admin/users/{id}` | List users; deactivate or change role (revokes sessions) |
| `POST /api/admin/invites` | `{email}` → invite link (shown once) |
| `GET /api/admin/ingestion-runs` | Runs with counters and errors |
| `POST /api/admin/catalog-sync` | Trigger a catalog sync now |
| `GET /api/admin/audit-log` | Filterable audit events |

### Operations

| Path | Purpose |
|------|---------|
| `GET /api/health` | Liveness: process is up (no database call) |
| `GET /api/ready` | Readiness: database reachable and migrations at head |

## Limits

| What | Limit | On exceed |
|------|-------|-----------|
| Login attempts | 5 / 15 min per (username, IP); 50 / 15 min per IP | `429` with `Retry-After`; audit log |
| Request body | 1 MB (10 MB for `POST /api/courses`) | `413` |
| Training in flight | 1 per user | `409` |
| Imports | 10 per user per day | `429` |
| Search query | ≥ 2 characters, `limit` ≤ 200 | `422` |
