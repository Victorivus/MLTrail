COMPOSE := docker compose --env-file deploy/dev.env -f deploy/compose.yaml -f deploy/compose.dev.yaml
TEST_DATABASE_URL := postgresql://mltrail:mltrail@127.0.0.1:5432/mltrail_test
# pnpm without a global install: npx fetches this exact version (see frontend/README.md).
PNPM := npx --yes pnpm@12.10.1

.PHONY: dev db down test lint format user import-legacy api-client web web-test web-lint web-build e2e

dev: ## Postgres + API with hot reload on http://127.0.0.1:8000
	$(COMPOSE) up --build

db: ## Only Postgres, in the background (enough for `make test`)
	$(COMPOSE) up -d --wait db

user: ## Create an account in the dev stack: make user NAME=ana EMAIL=ana@example.com [ADMIN=1]
	$(COMPOSE) exec api mltrail create-user $(NAME) $(EMAIL) $(if $(ADMIN),--admin)

LEGACY_DB ?= $(HOME)/Documents/Personal/Software/MLTrail/data/events.db

import-legacy: db ## Load the legacy SQLite data into the dev database (replaces it; ~10 min)
	cd backend && MLTRAIL_DATABASE_URL=postgresql://mltrail:mltrail@127.0.0.1:5432/mltrail \
		MLTRAIL_SESSION_SECRET=unused-by-the-import-but-required-32b \
		uv run mltrail import-sqlite "$(LEGACY_DB)" --replace $(if $(ADMINS),--admin $(ADMINS))

down:
	$(COMPOSE) down

test: db
	cd backend && MLTRAIL_TEST_DATABASE_URL=$(TEST_DATABASE_URL) uv run pytest

lint:
	cd backend && uv run ruff check && uv run ruff format --check && uv run mypy src tests && uv run lint-imports

format:
	cd backend && uv run ruff check --fix && uv run ruff format

api-client: ## Regenerate the front end's typed API client from the backend's schema
	cd backend && uv run --quiet mltrail openapi > ../frontend/openapi.json
	cd frontend && $(PNPM) gen:api

web: ## Front end: install deps and start Vite on http://localhost:5173 (proxies /api to :8000)
	cd frontend && $(PNPM) install && $(PNPM) dev

web-test:
	cd frontend && $(PNPM) install --frozen-lockfile && $(PNPM) test

web-lint:
	cd frontend && $(PNPM) install --frozen-lockfile && $(PNPM) lint && $(PNPM) typecheck && $(PNPM) format:check

web-build: ## Production bundle in frontend/dist, plus the first-load JS budget check
	cd frontend && $(PNPM) install --frozen-lockfile && $(PNPM) build && $(PNPM) size

e2e: ## Browser tests against the running stack (make dev): journeys + accessibility checks
	cd frontend && $(PNPM) exec playwright install chromium && $(PNPM) exec playwright test
