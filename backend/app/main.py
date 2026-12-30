from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.routes import router as health_router
from app.api.v1.routes_auth import router as auth_router
from app.api.v1.routes_admin import router as admin_router
from app.api.v1.routes_pacientes import router as pacientes_router
from app.api.v1.routes_consultas import router as consultas_router
from app.api.v1.routes_gastos import router as gastos_router
from app.api.v1.routes_equipos import router as equipos_router
from app.api.v1.routes_compras import router as compras_router
from app.api.v1.routes_prestaciones_usuario import router as prestaciones_usuario_router
from app.api.v1.routes_config import router as config_router
from app.api.v1.routes_configuracion import router as configuracion_router
from app.api.v1.routes_prestaciones import router as prestaciones_router
from app.api.v1.routes_insumos import router as insumos_router
from app.api.v1.routes_analytics import router as analytics_new_router
from app.api.v1.routes_costos import router as costos_router
from app.api.v1.routes_consultas_utils import router as consultas_utils_router
from app.api.v1.routes_calculadora import router as calculadora_router
from app.api.v1.routes_import import router as import_router
from app.api.v1.routes_precios import router as precios_router
from app.api.v1.routes_turnos import router as turnos_router
from app.api.v1.routes_recordatorios import router as recordatorios_router
from app.api.v1.routes_presupuestos import router as presupuestos_router
from app.api.v1.routes_pagos import router as pagos_router
from app.core.config import get_settings
from app.core.logging import RequestIdMiddleware
from app.middleware.audit import AuditMiddleware

settings = get_settings()

# La documentación interactiva describe la API completa: en producción no se publica
publicar_docs = not settings.es_produccion()
app = FastAPI(
    title=settings.app_name,
    openapi_url=f"{settings.api_prefix}/openapi.json" if publicar_docs else None,
    docs_url=f"{settings.api_prefix}/docs" if publicar_docs else None,
    redoc_url=None,
)

# Middleware (order matters - last added = first executed)
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(RequestIdMiddleware)
app.add_middleware(AuditMiddleware)  # Audit middleware for tracking

# CORS middleware. Con "*" no se aceptan credenciales: si no, cualquier sitio podría usarlas.
cors_origins = settings.cors_origin_list()
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials="*" not in cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Routers
app.include_router(health_router, prefix=settings.api_prefix)
app.include_router(auth_router, prefix=settings.api_prefix)
app.include_router(admin_router, prefix=settings.api_prefix)
app.include_router(pacientes_router, prefix=settings.api_prefix)
app.include_router(consultas_router, prefix=settings.api_prefix)
app.include_router(gastos_router, prefix=settings.api_prefix)
app.include_router(equipos_router, prefix=settings.api_prefix)
app.include_router(compras_router, prefix=settings.api_prefix)
app.include_router(prestaciones_usuario_router, prefix=settings.api_prefix)
app.include_router(config_router, prefix=settings.api_prefix)
app.include_router(configuracion_router, prefix=settings.api_prefix)
app.include_router(prestaciones_router, prefix=settings.api_prefix)
app.include_router(insumos_router, prefix=settings.api_prefix)
app.include_router(analytics_new_router, prefix=settings.api_prefix)
app.include_router(costos_router, prefix=settings.api_prefix)
app.include_router(consultas_utils_router, prefix=settings.api_prefix)
app.include_router(calculadora_router, prefix=settings.api_prefix)
app.include_router(import_router, prefix=settings.api_prefix)
app.include_router(precios_router, prefix=settings.api_prefix)
app.include_router(turnos_router, prefix=settings.api_prefix)
app.include_router(recordatorios_router, prefix=settings.api_prefix)
app.include_router(presupuestos_router, prefix=settings.api_prefix)
app.include_router(pagos_router, prefix=settings.api_prefix)


@app.on_event("startup")
def startup_event():
    # Create tables if not exist
    from app.db.base import Base
    from app.db.session import engine, SessionLocal
    Base.metadata.create_all(bind=engine)

    # No hay migraciones: en una base que ya existe, create_all no agrega columnas ni índices
    # a las tablas viejas, así que se agregan acá. Todo es idempotente (IF NOT EXISTS).
    from sqlalchemy import text

    # Columnas que el código ya usa. Si alguna no se puede crear, la app no debe arrancar:
    # quedaría andando con consultas que fallan (por ejemplo, el login), y así el deploy
    # detecta el problema y vuelve a la versión anterior.
    columnas = [
        "ALTER TABLE consultas ADD COLUMN IF NOT EXISTS presupuesto_id INTEGER "
        "REFERENCES presupuestos(id) ON DELETE SET NULL",
        "ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS nombre_profesional VARCHAR(200)",
        "ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS matricula_profesional VARCHAR(80)",
        "ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS tratamientos_previos JSON",
        "ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS reset_password_token VARCHAR(6)",
        "ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS reset_password_expires TIMESTAMP",
        "ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS reset_password_attempts INTEGER NOT NULL DEFAULT 0",
    ]
    # Índices: solo aceleran. Si uno falla se avisa y la app sigue.
    indices = [
        "CREATE INDEX IF NOT EXISTS idx_consultas_fecha_usuario ON consultas (usuario_id, fecha_consulta)",
        "CREATE INDEX IF NOT EXISTS idx_consultas_paciente ON consultas (paciente_id)",
        "CREATE INDEX IF NOT EXISTS idx_consultas_presupuesto ON consultas (presupuesto_id)",
        "CREATE INDEX IF NOT EXISTS idx_pagos_usuario ON pagos (usuario_id)",
        "CREATE INDEX IF NOT EXISTS idx_pagos_paciente ON pagos (paciente_id)",
        "CREATE INDEX IF NOT EXISTS idx_pagos_consulta ON pagos (consulta_id)",
        "CREATE INDEX IF NOT EXISTS idx_pagos_presupuesto ON pagos (presupuesto_id)",
        "CREATE INDEX IF NOT EXISTS idx_presupuestos_usuario ON presupuestos (usuario_id)",
        "CREATE INDEX IF NOT EXISTS idx_presupuestos_paciente ON presupuestos (paciente_id)",
        "CREATE INDEX IF NOT EXISTS idx_presupuestos_consulta ON presupuestos (consulta_id)",
        "CREATE INDEX IF NOT EXISTS idx_presupuesto_items_presupuesto ON presupuesto_items (presupuesto_id)",
    ]
    # SQLite (tests) no acepta ADD COLUMN IF NOT EXISTS y arma las tablas completas con create_all
    if engine.dialect.name == "postgresql":
        with engine.begin() as conn:
            for sentencia in columnas:
                conn.execute(text(sentencia))
        for sentencia in indices:
            try:
                with engine.begin() as conn:
                    conn.execute(text(sentencia))
            except Exception as e:
                print(f"⚠️ Warning: no se pudo crear un índice ({sentencia}): {e}")

    # Initialize roles and permissions
    from app.services.role_service import RoleService
    db = SessionLocal()
    try:
        RoleService.initialize_roles_and_permissions(db)
    except Exception as e:
        print(f"⚠️ Warning: Could not initialize roles: {e}")
    finally:
        db.close()
