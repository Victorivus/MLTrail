"""Operator commands: `mltrail create-user …`, `mltrail import-race …` (in a container)."""

import argparse
import getpass
import os
import sys
import time
from pathlib import Path

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import delete, select, update

from mltrail.api.schemas import Username
from mltrail.core.passwords import hash_password, password_problem
from mltrail.core.settings import Settings
from mltrail.db.engine import make_engine
from mltrail.db.models import IngestionKind, User, UserRole, UserSession
from mltrail.db.session import make_session_factory
from mltrail.ingestion import runs
from mltrail.ingestion.livetrail import client_from_settings
from mltrail.ingestion.params import BackfillParams, ImportRaceParams, JobParams, SyncCatalogParams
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


def set_password(args: argparse.Namespace) -> None:
    # Operator password reset: there is no email service, so an admin resets
    # accounts here (break-glass), same hashing and strength rules as the app.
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
            user_id = db.scalar(select(User.id).where(User.username == username))
            if user_id is None:
                sys.exit(f"No user {username!r}.")
            db.execute(
                update(User).where(User.id == user_id).values(password_hash=hash_password(password))
            )
            # Like a password change in the app: sign the user out everywhere.
            revoked = len(
                db.scalars(select(UserSession.id_hash).where(UserSession.user_id == user_id)).all()
            )
            db.execute(delete(UserSession).where(UserSession.user_id == user_id))
    finally:
        engine.dispose()
    print(f"Password for {username!r} updated; {revoked} session(s) signed out.")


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
    livetrail = client_from_settings(settings)
    try:
        run_forever(
            make_session_factory(engine),
            n_jobs=args.n_jobs or default_n_jobs(),
            tiles=TileCache(settings.dem_cache_dir),
            livetrail=livetrail,
            daily_sync=settings.ingestion_daily_sync,
        )
    finally:
        livetrail.close()
        engine.dispose()


def _ingest(kind: IngestionKind, params: JobParams, *, inline: bool) -> None:
    """Queue an ingestion run for the worker, or run it here and now (``--inline``)."""
    settings = Settings()
    engine = make_engine(settings)
    factory = make_session_factory(engine)
    try:
        with factory.begin() as db:
            run, created = runs.enqueue(db, kind, params.model_dump())
            run_id = run.id
        if not created:
            print(f"The same job is already queued or running (run {run_id}).")
            return
        if not inline:
            print(f"Queued run {run_id}; the worker will run it.")
            return
        from mltrail.core.logging import configure_logging
        from mltrail.ingestion.jobs import execute

        configure_logging(settings.log_level, json=settings.log_json)
        with factory.begin() as db:
            claimed = runs.claim(db, run_id)
        if claimed is None:
            sys.exit(f"Another ingestion run is in progress; run {run_id} stays queued.")
        client = client_from_settings(settings)
        try:
            status = execute(factory, client, run_id)
        finally:
            client.close()
        with factory.begin() as db:
            done = runs.get(db, run_id)
            print(f"Run {run_id}: {status.value}. {done.message or ''}".strip())
            for name, value in sorted(done.counters.items()):
                print(f"  {name}: {value}")
            if done.error:
                sys.exit(done.error)
    finally:
        engine.dispose()


def _params(model: type[JobParams], **values: object) -> JobParams:
    try:
        return model.model_validate(values)
    except ValidationError as exc:
        sys.exit("; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()))


def import_race(args: argparse.Namespace) -> None:
    params = _params(
        ImportRaceParams, event_code=args.event_code, year=args.year, race_code=args.race_code
    )
    _ingest(IngestionKind.IMPORT_RACE, params, inline=args.inline)


def sync_catalog(args: argparse.Namespace) -> None:
    params = _params(SyncCatalogParams, probe_current_year=not args.no_probe)
    _ingest(IngestionKind.SYNC_CATALOG, params, inline=args.inline)


def backfill(args: argparse.Namespace) -> None:
    params = _params(BackfillParams, race_id=args.race_id)
    _ingest(IngestionKind.BACKFILL_CATEGORIES, params, inline=args.inline)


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
    setpw = commands.add_parser(
        "set-password", help="Reset a user's password and sign them out everywhere."
    )
    setpw.add_argument("username")
    setpw.set_defaults(handler=set_password)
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
    inline_help = "Run it in this process now instead of queueing it for the worker."
    one = commands.add_parser("import-race", help="Import (or re-import) a LiveTrail race.")
    one.add_argument("event_code")
    one.add_argument("year", type=int)
    one.add_argument("race_code")
    one.add_argument("--inline", action="store_true", help=inline_help)
    one.set_defaults(handler=import_race)
    sync = commands.add_parser(
        "sync-catalog", help="Find new LiveTrail editions and queue their races."
    )
    sync.add_argument(
        "--no-probe", action="store_true", help="Skip probing for unarchived current-year editions."
    )
    sync.add_argument("--inline", action="store_true", help=inline_help)
    sync.set_defaults(handler=sync_catalog)
    fill = commands.add_parser(
        "backfill", help="Recover missing categories of a race from LiveTrail's runner cards."
    )
    fill.add_argument("race_id", type=int)
    fill.add_argument("--inline", action="store_true", help=inline_help)
    fill.set_defaults(handler=backfill)
    commands.add_parser("openapi", help="Print the OpenAPI schema.").set_defaults(handler=openapi)
    args = parser.parse_args(argv)
    args.handler(args)
