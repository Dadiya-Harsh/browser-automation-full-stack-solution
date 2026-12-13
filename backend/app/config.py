"""Application settings, read once from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL

# The .env.example value. A seeded admin with it must never reach a public (HTTPS-only) deployment.
PLACEHOLDER_SEED_PASSWORD = "change-me-demo-password"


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
    # Origin the dashboard is served from (e.g. http://localhost:8080). Empty means "same host as
    # the request", which suits the nginx setup where the dashboard proxies /api.
    dashboard_origin: str = ""
    # "Connect extension" code exchange: failed attempts allowed per client in the window.
    connect_exchange_attempt_limit: int = Field(default=10, ge=1)
    connect_exchange_window_seconds: float = Field(default=60.0, gt=0)
    # The demo account is created only when this is turned on, from the two values below. Either
    # one empty means no account is created (an error is logged); there is no built-in default.
    seed_demo_user: bool = False
    seed_user_email: str = ""
    seed_user_password: SecretStr = SecretStr("")
    # Credential of the mock portal, used by the demo workflow seed and by the portal container.
    portal_username: str = ""
    portal_password: SecretStr = SecretStr("")
    # Public sandbox sites used by the sandbox workflows. Empty means that workflow is not seeded.
    saucedemo_password: SecretStr = SecretStr("")
    juiceshop_email: str = ""
    juiceshop_password: SecretStr = SecretStr("")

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

    # Production build of the extension, zipped for GET /extension/package. The backend image
    # builds it into this path (outside /app, which Compose mounts over in development).
    extension_dist_dir: Path = Path("/opt/extension-dist")

    # Worker tuning. Defaults suit one worker; Compose does not pass these through yet.
    worker_concurrency: int = Field(default=2, ge=1, le=16)
    worker_poll_interval_seconds: float = Field(default=2.0, gt=0)
    worker_heartbeat_interval_seconds: float = Field(default=5.0, gt=0)
    # /health reports the worker as down past this age, and other workers' runs are recovered.
    worker_stale_after_seconds: float = Field(default=30.0, gt=0)
    worker_shutdown_grace_seconds: float = Field(default=30.0, gt=0)
    schedule_resync_interval_seconds: float = Field(default=60.0, gt=0)

    # Step execution. A step's own `timeout_ms` wins; the default covers a missing or zero value.
    action_default_timeout_ms: int = Field(default=8000, ge=1)
    # How long the generic popup closer waits for a close control to work.
    modal_dismiss_timeout_ms: int = Field(default=1500, ge=1)
    # With a saved session loaded, each login step waits this long for its field before it is
    # skipped as "already logged in".
    session_login_probe_timeout_ms: int = Field(default=1500, ge=1)
    # Default and hard cap for pages a `paginate` step walks, whatever its own max_pages says.
    paginate_max_pages: int = Field(default=10, ge=1, le=1000)

    # Run guards, checked in engine/guards.py. A heal is one AI attempt.
    max_ai_attempts_per_step: int = Field(default=2, ge=0)
    max_ai_attempts_per_run: int = Field(default=5, ge=0)
    # Runs in a row in which the same step fails before the workflow is disabled and flagged.
    breaker_failures_in_a_row: int = Field(default=3, ge=1)
    max_steps_per_run: int = Field(default=200, ge=1)
    max_run_minutes: float = Field(default=10.0, gt=0)

    # An AI answer below this confidence is thrown away, whatever the model picked.
    heal_min_confidence: float = Field(default=0.6, ge=0, le=1)

    # DOM pruner (what the healer sends to the LLM). Tokens are estimated as characters / 4.
    pruner_token_budget: int = Field(default=2500, ge=100)
    # Visible text and labels are cut to this many characters per element.
    pruner_max_text_chars: int = Field(default=60, ge=10)
    # Hard cap on one rendered line, so a long attribute can't eat the budget.
    pruner_max_line_chars: int = Field(default=240, ge=40)

    # Human takeover (live view). When off, a run that needs a human fails instead of pausing.
    takeover_enabled: bool = True
    # An unanswered pause fails the run after this long; starting a takeover restarts the clock.
    takeover_timeout_minutes: float = Field(default=15.0, gt=0)
    takeover_poll_interval_seconds: float = Field(default=1.0, gt=0)
    # Live-view tickets are signed with the JWT secret and are not single-use.
    live_ticket_ttl_seconds: int = Field(default=300, ge=1)
    # Virtual display the headed browser draws on. Only the worker container runs Xvfb.
    display: str = ":99"
    display_width: int = Field(default=1280, ge=320)
    display_height: int = Field(default=800, ge=240)
    # Where nginx finds the two noVNC servers (read-write, view-only). Never published to the host.
    novnc_host: str = "worker"
    novnc_port: int = Field(default=6080, ge=1, le=65535)
    novnc_view_port: int = Field(default=6081, ge=1, le=65535)
    # Where the noVNC servers in the worker re-check each connection's live ticket.
    novnc_auth_url: str = "http://backend:8000/api/internal/vnc-auth"

    @model_validator(mode="after")
    def _refuse_placeholder_seed_password(self) -> "Settings":
        # cookie_secure marks a public HTTPS deployment; local dev keeps the placeholder working.
        if self.cookie_secure and self.seed_demo_user:
            password = self.seed_user_password.get_secret_value()
            if not password or password == PLACEHOLDER_SEED_PASSWORD:
                raise ValueError(
                    "SEED_DEMO_USER=true with COOKIE_SECURE=true needs your own strong "
                    "SEED_USER_PASSWORD (not empty, not the .env.example placeholder)"
                )
        return self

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
