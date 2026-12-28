"""Settings, read once from the environment and the repo's .env file.

Everything the app needs from outside is declared here, so a missing or malformed value fails at
start-up with a clear message instead of somewhere in a request.
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

REPO_ROOT = Path(__file__).resolve().parents[4]

OWNER_ROLE = "tandaza_owner"
APP_ROLE = "tandaza_app"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TANDAZA_", env_file=REPO_ROOT / ".env", extra="ignore")

    environment: Literal["dev", "test", "prod"] = "dev"

    db_host: str = "127.0.0.1"
    db_port: int = 5440
    db_name: str = "tandaza"
    db_app_password: SecretStr
    db_owner_password: SecretStr

    secret_key: SecretStr = Field(min_length=32)
    # Access tokens are short-lived and never stored; a sign-in is kept alive by its refresh token.
    access_token_minutes: int = Field(default=15, gt=0)
    refresh_token_days: int = Field(default=30, gt=0)
    # Send the refresh cookie over HTTPS only. Off for local http; must be on wherever it is hosted.
    cookie_secure: bool = False

    def _url(self, role: str, password: SecretStr) -> URL:
        return URL.create(
            "postgresql+psycopg",
            username=role,
            password=password.get_secret_value(),
            host=self.db_host,
            port=self.db_port,
            database=self.db_name,
        )

    @property
    def app_database_url(self) -> URL:
        """What the API connects as: no ownership, row-level security applies."""
        return self._url(APP_ROLE, self.db_app_password)

    @property
    def owner_database_url(self) -> URL:
        """What migrations connect as."""
        return self._url(OWNER_ROLE, self.db_owner_password)


@lru_cache
def get_settings() -> Settings:
    return Settings()  # required fields come from the environment and .env
