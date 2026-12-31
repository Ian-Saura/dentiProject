"""Cuentas: reset de contraseña, perfil, login, cuentas desactivadas, admin y analytics.

Usa su propia base SQLite en memoria. `consultas.dientes_tratados` es un ARRAY de
PostgreSQL: acá se compila como JSON solo para poder crear la tabla.
"""
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import ARRAY, create_engine, event, insert
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import config
from app.core.tiempo import hoy_argentina
from app.core.security import create_access_token, get_password_hash, login_limiter, verify_password
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models import ReciboSuscripcion, Usuario
from app.models.consultas import Consulta
from app.models.pacientes import Paciente
from app.models.pagos import Pago
from app.models.prestaciones import Prestacion
from app.models.prestaciones_usuario import PrestacionUsuario
from app.models.roles import RoleType
from app.schemas.auth import GoogleUserInfo
from app.services import correos
from app.services import recibos as recibos_module
from app.services.analytics import AnalyticsService
from app.services.google_auth import GoogleAuthService
from app.services.password_reset import PasswordResetService
from app.services.role_service import RoleService

CLAVE = "Clave1234"
CLAVE_NUEVA = "Nueva5678"


@compiles(ARRAY, "sqlite")
def _array_en_sqlite(element, compiler, **kw):
    return "JSON"


@pytest.fixture()
def engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def db(engine):
    session = sessionmaker(bind=engine, autocommit=False, autoflush=False)()
    RoleService.initialize_roles_and_permissions(session)
    yield session
    session.close()


@pytest.fixture()
def client(db):
    login_limiter.reiniciar()
    app.dependency_overrides[get_db] = lambda: db
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.pop(get_db, None)
    login_limiter.reiniciar()


@pytest.fixture()
def codigos(monkeypatch):
    enviados = []
    monkeypatch.setattr(correos, "enviar_codigo_reset", lambda **kwargs: enviados.append(kwargs))
    return enviados


def crear_usuario(db, username, rol=RoleType.user, **extra):
    datos = {
        "email": f"{username}@example.com",
        "password_hash": get_password_hash(CLAVE),
        "nombre": "Ana",
        "apellido": "Martínez",
        "especialidad": "odontologia",
        "plan": "premium",
        "activo": True,
        "provider": "local",
    }
    datos.update(extra)
    usuario = Usuario(
        username=username, role_id=RoleService.get_role_by_name(db, rol).id, **datos
    )
    db.add(usuario)
    db.commit()
    db.refresh(usuario)
    return usuario


def auth(usuario):
    return {"Authorization": f"Bearer {create_access_token(usuario.username)}"}


def login(client, username, password=CLAVE, **headers):
    return client.post(
        "/v1/auth/login", data={"username": username, "password": password}, headers=headers
    )


# ---------------------------------------------------------------------------
# Reset de contraseña
# ---------------------------------------------------------------------------

def pedir_codigo(client, email):
    response = client.post("/v1/auth/forgot-password", json={"email": email})
    assert response.status_code == 200
    return response.json()


def usar_codigo(client, email, codigo, password=CLAVE_NUEVA):
    return client.post(
        "/v1/auth/reset-password",
        json={"email": email, "reset_code": codigo, "new_password": password},
    )


def codigo_incorrecto(codigo):
    return "000000" if codigo != "000000" else "111111"


def vencer_espera(db, usuario):
    usuario.reset_password_expires -= timedelta(seconds=61)
    db.commit()


def test_reset_completo_con_mayusculas_y_espacios(client, db, codigos):
    usuario = crear_usuario(db, "ana", email="Ana.Martinez@example.com")
    pedir_codigo(client, "  ana.martinez@EXAMPLE.com ")
    assert codigos[0]["email"] == "Ana.Martinez@example.com"
    codigo = codigos[0]["codigo"]

    response = usar_codigo(client, "ANA.MARTINEZ@example.com", codigo)
    assert response.status_code == 200, response.text
    assert login(client, "ana", CLAVE).status_code == 401
    assert login(client, "ana", CLAVE_NUEVA).status_code == 200

    db.refresh(usuario)
    assert usuario.reset_password_token is None
    assert usuario.reset_password_expires is None
    assert usuario.reset_password_attempts == 0

    # El código es de un solo uso
    response = usar_codigo(client, usuario.email, codigo)
    assert response.status_code == 400
    assert response.json()["detail"] == "Código inválido o expirado"


def test_cinco_intentos_fallidos_invalidan_el_codigo(client, db, codigos):
    usuario = crear_usuario(db, "ana")
    pedir_codigo(client, usuario.email)
    codigo = codigos[0]["codigo"]
    for _ in range(5):
        response = usar_codigo(client, usuario.email, codigo_incorrecto(codigo))
        assert response.status_code == 400
        assert response.json()["detail"] == "Código inválido o expirado"
    assert usar_codigo(client, usuario.email, codigo).status_code == 400

    # Agotar los intentos no permite saltear la espera
    pedir_codigo(client, usuario.email)
    assert len(codigos) == 1

    vencer_espera(db, usuario)
    pedir_codigo(client, usuario.email)
    assert len(codigos) == 2
    assert usar_codigo(client, usuario.email, codigos[1]["codigo"]).status_code == 200


def test_cuatro_intentos_fallidos_no_invalidan(client, db, codigos):
    usuario = crear_usuario(db, "ana")
    pedir_codigo(client, usuario.email)
    codigo = codigos[0]["codigo"]
    for _ in range(4):
        usar_codigo(client, usuario.email, codigo_incorrecto(codigo))
    assert usar_codigo(client, usuario.email, codigo).status_code == 200


def test_espera_de_60_segundos_entre_codigos(client, db, codigos):
    usuario = crear_usuario(db, "ana")
    primera = pedir_codigo(client, usuario.email)
    segunda = pedir_codigo(client, usuario.email)
    inexistente = pedir_codigo(client, "nadie@example.com")
    assert primera == segunda == inexistente
    assert len(codigos) == 1
    # El primero sigue sirviendo
    assert usar_codigo(client, usuario.email, codigos[0]["codigo"]).status_code == 200


def test_codigo_vencido(client, db, codigos):
    usuario = crear_usuario(db, "ana")
    pedir_codigo(client, usuario.email)
    usuario.reset_password_expires = datetime.utcnow() - timedelta(seconds=1)
    db.commit()
    assert usar_codigo(client, usuario.email, codigos[0]["codigo"]).status_code == 400


def test_reset_del_admin_borra_el_codigo_pendiente(db):
    usuario = crear_usuario(db, "ana")
    codigo = PasswordResetService.create_reset_token(db, usuario.email)
    assert PasswordResetService.admin_reset_password(db, usuario.id, CLAVE_NUEVA)
    assert usuario.reset_password_expires is None
    assert not PasswordResetService.verify_reset_code(db, usuario.email, codigo)


# ---------------------------------------------------------------------------
# Perfil y contraseña
# ---------------------------------------------------------------------------

def test_actualizar_perfil(client, db):
    usuario = crear_usuario(db, "ana")
    response = client.patch(
        "/v1/auth/me",
        json={"nombre": "Anita", "apellido": "Pérez", "telefono": "1155550000", "especialidad": "dermatologia"},
        headers=auth(usuario),
    )
    assert response.status_code == 200, response.text
    data = response.json()
    assert (data["nombre"], data["apellido"]) == ("Anita", "Pérez")
    assert (data["telefono"], data["especialidad"]) == ("1155550000", "dermatologia")
    assert data["role_name"] == "user"
    assert data["email"] == "ana@example.com"


def test_cambiar_contrasena_en_cuenta_de_google(client, db):
    usuario = crear_usuario(db, "ana", password_hash=None, provider="google")
    response = client.post(
        "/v1/auth/me/change-password",
        json={"current_password": "x", "new_password": CLAVE_NUEVA},
        headers=auth(usuario),
    )
    assert response.status_code == 400
    assert "Google" in response.json()["detail"]


def test_contrasena_de_mas_de_72_bytes(client, db):
    usuario = crear_usuario(db, "ana")
    larga = "Aa1" + "ñ" * 40  # 43 caracteres, 83 bytes
    respuestas = [
        client.post(
            "/v1/auth/register",
            json={"email": "b@example.com", "password": larga, "nombre": "B", "especialidad": "odontologia"},
        ),
        client.post(
            "/v1/auth/me/change-password",
            json={"current_password": CLAVE, "new_password": larga},
            headers=auth(usuario),
        ),
        usar_codigo(client, usuario.email, "123456", larga),
    ]
    for response in respuestas:
        assert response.status_code == 422
        assert "demasiado larga" in response.json()["detail"][0]["msg"]
    # Y en el login una clave así es incorrecta, no un error del servidor
    assert login(client, "ana", larga).status_code == 401


# ---------------------------------------------------------------------------
# Login, registro y Google
# ---------------------------------------------------------------------------

def test_login_por_email_sin_distinguir_mayusculas(client, db):
    crear_usuario(db, "ana", email="Ana@example.com")
    for identificador in ("Ana@example.com", "ana@example.com", " ANA@EXAMPLE.COM ", "ana"):
        assert login(client, identificador).status_code == 200, identificador


def test_registro_con_email_existente_en_mayusculas(client, db):
    crear_usuario(db, "ana", email="Ana@example.com")
    response = client.post(
        "/v1/auth/register",
        json={"email": "ana@example.com", "password": CLAVE, "nombre": "B", "especialidad": "odontologia"},
    )
    assert response.status_code == 400


def test_limite_de_intentos_de_login(client, db):
    crear_usuario(db, "ana")
    ip = {"X-Real-IP": "10.0.0.1"}
    for _ in range(10):
        response = login(client, "ana", "Incorrecta1", **ip)
        assert response.status_code == 401
        assert isinstance(response.json()["detail"], str)
    response = login(client, "ana", CLAVE, **ip)
    assert response.status_code == 429
    assert isinstance(response.json()["detail"], str)
    # Otra IP u otro usuario no quedan bloqueados
    assert login(client, "ana", CLAVE, **{"X-Real-IP": "10.0.0.2"}).status_code == 200
    assert login(client, "otro", CLAVE, **ip).status_code == 401


def test_un_login_correcto_reinicia_el_contador(client, db):
    crear_usuario(db, "ana")
    for _ in range(3):
        for _ in range(9):
            assert login(client, "ana", "Incorrecta1").status_code == 401
        assert login(client, "ana").status_code == 200


def google(monkeypatch, email, verificado=True):
    info = GoogleUserInfo(
        google_id="g-1", email=email, nombre="Ana", apellido="M", email_verified=verificado
    )
    monkeypatch.setattr(GoogleAuthService, "verify_token", staticmethod(lambda token: info))


def test_google_invalida_la_contrasena_de_un_email_sin_verificar(client, db, monkeypatch):
    usuario = crear_usuario(db, "ana")
    google(monkeypatch, "ana@example.com")
    response = client.post("/v1/auth/google/token", json={"credential": "x"})
    assert response.status_code == 200, response.text
    assert response.json()["user"]["id"] == usuario.id
    db.refresh(usuario)
    assert usuario.password_hash is None
    assert usuario.email_verificado is True
    assert login(client, "ana").status_code == 401


def test_google_conserva_la_contrasena_de_un_email_verificado(client, db, monkeypatch):
    usuario = crear_usuario(db, "ana", email_verificado=True)
    google(monkeypatch, "ana@example.com")
    assert client.post("/v1/auth/google/token", json={"credential": "x"}).status_code == 200
    db.refresh(usuario)
    assert verify_password(CLAVE, usuario.password_hash)


def test_google_sin_email_verificado_no_vincula(client, db, monkeypatch):
    usuario = crear_usuario(db, "ana")
    google(monkeypatch, "ana@example.com", verificado=False)
    assert client.post("/v1/auth/google/token", json={"credential": "x"}).status_code == 400
    db.refresh(usuario)
    assert usuario.google_id is None
    assert usuario.password_hash


# ---------------------------------------------------------------------------
# Cuentas desactivadas
# ---------------------------------------------------------------------------

def test_cuenta_desactivada_solo_ve_sus_datos(client, db):
    usuario = crear_usuario(db, "ana", activo=False)
    response = login(client, "ana")
    assert response.status_code == 200
    assert response.json()["user"]["activo"] is False

    response = client.get("/v1/auth/me", headers=auth(usuario))
    assert response.status_code == 200
    assert response.json()["activo"] is False

    for metodo, ruta in (("get", "/v1/pacientes"), ("get", "/v1/analytics/kpis"), ("patch", "/v1/auth/me")):
        extra = {"json": {"nombre": "X"}} if metodo == "patch" else {}
        response = getattr(client, metodo)(ruta, headers=auth(usuario), **extra)
        assert response.status_code == 403, ruta
        assert response.json()["detail"] == {
            "error": "account_inactive",
            "message": "Tu cuenta está desactivada. Escribinos a soporte@manny.com.ar.",
        }


def test_admin_desactiva_y_el_usuario_pierde_acceso(client, db):
    admin = crear_usuario(db, "jefa", rol=RoleType.admin)
    usuario = crear_usuario(db, "ana")
    assert client.get("/v1/analytics/kpis", headers=auth(usuario)).status_code == 200
    response = client.patch(
        f"/v1/admin/users/{usuario.id}/status", json={"activo": False}, headers=auth(admin)
    )
    assert response.status_code == 200, response.text
    assert client.get("/v1/analytics/kpis", headers=auth(usuario)).status_code == 403


# ---------------------------------------------------------------------------
# Prueba gratuita vencida
# ---------------------------------------------------------------------------

def test_prueba_vencida_solo_deja_ver_la_cuenta(client, db):
    ayer = hoy_argentina() - timedelta(days=1)
    usuario = crear_usuario(db, "ana", plan="trial", fecha_vencimiento=ayer)

    # Puede entrar, ver sus datos, el estado del plan y sus comprobantes
    assert login(client, "ana").status_code == 200
    assert client.get("/v1/auth/me", headers=auth(usuario)).status_code == 200
    assert client.get("/v1/auth/me/recibos", headers=auth(usuario)).status_code == 200
    estado = client.get("/v1/auth/me/plan-status", headers=auth(usuario)).json()
    assert estado["trial_expirado"] is True and estado["puede_usar_app"] is False

    # Todo lo demás queda bloqueado, también cargar datos
    for metodo, ruta in (
        ("get", "/v1/pacientes"),
        ("get", "/v1/analytics/kpis"),
        ("get", "/v1/turnos"),
        ("post", "/v1/pacientes"),
    ):
        extra = {"json": {"nombre": "X", "apellido": "Y"}} if metodo == "post" else {}
        response = getattr(client, metodo)(ruta, headers=auth(usuario), **extra)
        assert response.status_code == 403, ruta
        detalle = response.json()["detail"]
        assert detalle["error"] == "trial_expired", ruta
        assert detalle["plan_status"]["trial_expirado"] is True
    assert db.query(Paciente).count() == 0


def test_prueba_en_su_ultimo_dia_sigue_funcionando(client, db):
    usuario = crear_usuario(db, "ana", plan="trial", fecha_vencimiento=hoy_argentina())
    assert client.get("/v1/analytics/kpis", headers=auth(usuario)).status_code == 200
    estado = client.get("/v1/auth/me/plan-status", headers=auth(usuario)).json()
    assert estado["dias_restantes"] == 0 and estado["puede_usar_app"] is True


def test_prueba_vencida_no_bloquea_a_quien_paga_ni_al_admin(client, db):
    ayer = hoy_argentina() - timedelta(days=1)
    premium = crear_usuario(db, "paga", plan="premium", fecha_vencimiento=ayer)
    admin = crear_usuario(db, "jefa", rol=RoleType.admin, plan="trial", fecha_vencimiento=ayer)
    sin_fecha = crear_usuario(db, "nueva", plan="trial", fecha_vencimiento=None)
    for usuario in (premium, admin, sin_fecha):
        assert client.get("/v1/analytics/kpis", headers=auth(usuario)).status_code == 200, usuario.username


def test_al_pasar_a_premium_recupera_el_acceso(client, db):
    admin = crear_usuario(db, "jefa", rol=RoleType.admin)
    usuario = crear_usuario(db, "ana", plan="trial", fecha_vencimiento=hoy_argentina() - timedelta(days=30))
    assert client.get("/v1/analytics/kpis", headers=auth(usuario)).status_code == 403
    response = client.post(
        f"/v1/admin/users/{usuario.id}/assign-plan", json={"plan": "premium"}, headers=auth(admin)
    )
    assert response.status_code == 200, response.text
    assert client.get("/v1/analytics/kpis", headers=auth(usuario)).status_code == 200


# ---------------------------------------------------------------------------
# Admin
# ---------------------------------------------------------------------------

def test_impersonar_devuelve_lo_mismo_que_el_login(client, db):
    admin = crear_usuario(db, "jefa", rol=RoleType.admin)
    usuario = crear_usuario(db, "ana")
    response = client.post(f"/v1/admin/users/{usuario.id}/impersonate", headers=auth(admin))
    assert response.status_code == 200, response.text
    data = response.json()
    assert set(data) == {"access_token", "token_type", "user"}
    assert data["user"] == login(client, "ana").json()["user"]

    me = client.get("/v1/auth/me", headers={"Authorization": f"Bearer {data['access_token']}"})
    assert me.json()["id"] == usuario.id

    otro_admin = crear_usuario(db, "jefe", rol=RoleType.admin)
    response = client.post(f"/v1/admin/users/{otro_admin.id}/impersonate", headers=auth(admin))
    assert response.status_code == 403


def test_verificar_pago_repetido_no_duplica(client, db, engine, monkeypatch):
    enviados = []
    settings = config.get_settings()
    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_user", "")
    monkeypatch.setattr(recibos_module, "SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr(recibos_module, "send_email", lambda *a, **k: enviados.append(a) or True)

    admin = crear_usuario(db, "jefa", rol=RoleType.admin)
    usuario = crear_usuario(db, "ana")
    url = f"/v1/admin/users/{usuario.id}/verify-payment"

    # Primero sin correo; al repetir pidiendo el correo se manda el comprobante ya emitido
    primera = client.post(url, json={"enviar_recibo": False}, headers=auth(admin)).json()
    assert primera["recibo"]["enviado"] is False
    segunda = client.post(url, json={}, headers=auth(admin)).json()
    tercera = client.post(url, json={}, headers=auth(admin)).json()
    assert primera["recibo"]["numero"] == segunda["recibo"]["numero"] == tercera["recibo"]["numero"]
    assert segunda["recibo"]["enviado"] is True and tercera["recibo"]["enviado"] is True
    assert len(enviados) == 1

    db.expire_all()
    (recibo,) = db.query(ReciboSuscripcion).all()
    assert recibo.enviado_en is not None

    # Pasada la ventana es un pago nuevo
    recibo.fecha_creacion -= timedelta(minutes=5)
    db.commit()
    cuarta = client.post(url, json={}, headers=auth(admin)).json()
    assert cuarta["recibo"]["numero"] != primera["recibo"]["numero"]
    assert len(enviados) == 2


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("ruta", ["/v1/analytics/summary", "/v1/analytics/auditoria"])
def test_analytics_del_sistema_solo_para_el_rol_admin(client, db, ruta):
    admin = crear_usuario(db, "jefa", rol=RoleType.admin)
    impostor = crear_usuario(db, "admin", plan="enterprise")
    moderador = crear_usuario(db, "mod", rol=RoleType.moderator)
    assert client.get(ruta, headers=auth(impostor)).status_code == 403
    assert client.get(ruta, headers=auth(moderador)).status_code == 403
    assert client.get(ruta, headers=auth(admin)).status_code == 200


@pytest.fixture()
def con_consultas(db):
    usuario = crear_usuario(db, "ana")
    hoy = date.today()
    paciente = Paciente(usuario_id=usuario.id, nombre="P", apellido="Q", dni="1")
    prestaciones = [
        Prestacion(codigo=n, nombre=n, categoria="prevencion", tiempo_estimado_min=30)
        for n in ("Limpieza", "Conducto")
    ]
    db.add_all([paciente, *prestaciones])
    db.commit()
    filas = [
        # (días atrás, monto, prestación, nombre personalizado, pagado)
        (0, 1000.50, 0, None, None),
        (3, 2000, 1, "Conducto molar", 500),
        (6, 3000, 0, None, 3000),
        (32, 4000, 0, "", None),
        (200, 5000, 1, "Conducto molar", 1),
        (400, 6000, 0, None, None),
    ]
    for dias, monto, prestacion, nombre, pagado in filas:
        pu = PrestacionUsuario(
            usuario_id=usuario.id, prestacion_id=prestaciones[prestacion].id, nombre_personalizado=nombre
        )
        db.add(pu)
        db.flush()
        # Con Core para guardar NULL en dientes_tratados: SQLite no acepta la lista por defecto
        consulta_id = db.execute(insert(Consulta.__table__).values(
            usuario_id=usuario.id,
            paciente_id=paciente.id,
            prestacion_usuario_id=pu.id,
            fecha_consulta=hoy - timedelta(days=dias),
            monto_ars=monto,
            medio_pago="efectivo",
            dientes_tratados=None,
        )).inserted_primary_key[0]
        if pagado is not None:
            db.add(Pago(
                usuario_id=usuario.id, paciente_id=paciente.id, consulta_id=consulta_id,
                monto=pagado, fecha=hoy, medio_pago="efectivo",
            ))
    db.commit()
    return usuario


def test_resumen_y_kpis(db, engine, con_consultas):
    usuario_id = con_consultas.id
    db.expunge_all()
    consultas_sql = []
    event.listen(engine, "before_cursor_execute", lambda *a: consultas_sql.append(a[2]))

    resumen = AnalyticsService.get_resumen(db, usuario_id)
    assert len(consultas_sql) == 2  # consultas + pagos, sin una por fila
    assert resumen["total_consultas"] == 6
    assert resumen["ingreso_total"] == round(1000.50 + 500 + 3000 + 4000 + 1 + 6000, 0)
    assert resumen["tratamiento_popular"] == "Limpieza"

    kpis = AnalyticsService.get_kpis(db, usuario_id)
    assert kpis["dias_desde_ultima_consulta"] == 0
    assert kpis["consultas_ultima_semana"] == 3
    assert kpis["ingreso_promedio_diario"] == round((1000.50 + 500 + 3000) / 30, 2)

    equilibrio = AnalyticsService.calcular_punto_equilibrio(db, usuario_id)
    assert equilibrio["precio_promedio"] == round(21000.50 / 6, 0)


# ---------------------------------------------------------------------------
# Configuración y errores
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("clave", [None, "", config.JWT_CLAVE_DE_DESARROLLO])
def test_en_produccion_no_arranca_sin_clave_jwt(monkeypatch, clave):
    monkeypatch.setenv("ENVIRONMENT", "production")
    if clave is None:
        monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    else:
        monkeypatch.setenv("JWT_SECRET_KEY", clave)
    settings = config.Settings(_env_file=None)
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        settings.verificar_clave_jwt()
    monkeypatch.setenv("ENVIRONMENT", "development")
    config.Settings(_env_file=None).verificar_clave_jwt()
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("JWT_SECRET_KEY", "una-clave-propia-de-prueba")
    config.Settings(_env_file=None).verificar_clave_jwt()


def test_cors_por_defecto_no_es_abierto(monkeypatch):
    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    assert "*" not in config.Settings(_env_file=None).cors_origin_list()


def test_un_error_inesperado_no_filtra_detalles(client, db, monkeypatch):
    usuario = crear_usuario(db, "ana")

    def falla(*args, **kwargs):
        raise RuntimeError("SELECT secreto FROM usuarios")

    monkeypatch.setattr(AnalyticsService, "get_kpis", staticmethod(falla))
    response = client.get("/v1/analytics/kpis", headers=auth(usuario))
    assert response.status_code == 500
    assert "secreto" not in response.text and "Traceback" not in response.text
