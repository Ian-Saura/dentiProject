"""Correos transaccionales y comprobantes de pago de la suscripción.

Usa su propia base SQLite con solo las tablas que necesita, porque el esquema
completo tiene columnas ARRAY que SQLite no soporta.
"""
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.db.base import Base
from app.db.session import get_db
from app.deps.permissions import is_admin
from app.models import Auditoria, Permission, ReciboSuscripcion, Role, Usuario
from app.services import correos, email_service, email_templates
from app.services.recibos import RecibosService

TABLES = [
    Role.__table__,
    Permission.__table__,
    Usuario.__table__,
    Auditoria.__table__,
    ReciboSuscripcion.__table__,
]


@pytest.fixture()
def db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    tables = TABLES + [t for t in Base.metadata.sorted_tables if t.name == "role_permissions"]
    Base.metadata.create_all(bind=engine, tables=tables)
    session = sessionmaker(bind=engine, autocommit=False, autoflush=False)()
    yield session
    session.close()
    engine.dispose()


@pytest.fixture()
def user(db):
    usuario = Usuario(
        username="anamartinez",
        email="ana@example.com",
        nombre="Ana",
        apellido="Martínez",
        especialidad="odontologia",
        plan="premium",
        activo=True,
    )
    db.add(usuario)
    db.commit()
    db.refresh(usuario)
    return usuario


class FakeSMTP:
    """Reemplazo de smtplib.SMTP que guarda los mensajes en vez de enviarlos."""

    sent = []

    def __init__(self, *args, **kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, **kwargs):
        pass

    def login(self, user, password):
        pass

    def send_message(self, msg):
        FakeSMTP.sent.append(msg)


@pytest.fixture(autouse=True)
def _config_de_correo_neutra(monkeypatch):
    """Las pruebas no dependen del .env local: arrancan sin servidor, usuario ni contraseña."""
    settings = get_settings()
    monkeypatch.setattr(settings, "smtp_host", "")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(settings, "smtp_user", "")
    monkeypatch.setattr(settings, "smtp_password", "")
    monkeypatch.setattr(settings, "email_outbox_dir", "")


@pytest.fixture()
def smtp(monkeypatch):
    FakeSMTP.sent = []
    settings = get_settings()
    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(email_service.smtplib, "SMTP", FakeSMTP)
    return FakeSMTP


# ---------------------------------------------------------------------------
# Plantillas y envío
# ---------------------------------------------------------------------------

def test_bienvenida_incluye_datos_de_la_cuenta():
    asunto, html, texto = email_templates.bienvenida(
        "Ana", "ana@example.com", "anamartinez", date(2027, 1, 6)
    )
    assert asunto == "Tu cuenta de Manny ya está lista"
    for contenido in (html, texto):
        assert "Hola Ana:" in contenido
        assert "ana@example.com" in contenido
        assert "6 de enero de 2027" in contenido
        assert "/login" in contenido


def test_bienvenida_escapa_el_nombre():
    _, html, _ = email_templates.bienvenida("<script>x</script>", "a@b.co", None, None)
    assert "<script>x</script>" not in html
    assert "&lt;script&gt;" in html


def test_formato_importe():
    assert email_templates.formato_importe(39999) == "$ 39.999"
    assert email_templates.formato_importe(1234.5) == "$ 1.234,50"
    assert email_templates.formato_importe(30, "USD") == "USD 30"


def test_sin_smtp_no_envia_ni_falla(monkeypatch):
    monkeypatch.setattr(get_settings(), "smtp_host", "")
    assert email_service.send_email("ana@example.com", "Hola", "<p>Hola</p>", "Hola") is False


def test_error_de_smtp_no_se_propaga(monkeypatch):
    def boom(*args, **kwargs):
        raise OSError("sin conexión")

    monkeypatch.setattr(get_settings(), "smtp_host", "smtp.test")
    monkeypatch.setattr(email_service.smtplib, "SMTP", boom)
    assert email_service.send_email("ana@example.com", "Hola", "<p>Hola</p>", "Hola") is False


def test_enviar_bienvenida_manda_html_texto_y_logo(smtp):
    assert correos.enviar_bienvenida("Ana", "ana@example.com", "anamartinez", date(2027, 1, 6)) is True
    (msg,) = smtp.sent
    assert msg["To"] == "ana@example.com"
    tipos = [part.get_content_type() for part in msg.walk()]
    assert "text/plain" in tipos and "text/html" in tipos and "image/png" in tipos


# ---------------------------------------------------------------------------
# Comprobantes
# ---------------------------------------------------------------------------

def test_crear_recibo_usa_precio_por_defecto(db, user):
    recibo = RecibosService.crear(db, user)
    assert recibo.numero == f"MNY-{recibo.id:06d}"
    assert float(recibo.monto) == get_settings().plan_premium_precio_ars
    assert recibo.moneda == "ARS"
    assert recibo.medio_pago == "MercadoPago"
    assert recibo.concepto == "Suscripción Manny Premium"
    assert recibo.periodo_hasta == recibo.periodo_desde + timedelta(days=30)

    en_usd = RecibosService.crear(db, user, moneda="USD")
    assert float(en_usd.monto) == get_settings().plan_premium_precio_usd
    assert en_usd.medio_pago == "OneInfinite"


def test_pdf_del_recibo(db, user):
    recibo = RecibosService.crear(db, user, monto=45000)
    pdf = RecibosService.pdf(recibo, user)
    assert pdf.startswith(b"%PDF")
    assert len(pdf) > 2000


def test_enviar_recibo_adjunta_pdf_y_marca_enviado(db, user, smtp):
    recibo = RecibosService.crear(db, user)
    assert RecibosService.enviar_por_correo(db, recibo, user) is True

    (msg,) = smtp.sent
    adjuntos = [part for part in msg.walk() if part.get_content_type() == "application/pdf"]
    assert len(adjuntos) == 1
    assert adjuntos[0].get_filename() == f"Comprobante-Manny-{recibo.numero}.pdf"
    assert adjuntos[0].get_payload(decode=True).startswith(b"%PDF")
    assert recibo.numero in msg["Subject"]
    db.refresh(recibo)
    assert recibo.enviado_en is not None


def test_recibo_sin_smtp_queda_guardado_pero_no_enviado(db, user, monkeypatch):
    monkeypatch.setattr(get_settings(), "smtp_host", "")
    recibo = RecibosService.crear(db, user)
    assert RecibosService.enviar_por_correo(db, recibo, user) is False
    assert recibo.enviado_en is None
    assert RecibosService.listar(db, user.id) == [recibo]


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@pytest.fixture()
def client(db, user):
    from app.main import app

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[is_admin] = lambda: user
    yield TestClient(app)
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(is_admin, None)


def test_registro_dispara_correo_de_bienvenida(client, monkeypatch):
    enviados = []
    monkeypatch.setattr(correos, "enviar_bienvenida", lambda **kwargs: enviados.append(kwargs))

    response = client.post(
        "/v1/auth/register",
        json={
            "username": "luisvargas",
            "email": "luis@example.com",
            "password": "Clave1234",
            "nombre": "Luis",
            "apellido": "Vargas",
            "especialidad": "odontologia",
        },
    )
    assert response.status_code == 201, response.text
    assert len(enviados) == 1
    assert enviados[0]["email"] == "luis@example.com"
    assert enviados[0]["nombre"] == "Luis"
    # El alta guarda el vencimiento con fecha UTC; el correo tiene que mostrar esa misma fecha.
    assert enviados[0]["fecha_fin_prueba"] == datetime.utcnow().date() + timedelta(days=14)


def test_forgot_password_envia_el_codigo(client, user, monkeypatch):
    enviados = []
    monkeypatch.setattr(correos, "enviar_codigo_reset", lambda **kwargs: enviados.append(kwargs))

    response = client.post("/v1/auth/forgot-password", json={"email": user.email})
    assert response.status_code == 200
    assert len(enviados) == 1
    assert enviados[0]["email"] == user.email
    assert len(enviados[0]["codigo"]) == 6

    # Un email que no existe responde igual y no manda nada
    response = client.post("/v1/auth/forgot-password", json={"email": "nadie@example.com"})
    assert response.status_code == 200
    assert len(enviados) == 1


def test_verificar_pago_genera_y_envia_el_recibo(client, db, user, smtp):
    response = client.post(f"/v1/admin/users/{user.id}/verify-payment")
    assert response.status_code == 200, response.text
    data = response.json()["recibo"]
    assert data["enviado"] is True
    assert data["moneda"] == "ARS"
    assert len(smtp.sent) == 1
    assert smtp.sent[0]["To"] == user.email

    response = client.post(
        f"/v1/admin/users/{user.id}/verify-payment",
        json={"moneda": "USD", "enviar_recibo": False},
    )
    assert response.status_code == 200, response.text
    assert response.json()["recibo"]["enviado"] is False
    assert response.json()["recibo"]["monto"] == get_settings().plan_premium_precio_usd
    assert len(smtp.sent) == 1
    assert len(RecibosService.listar(db, user.id)) == 2
