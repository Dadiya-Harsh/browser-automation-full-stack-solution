"""Application settings, read once from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    db_driver: str = Field(min_length=1)
    db_host: str = Field(min_length=1)
    db_port: int = Field(ge=1, le=65535)
    db_user: str = Field(min_length=1)
    db_password: SecretStr
    db_name: str = Field(min_length=1)

    log_level: str = "INFO"

    # Empty is allowed so the app and /health start; auth refuses to run while it is empty.
    jwt_secret: SecretStr = SecretStr("")
    jwt_expire_minutes: int = Field(default=720, ge=1)
    # Browsers drop Secure cookies on plain http, so this stays off for localhost.
    cookie_secure: bool = False
    # The demo account has a public password, so it is created only when this is turned on.
    seed_demo_user: bool = False

    # Empty is allowed so the app boots without keys; llm.py and crypto.py refuse to run if empty.
    groq_api_key: SecretStr = SecretStr("")
    groq_model: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    gemini_api_key: SecretStr = SecretStr("")
    gemini_model: str = ""
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    fernet_key: SecretStr = SecretStr("")

    # Uploaded documents live here; in Compose this is the shared `artifacts` volume.
    artifacts_dir: Path = Path("/data/artifacts")

    @property
    def database_url(self) -> URL:
        """Build the URL from parts so characters like `@` or `:` in the password stay safe.

        Pass this object straight to SQLAlchemy. Don't turn it into a string and parse it again.
        """
        return URL.create(
            drivername=self.db_driver,
            username=self.db_user,
            password=self.db_password.get_secret_value(),
            host=self.db_host,
            port=self.db_port,
            database=self.db_name,
        )


def load_settings() -> Settings:
    # Required fields come from the environment, which mypy can't see.
    return Settings()  # type: ignore[call-arg]


@lru_cache
def get_settings() -> Settings:
    return load_settings()
