COMPOSE := docker compose --env-file deploy/dev.env -f deploy/compose.yaml -f deploy/compose.dev.yaml
TEST_DATABASE_URL := postgresql://mltrail:mltrail@127.0.0.1:5432/mltrail_test

.PHONY: dev db down test lint format user

dev: ## Postgres + API with hot reload on http://127.0.0.1:8000
	$(COMPOSE) up --build

db: ## Only Postgres, in the background (enough for `make test`)
	$(COMPOSE) up -d --wait db

user: ## Create an account in the dev stack: make user NAME=ana EMAIL=ana@example.com [ADMIN=1]
	$(COMPOSE) exec api mltrail create-user $(NAME) $(EMAIL) $(if $(ADMIN),--admin)

down:
	$(COMPOSE) down

test: db
	cd backend && MLTRAIL_TEST_DATABASE_URL=$(TEST_DATABASE_URL) uv run pytest

lint:
	cd backend && uv run ruff check && uv run ruff format --check && uv run mypy src tests

format:
	cd backend && uv run ruff check --fix && uv run ruff format
