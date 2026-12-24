from functools import lru_cache
from typing import Any, Dict, Optional

from pydantic import Field
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = Field(default="denti-backend")
    api_prefix: str = Field(default="/v1")

    database_url: str = Field(
        default="postgresql+asyncpg://user:password@localhost:5432/consultorio_db",
        alias="DATABASE_URL",
    )
    sync_database_url: str = Field(
        default="postgresql://user:password@localhost:5432/consultorio_db",
        alias="SYNC_DATABASE_URL",
    )

    jwt_secret_key: str = Field(default="super-secret-key", alias="JWT_SECRET_KEY")
    jwt_algorithm: str = Field(default="HS256")
    access_token_expire_minutes: int = Field(default=60)

    # Google OAuth - MUST be set via environment variables
    google_client_id: str = Field(
        default="",  # Set via GOOGLE_CLIENT_ID env var
        alias="GOOGLE_CLIENT_ID"
    )
    google_client_secret: str = Field(
        default="",  # Set via GOOGLE_CLIENT_SECRET env var
        alias="GOOGLE_CLIENT_SECRET"
    )
    google_redirect_uri: str = Field(
        default="http://localhost:8000/v1/auth/google/callback",
        alias="GOOGLE_REDIRECT_URI"
    )

    enable_gzip: bool = Field(default=True)

    log_level: str = Field(default="INFO")

    cors_origins: Optional[str] = Field(default="*", alias="CORS_ORIGINS")

    # Twilio Configuration
    twilio_account_sid: str = Field(
        default="",  # Set via TWILIO_ACCOUNT_SID env var
        alias="TWILIO_ACCOUNT_SID"
    )
    twilio_auth_token: str = Field(
        default="",  # Set via TWILIO_AUTH_TOKEN env var
        alias="TWILIO_AUTH_TOKEN"
    )
    twilio_whatsapp_from: str = Field(
        default="whatsapp:+14155238886",  # Twilio Sandbox WhatsApp number
        alias="TWILIO_WHATSAPP_FROM"
    )
    twilio_sms_from: str = Field(
        default="",  # Set via TWILIO_SMS_FROM env var (optional)
        alias="TWILIO_SMS_FROM"
    )

    # Email (SMTP). Si SMTP_HOST está vacío no se envía nada: solo se registra en el log.
    smtp_host: str = Field(default="", alias="SMTP_HOST")
    smtp_port: int = Field(default=587, alias="SMTP_PORT")
    smtp_user: str = Field(default="", alias="SMTP_USER")
    smtp_password: str = Field(default="", alias="SMTP_PASSWORD")
    smtp_use_tls: bool = Field(default=True, alias="SMTP_USE_TLS")
    email_from: str = Field(default="Manny <info@manny.com.ar>", alias="EMAIL_FROM")
    email_reply_to: str = Field(default="soporte@manny.com.ar", alias="EMAIL_REPLY_TO")
    # Opcional (desarrollo): carpeta donde se guarda una copia .eml de cada correo.
    email_outbox_dir: str = Field(default="", alias="EMAIL_OUTBOX_DIR")

    # URL pública del frontend, para los links de los correos.
    frontend_url: str = Field(default="https://www.manny.com.ar", alias="FRONTEND_URL")

    # Suscripción: importes por defecto del comprobante de pago.
    plan_premium_precio_ars: float = Field(default=39999, alias="PLAN_PREMIUM_PRECIO_ARS")
    plan_premium_precio_usd: float = Field(default=30, alias="PLAN_PREMIUM_PRECIO_USD")
    # Datos del emisor que se imprimen en el comprobante (opcionales).
    empresa_razon_social: str = Field(default="", alias="EMPRESA_RAZON_SOCIAL")
    empresa_cuit: str = Field(default="", alias="EMPRESA_CUIT")

    class Config:
        env_file = ".env"
        case_sensitive = False
        extra = "ignore"

    def cors_origin_list(self) -> list[str]:
        if not self.cors_origins:
            return []
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def to_dict(self) -> Dict[str, Any]:
        return self.model_dump()


@lru_cache
def get_settings() -> Settings:
    return Settings()
