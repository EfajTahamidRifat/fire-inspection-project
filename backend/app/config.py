from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All runtime configuration comes from environment variables (.env on the VPS)."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Fire Inspection System"
    environment: str = "development"  # development | staging | production

    database_url: str = "postgresql+psycopg://app:app@localhost:5432/app"
    redis_url: str = "redis://localhost:6379/0"

    # Auth
    jwt_secret: str = "change-me"
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 30
    login_max_failures: int = 5
    login_lock_minutes: int = 15
    cookie_secure: bool = True

    # Object storage (RustFS on the VPS, or any S3-compatible service)
    s3_endpoint_url: str = "http://storage:9000"
    s3_public_endpoint_url: str | None = None  # URL the browser uses, e.g. https://files.example.com
    s3_access_key: str = "minio"
    s3_secret_key: str = "minio-secret"
    s3_bucket: str = "inspections"
    s3_region: str = "us-east-1"
    signed_url_seconds: int = 300
    max_upload_mb: int = 25

    # AI (any OpenAI-compatible provider)
    ai_provider: str = "deepseek"  # deepseek | fake
    ai_base_url: str = "https://api.deepseek.com"
    ai_api_key: str = ""
    ai_model: str = "deepseek-flash"
    ai_timeout_seconds: int = 120
    whisper_model: str = "small"
    run_jobs_inline: bool = False  # tests/dev only: run background jobs immediately, no Redis

    # Platform admin (you) — the owner can switch this off in settings
    platform_admin_enabled: bool = True

    cors_origins: str = ""  # comma-separated

    # Public address of the web app, used in emailed links (e.g. https://inspections.client.com)
    public_app_url: str = "http://localhost:5173"

    # Email (SMTP). If smtp_host is empty, emails are saved to storage under outbox/ instead.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_starttls: bool = True
    smtp_from: str = ""  # e.g. "Acme Fire Protection <quotes@acmefire.com>"

    # Links in quote emails stay valid this many days after the quote expires
    quote_link_grace_days: int = 30

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
