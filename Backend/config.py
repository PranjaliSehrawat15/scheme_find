"""Application configuration — single source of truth for all settings.

Loads from environment variables (and a local .env file for development via
python-dotenv / pydantic-settings). NO secret is ever hardcoded here; only
variable NAMES and safe non-secret defaults appear in code.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = Path(__file__).parent / ".env"
_PLACEHOLDER_PREFIXES = ("placeholder_", "your_")


def is_placeholder_value(value: str | None) -> bool:
    """Return True when a secret/config value is empty or an example placeholder."""
    if not value:
        return True
    normalized = value.strip().lower()
    return not normalized or normalized.startswith(_PLACEHOLDER_PREFIXES)


class Settings(BaseSettings):
    """Typed application settings, populated from the environment."""

    model_config = SettingsConfigDict(
        env_file=str(_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",  # ignore unrelated env vars in the process
        case_sensitive=False,
        str_strip_whitespace=True,
    )

    # --- Core app ---
    app_name: str = "SchemeFind"
    environment: str = Field(default="development")  # development | production
    debug: bool = Field(default=False)

    # --- CORS: explicit allowlist, NEVER "*" ---
    # Comma-separated list in the env var, e.g. "http://localhost:3000,https://app.example.com"
    allowed_origins: str = Field(default="http://localhost:3000,https://schemefind.vercel.app")

    # --- Rate limiting ---
    rate_limit: str = Field(default="20/minute")
    # If set, slowapi uses Redis as the storage backend; otherwise in-memory.
    redis_url: str | None = Field(default=None)

    # --- LLM (Groq) — optional; the system degrades gracefully without it ---
    groq_api_key: str | None = Field(default=None)
    groq_model: str = Field(default="openai/gpt-oss-120b")
    groq_fallback_model: str = Field(default="openai/gpt-oss-20b")
    groq_timeout_seconds: float = Field(default=10.0)
    llm_enabled: bool = Field(default=True)

    # --- Observability ---
    sentry_dsn: str | None = Field(default=None)
    log_level: str = Field(default="INFO")
    log_json: bool = Field(default=True)

    # --- Request state cache (request_id -> profile) for /api/draft ---
    request_cache_ttl_seconds: int = Field(default=1800)  # 30 minutes
    request_cache_max_size: int = Field(default=1000)

    # --- Supabase & OCR (must be set via Backend/.env or platform env vars) ---
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""
    ocr_space_api_key: str = ""
    internal_api_secret: str = ""

    @field_validator("supabase_url")
    @classmethod
    def _normalize_supabase_url(cls, v: str) -> str:
        """Strip whitespace and trailing slashes from SUPABASE_URL."""
        return v.strip().rstrip("/")

    @model_validator(mode="after")
    def _validate_production_secrets(self) -> Settings:
        """Fail fast on startup if production runs with weak, missing, or local config."""
        if not self.is_production:
            return self
        invalid: set[str] = set()
        if self.debug:
            invalid.add("DEBUG")
        required = {
            "SUPABASE_URL": self.supabase_url,
            "SUPABASE_SERVICE_ROLE_KEY": self.supabase_service_role_key,
            "INTERNAL_API_SECRET": self.internal_api_secret,
        }
        for key, value in required.items():
            if is_placeholder_value(value):
                invalid.add(key)
        if self.internal_api_secret and len(self.internal_api_secret) < 16:
            invalid.add("INTERNAL_API_SECRET")
        if self.supabase_url:
            parsed = urlparse(self.supabase_url)
            if parsed.scheme != "https" or not parsed.netloc:
                invalid.add("SUPABASE_URL")
        if self.supabase_jwt_secret and is_placeholder_value(self.supabase_jwt_secret):
            invalid.add("SUPABASE_JWT_SECRET")
        origins = self.cors_origins
        if not origins or any(
            (parsed_origin := urlparse(origin)).scheme not in ("https", "http")
            or not parsed_origin.netloc
            or parsed_origin.hostname in ("localhost", "127.0.0.1", "0.0.0.0", "::1")
            for origin in origins
        ):
            invalid.add("ALLOWED_ORIGINS")
        if invalid:
            raise ValueError(
                f"Invalid or missing production settings: {', '.join(sorted(invalid))}"
            )
        return self

    @field_validator("allowed_origins")
    @classmethod
    def _reject_wildcard_origin(cls, v: str) -> str:
        """A literal '*' CORS allowlist is forbidden by the security policy."""
        origins = [o.strip() for o in v.split(",") if o.strip()]
        if "*" in origins:
            raise ValueError("ALLOWED_ORIGINS must not be '*' — use an explicit allowlist")
        return v

    @property
    def cors_origins(self) -> list[str]:
        """Parsed list of allowed CORS origins."""
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.environment.strip().lower() == "production"

    @property
    def llm_active(self) -> bool:
        """LLM polish is used only when explicitly enabled AND a real key is present."""
        return bool(self.llm_enabled and not is_placeholder_value(self.groq_api_key))


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the cached Settings instance."""
    return Settings()
