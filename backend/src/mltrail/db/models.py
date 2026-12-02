"""ORM mapping of the schema in docs/refactor/03-models-and-ml.md and 04-data.md.

Alembic migrations are the source of truth for the database; these classes must match them
(tests/db/test_migrations.py fails on any drift).
"""

import enum
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    REAL,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Identity,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    Numeric,
    SmallInteger,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, CITEXT, INET, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Deterministic constraint names, so migrations can refer to them.
NAMING_CONVENTION = {
    "ix": "%(table_name)s_%(column_0_N_name)s",
    "uq": "%(table_name)s_%(column_0_N_name)s_key",
    "ck": "%(table_name)s_%(constraint_name)s_check",
    "fk": "%(table_name)s_%(column_0_name)s_fkey",
    "pk": "%(table_name)s_pkey",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def _identity_pk() -> Mapped[int]:
    # BY DEFAULT rather than ALWAYS: the SQLite migration COPYs rows with ids it assigned.
    return mapped_column(BigInteger, Identity(), primary_key=True, sort_order=-10)


def _created_at() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now())


def _pg_enum(cls: type[enum.Enum], name: str) -> Enum:
    return Enum(cls, name=name, values_callable=lambda e: [m.value for m in e])


# The indexed expression; name-search queries must use exactly this to hit the index.
NAME_SEARCH_EXPR = "f_unaccent(lower(coalesce(surname, '') || ' ' || coalesce(name, '')))"


# --- Catalog (public race data from LiveTrail) -------------------------------------------


class Source(enum.StrEnum):
    """Where an event, race or result comes from.

    LiveTrail rows are the public catalog. Any other source is a row a user made: private to
    its owner, never listed, searched or suggested, and never seen by LiveTrail ingestion.
    """

    LIVETRAIL = "livetrail"
    MANUAL = "manual"


# Codes of user-made rows ("manual-<uuid>") start with their source, which no LiveTrail code
# can do, so they never collide with LiveTrail's (code, year) and (event_id, code) keys.
MANUAL_CODE_PREFIX = "manual-"


def _source() -> Mapped[Source]:
    return mapped_column(_pg_enum(Source, "row_source"), server_default=Source.LIVETRAIL.value)


def _owner() -> Mapped[int | None]:
    # NULL for the public catalog; the owning user for user-made rows.
    return mapped_column(ForeignKey("users.id", ondelete="CASCADE"))


def _private_row_rules(table: str) -> tuple[Any, ...]:
    return (
        # Public rows have no owner; every user-made row has one.
        CheckConstraint("(source = 'livetrail') = (owner_user_id IS NULL)", name="owner"),
        # Owned rows are few: a partial index for the owner's lookups and the FK cascade.
        Index(
            f"{table}_owner",
            "owner_user_id",
            postgresql_where=text("owner_user_id IS NOT NULL"),
        ),
    )


class Event(Base):
    __tablename__ = "events"
    __table_args__ = (
        UniqueConstraint("code", "year"),
        *_private_row_rules("events"),
        CheckConstraint(
            f"(source = 'livetrail') = (code NOT LIKE '{MANUAL_CODE_PREFIX}%')",
            name="code_namespace",
        ),
    )

    id: Mapped[int] = _identity_pk()
    code: Mapped[str] = mapped_column(Text)
    year: Mapped[int] = mapped_column(SmallInteger)
    name: Mapped[str] = mapped_column(Text)
    country: Mapped[str | None] = mapped_column(Text)
    source: Mapped[Source] = _source()
    owner_user_id: Mapped[int | None] = _owner()
    created_at: Mapped[datetime] = _created_at()


class Race(Base):
    __tablename__ = "races"
    __table_args__ = (
        UniqueConstraint("event_id", "code"),
        *_private_row_rules("races"),
        CheckConstraint(
            f"(source = 'livetrail') = (code NOT LIKE '{MANUAL_CODE_PREFIX}%')",
            name="code_namespace",
        ),
        CheckConstraint("reported_finishers > 0", name="reported_finishers"),
    )

    id: Mapped[int] = _identity_pk()
    event_id: Mapped[int] = mapped_column(ForeignKey("events.id", ondelete="CASCADE"))
    source: Mapped[Source] = _source()
    owner_user_id: Mapped[int | None] = _owner()
    # The field size the user reported for a race we have no results of (manual races).
    reported_finishers: Mapped[int | None] = mapped_column(Integer)
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    distance_km: Mapped[Decimal | None] = mapped_column(Numeric(7, 3))
    elevation_gain_m: Mapped[int | None] = mapped_column(Integer)
    # Positive here; ML features keep their own (negative) sign convention.
    elevation_loss_m: Mapped[int | None] = mapped_column(Integer)
    start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # LiveTrail's schedule, published weeks before the race (unlike start_at, which comes
    # from the results): planned start as wall-clock time stored as UTC, like start_at, and
    # whether LiveTrail started timing it. None when LiveTrail doesn't say (old editions).
    planned_start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    launched: Mapped[bool | None] = mapped_column(Boolean)
    # When the catalog sync found the race gone from LiveTrail's list of the edition's races
    # (it can't be imported any more); None while LiveTrail lists it.
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    time_zone: Mapped[str | None] = mapped_column(Text)
    # Sum of splits ≈ finish times: a data-quality flag used to pick training data.
    is_coherent: Mapped[bool | None] = mapped_column(Boolean)
    needs_category_backfill: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    imported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created_at()


class ResultStatus(enum.StrEnum):
    FINISHED = "finished"
    DNF = "dnf"
    DNS = "dns"
    DSQ = "dsq"
    UNKNOWN = "unknown"


class Result(Base):
    __tablename__ = "results"
    __table_args__ = (
        UniqueConstraint("race_id", "bib"),
        # Accent- and case-insensitive trigram name search (see 04).
        Index(
            "results_name_trgm", text(f"{NAME_SEARCH_EXPR} gin_trgm_ops"), postgresql_using="gin"
        ),
        *_private_row_rules("results"),
        CheckConstraint("reported_sex_finishers > 0", name="reported_sex_finishers"),
        CheckConstraint("reported_category_finishers > 0", name="reported_category_finishers"),
    )

    id: Mapped[int] = _identity_pk()
    race_id: Mapped[int] = mapped_column(ForeignKey("races.id", ondelete="CASCADE"))
    source: Mapped[Source] = _source()
    owner_user_id: Mapped[int | None] = _owner()
    bib: Mapped[str] = mapped_column(Text)
    surname: Mapped[str | None] = mapped_column(Text)
    name: Mapped[str | None] = mapped_column(Text)
    sex: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int | None] = mapped_column(Integer)
    sex_position: Mapped[int | None] = mapped_column(Integer)
    category_position: Mapped[int | None] = mapped_column(Integer)
    # Added by hand only: how many finished in the runner's sex and category, as reported.
    reported_sex_finishers: Mapped[int | None] = mapped_column(Integer)
    reported_category_finishers: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[ResultStatus] = mapped_column(
        _pg_enum(ResultStatus, "result_status"), server_default=ResultStatus.UNKNOWN.value
    )
    finish_seconds: Mapped[int | None] = mapped_column(Integer)
    wave_offset_seconds: Mapped[int | None] = mapped_column(Integer)
    # Takedown requests: hidden results are excluded from search (07, Privacy).
    hidden: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    created_at: Mapped[datetime] = _created_at()


class ControlPoint(Base):
    __tablename__ = "control_points"
    __table_args__ = (UniqueConstraint("race_id", "seq"), UniqueConstraint("race_id", "code"))

    id: Mapped[int] = _identity_pk()
    race_id: Mapped[int] = mapped_column(ForeignKey("races.id", ondelete="CASCADE"))
    seq: Mapped[int] = mapped_column(SmallInteger)
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str | None] = mapped_column(Text)
    distance_km: Mapped[Decimal | None] = mapped_column(Numeric(7, 3))
    # Cumulative from the start.
    elevation_gain_m: Mapped[int | None] = mapped_column(Integer)
    elevation_loss_m: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created_at()


class TimingPoint(Base):
    __tablename__ = "timing_points"
    __table_args__ = (Index("timing_points_cp", "control_point_id"),)

    result_id: Mapped[int] = mapped_column(
        ForeignKey("results.id", ondelete="CASCADE"), primary_key=True
    )
    control_point_id: Mapped[int] = mapped_column(
        ForeignKey("control_points.id", ondelete="CASCADE"), primary_key=True
    )
    elapsed_seconds: Mapped[int] = mapped_column(Integer)
    is_interpolated: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))


class SegmentFeature(Base):
    """One row per (result, segment), rebuilt per race. seq 0 is the whole race."""

    __tablename__ = "segment_features"

    result_id: Mapped[int] = mapped_column(
        ForeignKey("results.id", ondelete="CASCADE"), primary_key=True
    )
    seq: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    # Names and sign convention as the legacy `features` table (descent is negative).
    dist_total: Mapped[float] = mapped_column(REAL)
    elevation_pos_total: Mapped[int] = mapped_column(Integer)
    elevation_neg_total: Mapped[int] = mapped_column(Integer)
    dist_segment: Mapped[float] = mapped_column(REAL)
    dist_cumul: Mapped[float] = mapped_column(REAL)
    elevation_pos_segment: Mapped[int] = mapped_column(Integer)
    elevation_pos_cumul: Mapped[int] = mapped_column(Integer)
    elevation_neg_segment: Mapped[int] = mapped_column(Integer)
    elevation_neg_cumul: Mapped[int] = mapped_column(Integer)
    segment_seconds: Mapped[int] = mapped_column(Integer)


# --- Accounts -----------------------------------------------------------------------------


class UserRole(enum.StrEnum):
    USER = "user"
    ADMIN = "admin"


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = _identity_pk()
    username: Mapped[str] = mapped_column(CITEXT, unique=True)
    email: Mapped[str] = mapped_column(CITEXT, unique=True)
    # argon2id; legacy bcrypt hashes are accepted and upgraded at the next login.
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[UserRole] = mapped_column(
        _pg_enum(UserRole, "user_role"), server_default=UserRole.USER.value
    )
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    created_at: Mapped[datetime] = _created_at()
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class UserSession(Base):
    __tablename__ = "sessions"
    __table_args__ = (Index("sessions_user", "user_id"),)

    # SHA-256 of the cookie token: a database leak doesn't expose live sessions.
    id_hash: Mapped[bytes] = mapped_column(LargeBinary, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = _created_at()
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # Idle timeout differs with "remember me", so it's stored per session.
    idle_timeout_seconds: Mapped[int] = mapped_column(Integer)
    user_agent: Mapped[str | None] = mapped_column(Text)
    ip: Mapped[str | None] = mapped_column(INET)


class Invite(Base):
    __tablename__ = "invites"

    token_hash: Mapped[bytes] = mapped_column(LargeBinary, primary_key=True)
    email: Mapped[str] = mapped_column(CITEXT)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = _created_at()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class UserResult(Base):
    """A result the user claimed as theirs."""

    __tablename__ = "user_results"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    result_id: Mapped[int] = mapped_column(
        ForeignKey("results.id", ondelete="CASCADE"), primary_key=True
    )
    include_in_training: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DismissedSuggestion(Base):
    """A suggested result the user said isn't theirs ("Not me"): never suggested again.

    Search still finds it, and claiming it from there still works.
    """

    __tablename__ = "dismissed_suggestions"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    result_id: Mapped[int] = mapped_column(
        ForeignKey("results.id", ondelete="CASCADE"), primary_key=True
    )
    dismissed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class DemStatus(enum.StrEnum):
    PENDING = "pending"  # waiting for the worker to fetch terrain tiles
    READY = "ready"
    UNAVAILABLE = "unavailable"  # too little DEM coverage: the GPX elevation is used


class Course(Base):
    """An uploaded GPX course with its saved segmentation."""

    __tablename__ = "courses"
    __table_args__ = (
        UniqueConstraint("user_id", "source_sha256"),
        # The DEM queue: the worker claims the oldest pending course.
        Index("courses_dem_pending", "created_at", postgresql_where=text("dem_status = 'pending'")),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID, primary_key=True, server_default=func.gen_random_uuid()
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(Text)
    source_sha256: Mapped[str] = mapped_column(Text)
    # Compressed dense track; only loaded when a profile or prediction needs it.
    track: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    waypoints: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb")
    )
    dem_coverage: Mapped[float | None] = mapped_column(REAL)
    dem_status: Mapped[str] = mapped_column(Text, server_default=DemStatus.PENDING.value)
    boundaries_km: Mapped[list[float]] = mapped_column(ARRAY(REAL), server_default=text("'{}'"))
    elevation_source: Mapped[str] = mapped_column(Text, server_default="dem")
    smoothing_m: Mapped[float] = mapped_column(REAL, server_default=text("3"))
    created_at: Mapped[datetime] = _created_at()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class AuditLog(Base):
    __tablename__ = "audit_log"
    __table_args__ = (Index("audit_log_at", "at"),)

    id: Mapped[int] = _identity_pk()
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(Text)
    ip: Mapped[str | None] = mapped_column(INET)
    details: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


# --- Models (see 03) ----------------------------------------------------------------------


class ModelStatus(enum.StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"
    STALE = "stale"


class Model(Base):
    __tablename__ = "models"
    __table_args__ = (
        # One active model per user, and at most one training in flight per user.
        Index("models_one_active", "user_id", unique=True, postgresql_where=text("is_active")),
        Index(
            "models_one_inflight",
            "user_id",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
        Index("models_user_created", "user_id", text("created_at DESC")),
        # NULLs are distinct in unique indexes, so global models need their own guard.
        Index(
            "models_one_active_global",
            text("(true)"),
            unique=True,
            postgresql_where=text("is_active AND user_id IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID, primary_key=True, server_default=func.gen_random_uuid()
    )
    # NULL = a global model.
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[ModelStatus] = mapped_column(
        _pg_enum(ModelStatus, "model_status"), server_default=ModelStatus.QUEUED.value
    )
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    progress: Mapped[float | None] = mapped_column(REAL)
    progress_message: Mapped[str | None] = mapped_column(Text)
    # Set by the API, checked by the worker between CV folds.
    cancel_requested: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    # User-safe message; the stack trace goes to the logs.
    error: Mapped[str | None] = mapped_column(Text)
    algorithm: Mapped[str] = mapped_column(Text)
    feature_schema_version: Mapped[int] = mapped_column(Integer)
    hyperparams: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    metrics: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    training_set: Mapped[list[int]] = mapped_column(JSONB)
    library_versions: Mapped[dict[str, str] | None] = mapped_column(JSONB)
    # Never selected by list queries.
    artifact: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    artifact_sha256: Mapped[str | None] = mapped_column(Text)
    artifact_format: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created_at()
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# --- Ingestion (see 04, Ingestion) --------------------------------------------------------


class IngestionKind(enum.StrEnum):
    SYNC_CATALOG = "sync_catalog"
    IMPORT_RACE = "import_race"
    BACKFILL_CATEGORIES = "backfill_categories"


class RunStatus(enum.StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


class IngestionRun(Base):
    """A LiveTrail ingestion job and its outcome. Also the queue the worker claims from."""

    __tablename__ = "ingestion_runs"
    __table_args__ = (
        Index("ingestion_runs_queue", "created_at", postgresql_where=text("status = 'queued'")),
        # At most one ingestion job at a time, across every worker: they share LiveTrail.
        Index(
            "ingestion_runs_one_running",
            text("(true)"),
            unique=True,
            postgresql_where=text("status = 'running'"),
        ),
        # The same job is never queued twice (e.g. a race found by two catalog syncs).
        Index(
            "ingestion_runs_one_inflight",
            "kind",
            "params",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
        Index("ingestion_runs_created", text("created_at DESC")),
        # Per-user daily import limit.
        Index("ingestion_runs_user_created", "created_by", "created_at"),
    )

    id: Mapped[int] = _identity_pk()
    kind: Mapped[IngestionKind] = mapped_column(_pg_enum(IngestionKind, "ingestion_kind"))
    params: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    status: Mapped[RunStatus] = mapped_column(
        _pg_enum(RunStatus, "ingestion_status"), server_default=RunStatus.QUEUED.value
    )
    progress: Mapped[float | None] = mapped_column(REAL)
    message: Mapped[str | None] = mapped_column(Text)
    counters: Mapped[dict[str, int]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    # Non-fatal problems (a race that failed to parse, a bib LiveTrail refused), capped.
    errors: Mapped[list[str]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    # Why the run failed; user-safe, the stack trace goes to the logs.
    error: Mapped[str | None] = mapped_column(Text)
    # What the run produced, e.g. {"race_id": 12} for an import.
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # Where a long job resumes after a restart (a backfill's last bib).
    state: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    cancel_requested: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    attempts: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    # NULL for runs the worker scheduled itself.
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = _created_at()
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Written with progress; a running job without one for a while was abandoned.
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
