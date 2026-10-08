# MLTrail web (SPA)

React + TypeScript single-page app for MLTrail, built with Vite and served as
static files by Caddy. Spec: [`docs/refactor/06-frontend.md`](../docs/refactor/06-frontend.md).

## Running pnpm without installing it

pnpm isn't installed globally. Node 25+ no longer ships Corepack, so every
command goes through `npx`, pinned to the version in `package.json`
(`packageManager`):

```sh
alias pnpm="npx --yes pnpm@12.10.1"   # optional, for this shell
```

The root `Makefile` does the same (`PNPM := npx --yes pnpm@12.10.1`). Node ≥ 24
is required (developed on Node 26).

## Commands

| Command                                              | What it does                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| `pnpm install`                                       | Install dependencies (lockfile: `pnpm-lock.yaml`)                               |
| `pnpm dev`                                           | Vite on http://localhost:5173; `/api` is proxied to `http://127.0.0.1:8000`     |
| `VITE_MOCK_API=1 pnpm dev`                           | Same, but the API is served by MSW in the browser (no backend needed)           |
| `pnpm test`                                          | Vitest + Testing Library + MSW (`pnpm test:watch` to iterate)                   |
| `pnpm lint` / `pnpm typecheck` / `pnpm format:check` | ESLint, `tsc --noEmit`, Prettier                                                |
| `pnpm build`                                         | Type-check and build `dist/` (static files)                                     |
| `pnpm size`                                          | First-load JS (gzip) per landing route vs. the 180 KB budget; run after `build` |
| `pnpm preview`                                       | Serve `dist/` on http://localhost:4173 (also proxies `/api`)                    |
| `pnpm gen:api`                                       | Regenerate `src/lib/api/schema.d.ts` from `openapi.json`                        |

From the repo root: `make web`, `make web-test`, `make web-lint`, `make web-build`.

### The mock API (`VITE_MOCK_API=1`)

The same handlers as the tests (`src/mocks/handlers.ts`) run in a service
worker. You start logged in as an **admin** (`victor`) with three sessions.
Logging out (and in) persists for the browser tab. Any credentials sign you in,
except:

| Input                                                          | Response                           |
| -------------------------------------------------------------- | ---------------------------------- |
| password `wrong`                                               | 401, generic error                 |
| username `ratelimited`                                         | 429 with `Retry-After: 90`         |
| username `boom`                                                | 500 with a request id              |
| invite token `expired`                                         | 404; invite username `taken` → 409 |
| current password other than `correct horse battery` (Settings) | 400                                |
| backfill race ID `999` (Admin → Race data)                     | 404, no such race                  |

The worker script is served by the `msw/vite` plugin in dev only. Nothing
from `src/mocks` ships in production builds.

## API client

The client is generated from OpenAPI with `openapi-typescript` and called
through `openapi-fetch` (`src/lib/api/client.ts`). That wrapper:

- sends `X-CSRF-Token` (the `csrf_token` from `GET /api/auth/me`, kept in the
  query cache) on every POST/PUT/PATCH/DELETE;
- turns any non-2xx response into a typed `ApiError` (status, title, detail,
  requestId, fieldErrors, retryAfterSeconds) parsed from the RFC 9457 problem;
- on an unexpected 401, clears the query cache and redirects to
  `/login?redirect=<current URL>`.

Components never call `fetch` (ESLint enforces this). They use feature hooks
such as `useMe`, `useLogin`, `useLogout` and `useSessions` in
`src/features/<area>/api.ts`.

`openapi.json` is a **hand-written stand-in** for the auth contract until the
backend serves its schema. To switch to the real one:

```sh
pnpm gen:api --from-server                 # reads http://127.0.0.1:8000/api/openapi.json
MLTRAIL_OPENAPI_URL=<url-or-path> pnpm gen:api
pnpm gen:api --check                       # CI: fail if schema.d.ts is stale
```

## Routing

[TanStack Router](https://tanstack.com/router) with **file-based routes** in
`src/routes/`. The Vite plugin generates `src/routeTree.gen.ts` (committed,
so `tsc` and ESLint work without a build) and splits every route component
into its own lazy chunk. Route files stay thin: guards (`beforeLoad`),
search-param validation and the page component, imported from
`src/features/<area>/`.

- `_app.tsx` is a pathless layout: it runs the auth guard and renders the app shell.
- `/admin` throws `notFound()` for non-admins (the API enforces this too).
- Search params are typed and validated, e.g. `/races/$raceId?tab=charts`.

## Layout

```
src/
  routes/            file-based routes (thin)
  features/<area>/   api.ts (hooks), components/, pages
  components/ui/     shadcn/ui components (copied in, themed via tokens)
  components/        app shell, states (empty / error / loading / 404), brand
  lib/               api client + errors, format.ts, i18n, theme, query client
  locales/en/*.json  every user-facing string
  styles/globals.css design tokens (light + dark) and Tailwind theme
  mocks/             MSW handlers + mock state (tests and VITE_MOCK_API)
```

## Design system

- Tokens are CSS variables in `src/styles/globals.css`, mapped onto Tailwind's
  `--color-*`, `--radius-*` and spacing scales. The palette is forest green
  (primary), terracotta (accent) and stone neutrals, in light and dark themes.
  `src/styles/contrast.test.ts` checks every text and control pair against
  WCAG 2.2 AA in both themes.
- Theme: follows `prefers-color-scheme`; the user menu (or the button on the
  auth screens) overrides it, saved in `localStorage` (failures are ignored).
  `public/theme-init.js` applies it before first paint. It is an external
  file because the CSP forbids inline scripts.
- Numbers: format through `src/lib/format.ts` (Intl, active locale) and render
  with `tabular-nums` (`.num`).
- Fonts: Inter Variable, self-hosted via `@fontsource-variable/inter`.

## Production image

`Dockerfile` builds the bundle (and fails if it is over budget), then copies
`dist/` into a Caddy image (`Caddyfile`). That image:

- serves the SPA with an `index.html` fallback;
- sends `Cache-Control: public, max-age=31536000, immutable` for `/assets/*`
  and `no-cache` for everything else;
- sets the security headers and CSP from `docs/refactor/07-security.md`;
- proxies `/api/*` to `api:8000` (`API_UPSTREAM`).

It runs as uid 10001 on ports 8080/8443 and works with a read-only root
filesystem and `cap_drop: [ALL]`. Set `SITE_ADDRESS` to a domain for
automatic HTTPS (map host 80/443 to 8080/8443 and keep `/data` on a volume).
