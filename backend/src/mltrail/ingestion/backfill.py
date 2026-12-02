"""backfill_categories: recover sex and age group per bib from coureur.php.

Port of src/database/loader_LiveTrail/backfill_categories.py and scripts/resume_backfill.py.
Some organisers stopped publishing the ``cat`` attribute in the results table (the Spanish
cluster from 2025) or never did (many Asian ultras); the runner cards still have ``sx`` and
often ``descat``.

- Pending bibs are those with neither a sex nor a category (the resume script's signal).
- Progress is a cursor (the last bib looked up, in bib order) saved on the run, so a
  restarted worker resumes where it stopped instead of parsing log files.
- A dead race is abandoned once failures reach max(10, 10 % of the pending bibs), the
  resume script's auto-abort.
"""

from dataclasses import dataclass

import structlog
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from mltrail.db.models import Event, Race, Result, Source
from mltrail.domain.exceptions import NotFound, ValidationFailed
from mltrail.ingestion.context import JobContext
from mltrail.ingestion.livetrail import Identity, LiveTrailClient, LiveTrailError, check_bib
from mltrail.ingestion.races import recompute_rankings

log = structlog.get_logger(__name__)

FAIL_FLOOR = 10
FAIL_PERCENT = 10
_SEX = {"F": "Female", "H": "Male", "M": "Male"}


def failure_threshold(pending: int, floor: int = FAIL_FLOOR, percent: int = FAIL_PERCENT) -> int:
    """Failures after which a race that won't yield is abandoned (legacy _failure_threshold)."""
    return max(floor, pending * percent // 100)


def sex_from_identity(identity: Identity) -> str | None:
    return _SEX.get(identity.sex.strip().upper())


def category_from_identity(identity: Identity) -> str | None:
    """ "0-34 F" from descat + sx; None without an age group (we only know the sex then)."""
    age_group = identity.age_group.strip()
    if not age_group:
        return None
    sx = identity.sex.strip().upper()
    suffix = "F" if sx == "F" else "H" if sx in ("H", "M") else ""
    return f"{age_group} {suffix}".strip()


def pending_bibs(db: Session, race_id: int, *, after: str | None = None) -> list[str]:
    statement = (
        select(Result.bib)
        .where(Result.race_id == race_id, Result.sex.is_(None), Result.category.is_(None))
        .order_by(Result.bib)
    )
    if after is not None:
        statement = statement.where(Result.bib > after)
    return list(db.scalars(statement))


def apply_identity(db: Session, race_id: int, bib: str, identity: Identity) -> bool:
    """Write what the card tells; never overwrite a value with nothing."""
    sex, category = sex_from_identity(identity), category_from_identity(identity)
    if sex is None and category is None:
        return False
    values: dict[str, str] = {}
    if sex is not None:
        values["sex"] = sex
    if category is not None:
        values["category"] = category
    db.execute(update(Result).where(Result.race_id == race_id, Result.bib == bib).values(**values))
    return True


@dataclass(frozen=True)
class BackfillOutcome:
    attempted: int
    updated: int
    aborted: bool


def backfill_race(client: LiveTrailClient, ctx: JobContext, race_id: int) -> BackfillOutcome:
    with ctx.factory.begin() as db:
        found = db.execute(
            select(Event.code, Event.year, Race.code)
            .join(Race, Race.event_id == Event.id)
            .where(Race.id == race_id, Race.source == Source.LIVETRAIL)
        ).one_or_none()
        if found is None:
            raise NotFound("No such race.")
        event, year, _race = found
        state = dict(ctx.state or {})
        bibs = pending_bibs(db, race_id, after=state.get("cursor"))
    # The threshold is fixed when the backfill first starts, so a resume doesn't move it.
    pending_at_start = int(state.setdefault("pending_at_start", len(bibs)))
    threshold = failure_threshold(pending_at_start)
    done_before = pending_at_start - len(bibs)
    log.info("backfill_started", race_id=race_id, pending=len(bibs), threshold=threshold)

    aborted = False
    for k, bib in enumerate(bibs, start=1):
        ctx.count("attempted")
        identity = None
        try:
            runner = client.runner(event, year, check_bib(bib))
            identity = runner.identity if runner is not None else None
        except ValidationFailed:
            ctx.warn(f"Bib {bib[:20]!r} can't be looked up on LiveTrail.")
        except LiveTrailError as exc:
            ctx.warn(f"Bib {bib}: {exc}")
        updated = False
        if identity is not None:
            with ctx.factory.begin() as db:
                updated = apply_identity(db, race_id, bib, identity)
        ctx.count("updated" if updated else "failed")
        if ctx.counters.get("failed", 0) >= threshold:
            aborted = True
        state["cursor"] = bib
        ctx.checkpoint(
            (done_before + k) / pending_at_start if pending_at_start else 1.0,
            f"{done_before + k} of {pending_at_start} runners looked up",
            state=state,
        )
        if aborted:
            break

    with ctx.factory.begin() as db:
        if ctx.counters.get("updated"):
            recompute_rankings(db, race_id)
        if not aborted:
            db.execute(update(Race).where(Race.id == race_id).values(needs_category_backfill=False))
    return BackfillOutcome(
        attempted=ctx.counters.get("attempted", 0),
        updated=ctx.counters.get("updated", 0),
        aborted=aborted,
    )
