# MLTrail web app refactor — specification

Status: **proposal** · Branch: `refactor/web-app` · Last updated: 2026-10-07

This folder specifies the move from the current Streamlit app to a
conventional web application: a typed Python API, a TypeScript single-page
front end, PostgreSQL, and a background worker. It also settles the
immediate bug that triggered it: trained models are shared by every user
and "forgotten" on every refresh.

The documents are meant to be implemented in order and kept up to date as
decisions change. A decision that is reversed should be edited in place with
a short note, not left contradicting the code.

| # | Document | What it settles |
|---|----------|-----------------|
| 01 | [Current state](01-current-state.md) | What the app does today, and what is broken or slow |
| 02 | [Architecture](02-architecture.md) | Target stack, components, and why each was chosen |
| 03 | [Models & ML](03-models-and-ml.md) | Per-user model storage, training jobs, inference |
| 04 | [Data](04-data.md) | PostgreSQL schema, indexes, migration from SQLite, ingestion |
| 05 | [API](05-api.md) | HTTP endpoints, conventions, errors, pagination |
| 06 | [Front end](06-frontend.md) | Pages, UX, design system, charts and maps, performance budget |
| 07 | [Security](07-security.md) | Auth, sessions, authorization, hardening checklist |
| 08 | [Operations](08-operations.md) | Deployment, backups, observability, CI/CD |
| 09 | [Migration plan](09-migration-plan.md) | Phases, exit criteria, and what ships when |
| 10 | [Engineering guidelines](10-guidelines.md) | Code conventions, testing, reviews, definition of done |

## Decisions at a glance

| Topic | Decision | Main reason |
|-------|----------|-------------|
| UI framework | Leave Streamlit for **React + TypeScript (Vite SPA)** | Streamlit reruns the whole script per click, keeps auth in a websocket, and can't do the interactions we need (click-to-split profiles, maps) without fighting it |
| API | **FastAPI** + Pydantic v2 | Keeps the existing Python ML/analytics code; typed, OpenAPI-generated client |
| Database | **PostgreSQL** (from SQLite) | Concurrent ingestion + web reads without "database is locked", trigram name search, row-level job queue, real migrations |
| ORM / migrations | SQLAlchemy 2.0 + Alembic | Standard, typed, supports raw SQL where analytics need it |
| Background work | Dedicated **worker** process with a Postgres-backed job queue | Training (324 fits) and ingestion must never run inside a web request |
| Per-user models | Stored **in the database**: metadata row + serialized artifact (`bytea`), safe format (skops), versioned | ~200 KB per model; transactional with its metadata; no shared files between containers |
| Auth | Server-side sessions in Postgres, HttpOnly cookie, argon2id | Simple, revocable, no tokens in JS-reachable storage |
| Deployment | Docker Compose on one host behind **Caddy** (automatic HTTPS) | Proportionate to a handful of users; one command to run anywhere |

## Non-goals

These are deliberately out of scope for the refactor, to keep it shippable:

- Microservices, Kubernetes, or multi-region hosting. One host is enough for
  the current user base (4 accounts) and for hundreds more.
- A mobile app. The web app must be responsive and usable on a phone.
- Changing the prediction algorithm itself. 03 describes how to evaluate a
  better approach, but parity with today's model ships first.
- Public self-registration. Accounts are created by invite until abuse
  controls exist (see 07).
