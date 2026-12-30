from __future__ import annotations

from typing import Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

settings = get_settings()


def _postgres_url(url: str) -> str:
    """SQLAlchemy reciente usa el driver psycopg (v3) para postgresql://.
    El proyecto instala psycopg2, así que la URL tiene que nombrarlo."""
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg2://" + url[len(prefix):]
    return url


def _pool_options(url: str) -> dict:
    """Los handlers síncronos corren en un threadpool de hasta 40 hilos y cada uno usa una
    conexión: con el pool por defecto (5 + 10) se quedaban esperando. SQLite (tests) no acepta
    estas opciones."""
    if url.startswith("sqlite"):
        return {}
    # Sin connect_timeout, si la base no responde cada pedido queda colgado para siempre
    return {"pool_size": 10, "max_overflow": 20, "connect_args": {"connect_timeout": 10}}


engine = create_engine(
    _postgres_url(settings.sync_database_url),
    pool_pre_ping=True,
    **_pool_options(settings.sync_database_url),
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_sync_engine():
    """Get synchronous SQLAlchemy engine"""
    return engine


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
