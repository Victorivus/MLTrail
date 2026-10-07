"""What a running ingestion job uses to report progress and learn it should stop."""

from collections.abc import Callable
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from mltrail.ingestion import runs


class Cancelled(Exception):
    """An admin cancelled the run."""


class Interrupted(Exception):
    """The worker is shutting down; the run goes back to the queue and resumes later."""


class JobContext:
    """Counters, warnings and resumable state of one run, saved at each checkpoint."""

    def __init__(
        self,
        factory: sessionmaker[Session],
        run_id: int,
        *,
        counters: dict[str, int] | None = None,
        state: dict[str, Any] | None = None,
        should_stop: Callable[[], bool] = lambda: False,
    ) -> None:
        self.factory = factory
        self.run_id = run_id
        self.counters: dict[str, int] = dict(counters or {})
        self.state: dict[str, Any] | None = state
        self._should_stop = should_stop
        self._warnings: list[str] = []
        self.created_by: int | None = None

    def count(self, name: str, n: int = 1) -> None:
        self.counters[name] = self.counters.get(name, 0) + n

    def warn(self, message: str) -> None:
        self._warnings.append(message[:500])

    def checkpoint(
        self, progress: float | None, message: str, *, state: dict[str, Any] | None = None
    ) -> None:
        """Save progress (committed at once); raise if the run should stop here."""
        if state is not None:
            self.state = state
        with self.factory.begin() as db:
            cancel = runs.checkpoint(
                db,
                self.run_id,
                progress=progress,
                message=message,
                counters=self.counters,
                new_errors=self._warnings,
                state=state,
            )
        self._warnings = []
        if cancel:
            raise Cancelled
        if self._should_stop():
            raise Interrupted

    def flush_warnings(self) -> list[str]:
        pending, self._warnings = self._warnings, []
        return pending
