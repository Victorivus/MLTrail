from enum import StrEnum
from typing import Literal

from pydantic import PostgresDsn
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
