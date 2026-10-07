"""Operator commands: `mltrail create-user …` (inside the api container or with uv run)."""

import argparse
import getpass
import os
import sys
import time
from pathlib import Path

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select

from mltrail.api.schemas import Username
from mltrail.core.passwords import hash_password, password_problem
from mltrail.core.settings import Settings
from mltrail.db.engine import make_engine
from mltrail.db.models import User, UserRole
from mltrail.db.session import make_session_factory
from mltrail.ingestion.sqlite_import import import_sqlite, iter_legacy_event_ids, open_readonly


def _read_password() -> str:
    # For scripts; interactive use prompts so the password stays out of shell history.
    from_env = os.environ.get("MLTRAIL_NEW_PASSWORD")
    if from_env:
        return from_env
    password = getpass.getpass("Password: ")
    if password != getpass.getpass("Repeat password: "):
        sys.exit("Passwords don't match.")
    return password


def create_user(args: argparse.Namespace) -> None:
    try:
        username = TypeAdapter(Username).validate_python(args.username)
    except ValidationError:
        sys.exit("Usernames are 3-32 letters, digits, '.', '_' or '-'.")
    password = _read_password()
    if (problem := password_problem(password)) is not None:
        sys.exit(problem)
    engine = make_engine(Settings())
    try:
        with make_session_factory(engine).begin() as db:
            if db.scalar(select(User.id).where(User.username == username)) is not None:
                sys.exit(f"User {username!r} already exists.")
            role = UserRole.ADMIN if args.admin else UserRole.USER
            db.add(
                User(
                    username=username,
                    email=args.email,
                    password_hash=hash_password(password),
                    role=role,
                )
            )
    finally:
        engine.dispose()
    print(f"Created {role.value} {username!r}.")


def import_legacy(args: argparse.Namespace) -> None:
    engine = make_engine(Settings())
    started = time.monotonic()
    try:
        with open_readonly(Path(args.path)) as source, engine.connect() as conn:
            events = list(iter_legacy_event_ids(source, args.events)) if args.events else None
            if args.events and not events:
                sys.exit("No legacy events match --events.")
            with conn.begin() as tx:
                report = import_sqlite(
                    conn, source, replace=args.replace, events=events, admins=args.admin
                )
                print(report.render())
                if not report.ok:
                    tx.rollback()
                    sys.exit("Validation failed; nothing was imported.")
    finally:
        engine.dispose()
    print(f"Imported in {time.monotonic() - started:.0f} s.")


def worker(args: argparse.Namespace) -> None:
    from mltrail.core.logging import configure_logging
    from mltrail.jobs.worker import default_n_jobs, run_forever
    from mltrail.terrain.tiles import TileCache

    settings = Settings()
    configure_logging(settings.log_level, json=settings.log_json)
    engine = make_engine(settings)
    try:
        run_forever(
            make_session_factory(engine),
            n_jobs=args.n_jobs or default_n_jobs(),
            tiles=TileCache(settings.dem_cache_dir),
        )
    finally:
        engine.dispose()


def openapi(args: argparse.Namespace) -> None:
    """Print the API schema (the front end's client is generated from it)."""
    import json

    from mltrail.api.app import create_app
    from mltrail.core.settings import Environment

    # The schema doesn't depend on configuration; placeholder values keep this offline.
    settings = Settings(
        environment=Environment.DEV,
        database_url="postgresql://unused@localhost/unused",
        session_secret="unused-only-the-schema-is-built-here",  # noqa: S106  a placeholder
    )
    print(json.dumps(create_app(settings).openapi(), indent=2, sort_keys=True))


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="mltrail")
    commands = parser.add_subparsers(required=True)
    create = commands.add_parser("create-user", help="Create an account (no invite needed).")
    create.add_argument("username")
    create.add_argument("email")
    create.add_argument("--admin", action="store_true")
    create.set_defaults(handler=create_user)
    legacy = commands.add_parser(
        "import-sqlite", help="Import the legacy SQLite database (opened read-only)."
    )
    legacy.add_argument("path", help="Path to the legacy events.db.")
    legacy.add_argument(
        "--replace", action="store_true", help="Empty the target tables first (rerun)."
    )
    legacy.add_argument(
        "--events", nargs="+", metavar="CODE[:YEAR]", help="Only these events (a dev subset)."
    )
    legacy.add_argument(
        "--admin", nargs="+", default=[], metavar="USERNAME", help="Give these users admin."
    )
    legacy.set_defaults(handler=import_legacy)
    work = commands.add_parser("worker", help="Run the training worker until stopped.")
    work.add_argument(
        "--n-jobs", type=int, default=None, help="Cores for training (default: all but two)."
    )
    work.set_defaults(handler=worker)
    commands.add_parser("openapi", help="Print the OpenAPI schema.").set_defaults(handler=openapi)
    args = parser.parse_args(argv)
    args.handler(args)
