import os

# Tiene que ir antes de importar la app. Parte del código abre su propia conexión con
# SessionLocal (auditoría, envío de recibos, job de recordatorios) y sin esto esa conexión
# apuntaba a la base configurada en .env: los tests llegaban a escribir en una base real.
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["SYNC_DATABASE_URL"] = "sqlite:///:memory:"

import pytest  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.session import get_db  # noqa: E402
import app.models  # noqa: E402,F401 — register all tables for create_all

settings = get_settings()

# Use in-memory SQLite for tests
test_engine = create_engine("sqlite:///:memory:", echo=False)
TestSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(scope="session")
def db_engine():
    Base.metadata.create_all(bind=test_engine)
    yield test_engine
    Base.metadata.drop_all(bind=test_engine)


@pytest.fixture(autouse=True)
def _auditoria_sin_base_real(monkeypatch):
    """El middleware de auditoría abre su propia conexión con SessionLocal, o sea contra la base
    configurada en .env y no contra la base en memoria de los tests: cada pedido de un test
    dejaba un registro en esa base (o se quedaba colgado si no respondía)."""
    from app.middleware.audit import AuditMiddleware

    monkeypatch.setattr(AuditMiddleware, "_create_audit_log_sync", lambda self, *args, **kwargs: None)


@pytest.fixture(scope="function")
def db(db_engine):
    connection = db_engine.connect()
    transaction = connection.begin()
    session = TestSessionLocal(bind=connection)

    yield session

    session.close()
    transaction.rollback()
    connection.close()
