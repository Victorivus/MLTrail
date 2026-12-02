"""Running one claimed ingestion run, whatever its kind, and recording how it ended."""

from collections.abc import Callable
from typing import Any

import structlog
from pydantic import ValidationError
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import IngestionKind, IngestionRun, RunStatus
from mltrail.domain.exceptions import DomainError
from mltrail.ingestion import backfill, races, runs, sync
from mltrail.ingestion.context import Cancelled, Interrupted, JobContext
from mltrail.ingestion.livetrail import LiveTrailClient, LiveTrailError
from mltrail.ingestion.params import PARAMS, BackfillParams, ImportRaceParams, SyncCatalogParams

log = structlog.get_logger(__name__)

Outcome = tuple[dict[str, Any], str]


def _withdrawn(ctx: JobContext, params: ImportRaceParams, exc: races.RaceNotListed) -> Outcome:
    """A race we hold that LiveTrail stopped listing: nothing to import, nothing broken."""
    with ctx.factory.begin() as db:
        race_id = races.mark_withdrawn(db, params.event_code, params.year, params.race_code)
    if race_id is None:
        raise exc  # never imported: most likely a mistyped code, a real failure
    ctx.count("races_withdrawn")
    ctx.warn(f"{exc} It was listed before; it is marked withdrawn and kept as it was.")
    return {"race_id": race_id, "withdrawn": True}, "Skipped: LiveTrail no longer lists this race"


def _import_race(client: LiveTrailClient, ctx: JobContext, params: ImportRaceParams) -> Outcome:
    try:
        with ctx.factory.begin() as db:
            outcome = races.import_race(
                db, client, params.event_code, params.year, params.race_code
            )
            if outcome.flagged_now:
                runs.enqueue(
                    db,
                    IngestionKind.BACKFILL_CATEGORIES,
                    {"race_id": outcome.race_id},
                    created_by=ctx.created_by,
                )
                ctx.count("backfill_queued")
    except races.RaceNotListed as exc:
        return _withdrawn(ctx, params, exc)
    ctx.counters.update(outcome.counters())
    for warning in outcome.warnings:
        ctx.warn(warning)
    if outcome.results == 0:
        # Visible on the admin page: an empty import is not the same as an imported race.
        ctx.warn(
            "LiveTrail never started timing this race; it has no results."
            if outcome.launched is False
            else "LiveTrail has no results for this race yet; the catalog sync will look"
            " again after race day."
        )
    verb = "Imported" if outcome.created else "Re-imported"
    message = f"{verb} {outcome.results} results ({outcome.finishers} finishers)"
    return {"race_id": outcome.race_id, "created": outcome.created}, message


def _backfill(client: LiveTrailClient, ctx: JobContext, params: BackfillParams) -> Outcome:
    outcome = backfill.backfill_race(client, ctx, params.race_id)
    message = f"Recovered categories for {outcome.updated} of {outcome.attempted} runners"
    if outcome.aborted:
        message += "; stopped early: LiveTrail has no runner details for most of this race"
    return {"race_id": params.race_id, "aborted": outcome.aborted}, message


def _sync(client: LiveTrailClient, ctx: JobContext, params: SyncCatalogParams) -> Outcome:
    result = sync.sync_catalog(client, ctx, probe_current_year=params.probe_current_year)
    message = (
        f"{result['editions_new']} new editions, {result['races_queued']} races queued,"
        f" {result['races_requeued']} run races re-queued"
    )
    return dict(result), message


def _dispatch(
    run_kind: IngestionKind, params: Any, client: LiveTrailClient, ctx: JobContext
) -> Outcome:
    parsed = PARAMS[run_kind].model_validate(params)
    if isinstance(parsed, ImportRaceParams):
        return _import_race(client, ctx, parsed)
    if isinstance(parsed, BackfillParams):
        return _backfill(client, ctx, parsed)
    if isinstance(parsed, SyncCatalogParams):
        return _sync(client, ctx, parsed)
    raise AssertionError(f"unknown ingestion kind {run_kind}")  # pragma: no cover


def _record(db: Session, ctx: JobContext, message: str) -> None:
    runs.checkpoint(
        db,
        ctx.run_id,
        progress=None,
        message=message,
        counters=ctx.counters,
        new_errors=ctx.flush_warnings(),
    )


def execute(
    factory: sessionmaker[Session],
    client: LiveTrailClient,
    run_id: int,
    *,
    should_stop: Callable[[], bool] = lambda: False,
) -> RunStatus:
    """Run a claimed (running) run to completion. Never raises for job failures."""
    with factory.begin() as db:
        run = db.get(IngestionRun, run_id)
        if run is None or run.status is not RunStatus.RUNNING:
            return run.status if run is not None else RunStatus.FAILED
        kind, params = run.kind, dict(run.params)
        ctx = JobContext(
            factory, run_id, counters=run.counters, state=run.state, should_stop=should_stop
        )
        ctx.created_by = run.created_by
    structlog.contextvars.bind_contextvars(job_id=f"ingestion:{run_id}")
    log.info("ingestion_started", kind=kind.value, params=params)
    status = RunStatus.FAILED
    try:
        result, message = _dispatch(kind, params, client, ctx)
        with factory.begin() as db:
            _record(db, ctx, message)
            runs.finish(db, run_id, status=RunStatus.SUCCEEDED, message=message, result=result)
        status = RunStatus.SUCCEEDED
        log.info("ingestion_succeeded", **ctx.counters)
    except Cancelled:
        with factory.begin() as db:
            _record(db, ctx, "Cancelled")
            runs.finish(db, run_id, status=RunStatus.CANCELLED, message="Cancelled")
        status = RunStatus.CANCELLED
        log.info("ingestion_cancelled")
    except Interrupted:
        with factory.begin() as db:
            runs.requeue(db, run_id, message="Interrupted by a restart; will resume")
        status = RunStatus.QUEUED
        log.info("ingestion_interrupted")
    except (DomainError, LiveTrailError, ValidationError) as exc:
        error = str(exc) if not isinstance(exc, ValidationError) else "Invalid job parameters."
        with factory.begin() as db:
            _record(db, ctx, "Failed")
            runs.finish(db, run_id, status=RunStatus.FAILED, message="Failed", error=error)
        log.info("ingestion_failed", reason=error)
    except Exception:
        log.exception("ingestion_crashed")
        with factory.begin() as db:
            _record(db, ctx, "Failed")
            runs.finish(
                db,
                run_id,
                status=RunStatus.FAILED,
                message="Failed",
                error="The job failed unexpectedly; the details are in the worker's logs.",
            )
    finally:
        structlog.contextvars.unbind_contextvars("job_id")
    return status
