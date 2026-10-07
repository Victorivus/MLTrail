"""The worker: `mltrail worker` (docs/refactor/03-models-and-ml.md, Lifecycle; 04, Ingestion).

Runs outside the API so training and ingestion never compete with requests. Three queues:
trainings (one at a time; the scikit-learn search uses `n_jobs` cores, leaving the rest to
the API and database), DEM elevations for uploaded courses, and LiveTrail ingestion runs
(one at a time, in a thread of their own, since they mostly wait on the rate limiter).
"""

import os
import signal
import threading
import time
import uuid
from datetime import timedelta
from types import FrameType

import structlog
from sqlalchemy.orm import Session, sessionmaker

from mltrail.courses import service as courses
from mltrail.db.models import DemStatus, ModelStatus
from mltrail.domain.dem import TileProvider
from mltrail.domain.exceptions import DomainError
from mltrail.ingestion import runs
from mltrail.ingestion.jobs import execute
from mltrail.ingestion.livetrail import LiveTrailClient
from mltrail.ml import registry
from mltrail.ml.training import Cancelled, TimedOut, train

log = structlog.get_logger(__name__)

TIMEOUT = timedelta(minutes=15)
POLL_SECONDS = 2.0
UPKEEP_SECONDS = 60.0
STOP_GRACE_SECONDS = 90.0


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


class IngestionRunner:
    """Runs LiveTrail ingestion jobs one at a time, beside training and DEM jobs.

    Ingestion mostly waits on the rate limiter, so a job runs in its own thread: a two-hour
    category backfill never holds up a user's training. Without ``threaded`` (tests, the
    CLI's ``--inline``) a claimed job runs to completion in the caller's thread.
    """

    def __init__(
        self,
        factory: sessionmaker[Session],
        client: LiveTrailClient,
        *,
        stop: threading.Event,
        daily_sync: bool = True,
        threaded: bool = True,
    ) -> None:
        self.factory = factory
        self.client = client
        self.stop = stop
        self.daily_sync = daily_sync
        self.threaded = threaded
        self._thread: threading.Thread | None = None
        self._last_upkeep = float("-inf")

    @property
    def busy(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def upkeep(self, *, now: float | None = None) -> None:
        """Requeue runs whose worker died, and queue the daily catalog sync (once a minute)."""
        now = time.monotonic() if now is None else now
        if now - self._last_upkeep < UPKEEP_SECONDS:
            return
        self._last_upkeep = now
        with self.factory.begin() as db:
            recovered = runs.recover_abandoned(db)
            scheduled = runs.schedule_daily_sync(db) if self.daily_sync else None
        if recovered:
            log.warning("ingestion_runs_recovered", count=recovered)
        if scheduled is not None:
            log.info("daily_sync_queued", run_id=scheduled.id)

    def poll(self) -> bool:
        """Start the next queued ingestion run unless one is running. True if one started."""
        if self.busy or self.stop.is_set():
            return False
        with self.factory.begin() as db:
            run = runs.claim(db)
            run_id = run.id if run is not None else None
        if run_id is None:
            return False
        if not self.threaded:
            execute(self.factory, self.client, run_id, should_stop=self.stop.is_set)
            return True
        self._thread = threading.Thread(
            target=execute,
            args=(self.factory, self.client, run_id),
            kwargs={"should_stop": self.stop.is_set},
            name=f"ingestion-{run_id}",
            daemon=True,
        )
        self._thread.start()
        return True

    def join(self, timeout: float) -> None:
        """Wait for the running job to reach a checkpoint and requeue itself."""
        if self._thread is not None:
            self._thread.join(timeout)


def run_forever(
    factory: sessionmaker[Session],
    *,
    n_jobs: int,
    tiles: TileProvider,
    livetrail: LiveTrailClient,
    daily_sync: bool = True,
) -> None:
    stop = threading.Event()

    def request_stop(signum: int, frame: FrameType | None) -> None:
        log.info("worker_stopping", signal=signum)
        stop.set()

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    with factory.begin() as db:
        abandoned = registry.fail_abandoned(db, older_than=TIMEOUT + timedelta(minutes=5))
    log.info("worker_started", n_jobs=n_jobs, abandoned_runs_failed=abandoned)
    ingestion = IngestionRunner(factory, livetrail, stop=stop, daily_sync=daily_sync)
    try:
        while not stop.is_set():
            ingestion.upkeep()
            ingested = ingestion.poll()
            # Run both queues each round, so a long training never starves terrain jobs.
            trained = run_one(factory, n_jobs=n_jobs)
            elevated = run_dem_one(factory, tiles)
            if not (trained or elevated or ingested):
                stop.wait(POLL_SECONDS)
    finally:
        # A job stops at its next checkpoint (one LiveTrail request away) and is requeued;
        # one that doesn't in time is requeued by the next worker's upkeep.
        ingestion.join(timeout=STOP_GRACE_SECONDS)
