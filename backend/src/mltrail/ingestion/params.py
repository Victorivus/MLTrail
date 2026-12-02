"""Parameters of each ingestion job, validated before a run is queued (and again when run)."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from mltrail.db.models import IngestionKind
from mltrail.ingestion.livetrail import (
    EVENT_CODE_PATTERN,
    MAX_YEAR,
    MIN_YEAR,
    RACE_CODE_PATTERN,
)

EventCode = Annotated[str, StringConstraints(pattern=f"^{EVENT_CODE_PATTERN}$", max_length=50)]
RaceCode = Annotated[str, StringConstraints(pattern=f"^{RACE_CODE_PATTERN}$", max_length=40)]
Year = Annotated[int, Field(ge=MIN_YEAR, le=MAX_YEAR)]


class JobParams(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class SyncCatalogParams(JobParams):
    # Also look for current-year editions LiveTrail hasn't archived yet (one request per event).
    probe_current_year: bool = True


class ImportRaceParams(JobParams):
    event_code: EventCode
    year: Year
    race_code: RaceCode


class BackfillParams(JobParams):
    race_id: Annotated[int, Field(gt=0)]


PARAMS: dict[IngestionKind, type[JobParams]] = {
    IngestionKind.SYNC_CATALOG: SyncCatalogParams,
    IngestionKind.IMPORT_RACE: ImportRaceParams,
    IngestionKind.BACKFILL_CATEGORIES: BackfillParams,
}
