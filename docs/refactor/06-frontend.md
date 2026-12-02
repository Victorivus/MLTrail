# 06 — Front end

## Principles

1. **The URL is the state.** Selected race, tab, time format, filters,
   course splits: anything a user might share or come back to lives in the
   route or search params (typed via TanStack Router). Reloading a page
   never loses work, which was the core complaint about the Streamlit app.
2. **Server data goes through TanStack Query**, never copied into ad-hoc
   global stores. Local UI state stays local.
3. **Every async view has four designed states**: loading (skeletons, not
   spinners, for anything over ~300 ms), empty (with a next action), error
   (what happened plus retry), and data.
4. **Fast by default**: route-level code splitting, with maps and charts
   loaded only on the routes that use them.

## Information architecture

| Route | Purpose |
|-------|---------|
| `/login`, `/invite/:token` | Sign in; accept an invite and set a password |
| `/` | **Home**: model status card (active, training, none → call to action), saved courses, recent races, quick search |
| `/races` | Browse and search events (by name, year, country), then pick a race |
| `/races/:raceId` | **Race**, with tabs as search params: `results` (table), `charts`, `objective`, `predict` |
| `/me/results` | Find yourself (name search), claim results, choose which ones train the model |
| `/me/model` | Train or retrain with live progress, version history and metrics, roll back |
| `/prediction` | **Prediction**: pick an event (one entry per event code, no years) and a race of its latest edition, then predict it. `?tab=gpx` holds the GPX course list and upload; `/courses` redirects there |
| `/courses/:id` | **GPX course**: map + profile, segmentation, prediction |
| `/settings` | Password, active sessions ("log out other devices") |
| `/admin/...` | Users and invites, ingestion runs, audit log (admins only; also enforced by the API) |

Old Streamlit deep links (`/race_results?event=&year=&race=`) are resolved
by `GET /api/events?...` and redirected to `/races/:raceId`.

## Key screens

### Race results
- A virtualized table (TanStack Table + `@tanstack/react-virtual`) of
  ~2,500 rows × ~25 control points that stays at 60 fps. The first columns
  (position, bib, name) are sticky. There is one column per control point,
  with distance and D+ in the header.
- Display toggle: elapsed / time of day / pace / normalised pace. Filters:
  sex, category, status; plus in-table name search. The user's own result
  is highlighted and pinned on request.
- Interpolated cells are styled (muted, dotted underline) with a tooltip
  explaining the estimate, instead of a bare `*`.
- **Charts** tab: percentile bands of elapsed time along the course
  (P10–P90 band, median line), with selected runners as lines (pick up to
  5 from the table).
- **Objective** tab: enter a finish time; get target elapsed time, time of
  day and pace per control point, overlaid on the field bands; print or
  export a pace card (PDF/CSV).
- **Predict** tab: the user's model prediction per segment and total, next
  to the field's percentiles at the same points.

### My results and model
- Search as you type (debounced 250 ms, at least 2 characters), with
  accent- and typo-tolerant results from the trigram search. Each row shows
  event, year, race, time and position, and a "This is me" toggle.
- Claimed results get an "Use for training" switch. The page states the
  minimum (3) and why more varied races help.
- Training starts a job. The progress card updates by polling
  (`refetchInterval: 2000` while `queued`/`running`, stopping at a final
  state), announces changes through an `aria-live` region, survives
  navigation and reloads, and shows a toast when done.
- Version history: date, number of races, holdout MAE in plain language
  ("typically within ±18 min on races like these"), active badge, and
  "Use this version".

### Courses (GPX)
- Upload with drag and drop; the course is saved and listed.
- **Map** (MapLibre): track coloured by gradient, waypoints, split markers,
  3D terrain toggle from the AWS terrain tiles.
- **Profile** (ECharts): the profile area with alternately shaded segments,
  synced with the map. Hovering one moves a marker on the other; clicking
  adds a split; dragging a split moves it; right-click or `Delete` removes
  it.
- Tools: use the GPX waypoints, even split every N km, add at km (keyboard
  accessible), undo/redo, clear. The elevation source toggle (DEM/GPX) and
  smoothing show D+/D- for both sources.
- Splits are saved to the course (debounced `PATCH`). Prediction shows a
  table (segment, distance, D+/D-, predicted time, pace, cumulative time,
  time of day from a chosen start time) plus a cumulative chart, and can be
  exported as CSV or a printable pace card.

## Design system

- **Foundation**: Tailwind with design tokens as CSS variables
  (`--color-*`, `--radius-*`, `--space-*`), and shadcn/ui components copied
  into the repo and themed rather than restyled per use. Light and dark
  themes; respect `prefers-color-scheme` and offer a toggle.
- **Identity**: an outdoor palette (deep forest green primary, warm
  terracotta accent, stone neutrals). Keep it restrained: colour carries
  meaning in data, so the chrome stays quiet.
- **Typography**: one variable sans (Inter or Geist), self-hosted (no
  third-party font CDN, for privacy and CSP). Use **`tabular-nums` on every
  time, distance and pace** so columns align.
- **Data visualisation**: a colour-blind-safe categorical palette, a
  sequential ramp for gradients, and tokens shared between ECharts and
  MapLibre so the map and the chart agree. Never rely on colour alone:
  shading plus labels, dash patterns for lines.
- **Icons**: `lucide-react`. **Motion**: short (150–200 ms) and only to
  explain change; honour `prefers-reduced-motion`.
- **Responsive**: works from 360 px wide. On phones the race table switches
  to a per-runner card view, and the map and profile stack vertically.

## Accessibility

Target **WCAG 2.2 AA**:

- Every action is keyboard-reachable with a visible focus ring. Radix
  primitives provide dialogs, menus and tabs with correct ARIA.
- Charts have an accessible summary and a "view as table" alternative.
  Profile splits can be managed without a pointer (the km input).
- Contrast is checked for both themes in CI (axe via Playwright).
- Form errors are linked to their inputs and announced; there are no
  placeholder-only labels.

## Internationalisation

English first, with all strings in message catalogs from day one (for
example `i18next` or Lingui), so Spanish, Catalan and French can be added
without touching components. Numbers, dates and durations are formatted with
`Intl` in the user's locale; distances in km and elevation in m.

## Performance budget (enforced in CI)

| Metric | Budget |
|--------|--------|
| Initial JS (app shell, gzip) | ≤ 180 KB; maps and charts in lazy chunks |
| LCP (mid-range phone, 4G) | < 2.0 s |
| INP | < 200 ms |
| CLS | < 0.05 |
| Race table scroll | 60 fps with 2,500 rows |
| Lighthouse (performance, accessibility, best practices) | ≥ 90 |

Hashed static assets are served with
`Cache-Control: public, max-age=31536000, immutable`; `index.html` with
`no-cache`. Prefetch race data when hovering race links.

## Front-end testing

- **Unit/component**: Vitest + Testing Library, with MSW mocking the API
  from the OpenAPI types.
- **End-to-end**: Playwright against the real stack in Compose. Cover
  login/logout (including that logout really clears data), claim results →
  train → predict, GPX upload → split → predict, race table deep links, and
  the admin invite flow. Run axe checks on every page visited.
- **Visual regressions**: Playwright screenshots of key screens in both
  themes, reviewed in PRs.
