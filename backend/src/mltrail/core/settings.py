from enum import StrEnum
from pathlib import Path
from typing import Literal

from pydantic import Field, HttpUrl, PostgresDsn, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Environment(StrEnum):
    DEV = "dev"
    TEST = "test"
    PROD = "prod"


class Settings(BaseSettings):
    """Process configuration, read from the environment once at start-up.

    Construct it in entrypoints and pass it down; never read it at import time.
    """

    model_config = SettingsConfigDict(env_prefix="MLTRAIL_", frozen=True)

    environment: Environment = Environment.DEV
    database_url: PostgresDsn
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    # JSON logs for collection in prod; readable console logs elsewhere.
    log_json: bool = False
    # Keys session-id hashes and CSRF tokens; rotating it logs everyone out.
    session_secret: SecretStr = Field(min_length=32)
    # Secure cookies need HTTPS. Only plain-http local development turns this off.
    cookie_secure: bool = True
    # Terrain tiles (~26 MB each) are downloaded once and kept here.
    dem_cache_dir: Path = Path("/var/cache/mltrail/dem")
    # LiveTrail ingestion (docs/refactor/04-data.md, Ingestion). The User-Agent names the app
    # and this URL so LiveTrail's operators can reach us.
    livetrail_contact_url: HttpUrl = HttpUrl("https://github.com/Victorivus/MLTrail")
    # One limiter shared by every ingestion job of a worker process.
    livetrail_requests_per_second: float = Field(default=1.0, gt=0, le=10)
    livetrail_timeout_seconds: float = Field(default=20.0, gt=0, le=120)
    # The worker enqueues a catalog sync when none ran in the last 24 h.
    ingestion_daily_sync: bool = True

    @property
    def session_cookie(self) -> str:
        # The __Host- prefix makes browsers enforce Secure, Path=/ and no Domain.
        return "__Host-session" if self.cookie_secure else "mltrail_session"
