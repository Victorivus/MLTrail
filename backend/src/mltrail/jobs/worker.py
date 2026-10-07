"""The training worker: `mltrail worker` (docs/refactor/03-models-and-ml.md, Lifecycle).

Runs outside the API so training never competes with requests. One job at a time; the
scikit-learn search uses `n_jobs` cores, leaving the rest to the API and database.
"""

import os
import signal
import threading
import uuid
from datetime import timedelta
from types import FrameType

import structlog
from sqlalchemy.orm import Session, sessionmaker

from mltrail.courses import service as courses
from mltrail.db.models import DemStatus, ModelStatus
from mltrail.domain.dem import TileProvider
from mltrail.domain.exceptions import DomainError
from mltrail.ml import registry
from mltrail.ml.training import Cancelled, TimedOut, train

log = structlog.get_logger(__name__)

TIMEOUT = timedelta(minutes=15)
POLL_SECONDS = 2.0


def default_n_jobs() -> int:
    return max(1, (os.cpu_count() or 1) - 2)


def run_one(factory: sessionmaker[Session], *, n_jobs: int) -> bool:
    """Train the oldest queued model, if any. Returns whether there was one."""
    with factory.begin() as db:
        model = registry.claim_next(db)
        if model is None:
            return False
        model_id: uuid.UUID = model.id
        result_ids = list(model.training_set)
    structlog.contextvars.bind_contextvars(job_id=str(model_id))
    log.info("training_started", results=len(result_ids))

    def progress(fraction: float, message: str) -> None:
        with factory.begin() as db:
            cancel = registry.report_progress(db, model_id, fraction, message)
        if cancel:
            cancelled.set()

    cancelled = threading.Event()
    try:
        with factory.begin() as db:
            features, targets = registry.training_data(db, result_ids)
        trained = train(
            features,
            targets,
            n_jobs=n_jobs,
            timeout_seconds=TIMEOUT.total_seconds(),
            on_progress=progress,
            should_cancel=cancelled.is_set,
        )
        with factory.begin() as db:
            registry.succeed(db, model_id, trained)
        log.info("training_succeeded", **trained.metrics)
    except Cancelled:
        with factory.begin() as db:
            registry.finish(db, model_id, status=ModelStatus.CANCELLED, message="Cancelled")
        log.info("training_cancelled")
    except TimedOut:
        with factory.begin() as db:
            registry.finish(
                db,
                model_id,
                status=ModelStatus.FAILED,
                error="Training took longer than 15 minutes and was stopped.",
            )
        log.warning("training_timed_out")
    except DomainError as exc:
        with factory.begin() as db:
            registry.finish(db, model_id, status=ModelStatus.FAILED, error=str(exc))
        log.info("training_rejected", reason=str(exc))
    except Exception:
        log.exception("training_failed")
        with factory.begin() as db:
            registry.finish(
                db,
                model_id,
                status=ModelStatus.FAILED,
                error="Training failed unexpectedly. Please try again later.",
            )
    finally:
        structlog.contextvars.unbind_contextvars("job_id")
    return True


def run_dem_one(factory: sessionmaker[Session], tiles: TileProvider) -> bool:
    """Add DEM elevations to the oldest pending course, if any (may download tiles)."""
    with factory.begin() as db:
        course = courses.claim_pending_dem(db)
        if course is None:
            return False
        structlog.contextvars.bind_contextvars(job_id=f"dem:{course.id}")
        try:
            courses.compute_dem(course, tiles)
            log.info("dem_done", status=course.dem_status, coverage=course.dem_coverage)
        except Exception:
            # Keep the course usable with its GPX elevation rather than retrying forever.
            log.exception("dem_failed")
            course.dem_status = DemStatus.UNAVAILABLE.value
            course.elevation_source = "gpx"
        finally:
            structlog.contextvars.unbind_contextvars("job_id")
    return True


def run_forever(factory: sessionmaker[Session], *, n_jobs: int, tiles: TileProvider) -> None:
    stop = threading.Event()

    def request_stop(signum: int, frame: FrameType | None) -> None:
        log.info("worker_stopping", signal=signum)
        stop.set()

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    with factory.begin() as db:
        abandoned = registry.fail_abandoned(db, older_than=TIMEOUT + timedelta(minutes=5))
    log.info("worker_started", n_jobs=n_jobs, abandoned_runs_failed=abandoned)
    while not stop.is_set():
        # Run both queues each round, so a long training never starves terrain jobs for long.
        trained = run_one(factory, n_jobs=n_jobs)
        elevated = run_dem_one(factory, tiles)
        if not (trained or elevated):
            stop.wait(POLL_SECONDS)
