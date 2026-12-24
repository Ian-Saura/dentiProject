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


engine = create_engine(_postgres_url(settings.sync_database_url), pool_pre_ping=True)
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
