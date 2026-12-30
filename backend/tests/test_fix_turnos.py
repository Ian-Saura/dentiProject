"""Turnos: edición, reserva pública, disponibilidad y recordatorios.

Usa su propia base SQLite con solo las tablas que necesita, porque el esquema
completo tiene columnas ARRAY que SQLite no soporta.
"""
import subprocess
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, event
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.v1.routes_recordatorios import router as recordatorios_router
from app.api.v1.routes_turnos import router as turnos_router
from app.db.base import Base
from app.db.session import get_db
from app.deps.auth import get_current_user
from app.jobs import enviar_recordatorios_diarios as job
from app.models import ConfiguracionTurnos, Paciente, Permission, Role, Turno, Usuario
from app.models.link_turnos import LinkTurno
from app.models.turnos import EstadoTurno
from app.repositories import turnos as turnos_repo
from app.schemas.turnos import GenerarLinkRequest, LinkTurnoCreate, TurnoCreate, TurnoCreatePublic, TurnoUpdate
from app.services import recordatorios_service as modulo_recordatorios
from app.services import turnos_service
from app.services import twilio_service as modulo_twilio
from app.services.turnos_service import TurnosService

TABLAS = [m.__table__ for m in (Role, Permission, Usuario, Paciente, Turno, ConfiguracionTurnos, LinkTurno)]

# Miércoles 23 de diciembre, 10:10 en el consultorio
AHORA = datetime(2026, 12, 23, 10, 10)
HOY = AHORA.date()
MANANA = HOY + timedelta(days=1)


class FakeTwilio:
    """Guarda los mensajes en vez de enviarlos."""

    def __init__(self):
        self.enviados = []
        self.resultado = {"success": True}

    def _enviar(self, tipo, datos):
        self.enviados.append((tipo, datos))
        if isinstance(self.resultado, Exception):
            raise self.resultado
        return self.resultado

    def send_appointment_reminder_whatsapp(self, **datos):
        return self._enviar("recordatorio", datos)

    def send_appointment_reminder_sms(self, **datos):
        return self._enviar("recordatorio_sms", datos)

    def send_appointment_confirmation(self, **datos):
        return self._enviar("confirmacion", datos)

    def send_appointment_cancellation(self, **datos):
        return self._enviar("cancelacion", datos)


@pytest.fixture(autouse=True)
def twilio(monkeypatch):
    fake = FakeTwilio()
    monkeypatch.setattr(modulo_recordatorios, "twilio_service", fake)
    return fake


@pytest.fixture(autouse=True)
def reloj(monkeypatch):
    monkeypatch.setattr(turnos_service, "ahora_consultorio", lambda: AHORA)
    monkeypatch.setattr(modulo_recordatorios, "ahora_argentina", lambda: AHORA)
    monkeypatch.setattr(modulo_recordatorios, "hoy_argentina", lambda: HOY)
    monkeypatch.setattr("app.api.v1.routes_turnos.hoy_argentina", lambda: HOY)


@pytest.fixture()
def engine():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    tablas = TABLAS + [t for t in Base.metadata.sorted_tables if t.name == "role_permissions"]
    Base.metadata.create_all(bind=engine, tables=tablas)
    yield engine
    engine.dispose()


@pytest.fixture()
def db(engine):
    session = sessionmaker(bind=engine, autocommit=False, autoflush=False)()
    yield session
    session.close()


def _usuario(db, username):
    usuario = Usuario(
        username=username, email=f"{username}@example.com", nombre=username.title(), apellido="Pérez",
        especialidad="odontologia", activo=True,
    )
    db.add(usuario)
    db.commit()
    return usuario


@pytest.fixture()
def ana(db):
    return _usuario(db, "ana")


@pytest.fixture()
def otro(db):
    return _usuario(db, "otro")


@pytest.fixture()
def client(db, ana):
    app = FastAPI()
    app.include_router(turnos_router)
    app.include_router(recordatorios_router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: ana
    return TestClient(app)


def _paciente(db, usuario, dni="30111222", **datos):
    paciente = Paciente(
        usuario_id=usuario.id, dni=dni,
        **{"nombre": "Juan", "apellido": "Gómez", "telefono": "1144445555", "email": "juan@example.com", **datos},
    )
    db.add(paciente)
    db.commit()
    return paciente


def _turno(db, usuario, fecha=MANANA, hora=time(9, 0), duracion=30, **datos):
    turno = Turno(
        usuario_id=usuario.id, fecha=fecha, hora_inicio=hora, duracion_minutos=duracion,
        hora_fin=(datetime.combine(fecha, hora) + timedelta(minutes=duracion)).time(),
        **{"estado": EstadoTurno.reservado, "fecha_creacion": datetime(2026, 1, 1), **datos},
    )
    db.add(turno)
    db.commit()
    return turno


def _config(db, usuario, **datos):
    config = ConfiguracionTurnos(
        usuario_id=usuario.id,
        **{
            "activo": True, "duraciones_permitidas": [30], "dias_anticipacion_min": 0,
            "dias_anticipacion_max": 90, "hora_inicio_dia": "08:00", "hora_fin_dia": "12:00",
            "horarios_atencion": {}, "dias_bloqueados": [], **datos,
        },
    )
    db.add(config)
    db.commit()
    return config


def _link(db, usuario, **datos):
    link = LinkTurno(usuario_id=usuario.id, token="tok", duracion_minutos=30, activo=True, usos_totales=0, **datos)
    db.add(link)
    db.commit()
    return link


def _reserva(**datos):
    return {
        "fecha": str(MANANA), "hora_inicio": "09:00", "duracion_minutos": 30, "nombre_paciente": "Pedro",
        "apellido_paciente": "Falso", "dni_paciente": "30111222", "telefono_paciente": "1100000000", **datos,
    }


def _formulario(turno, **datos):
    """Lo que manda siempre el modal de edición."""
    return {
        "fecha": str(turno.fecha), "hora_inicio": turno.hora_inicio.strftime("%H:%M"),
        "duracion_minutos": turno.duracion_minutos, "nombre_paciente": "Juan", "apellido_paciente": "Gómez",
        "dni_paciente": "30111222", **datos,
    }


# ---------------------------------------------------------------- edición (1, 6, 10)


def test_editar_un_turno_con_dni_no_falla(client, db, ana):
    paciente = _paciente(db, ana)
    turno = _turno(db, ana, paciente_id=paciente.id)

    r = client.patch(f"/turnos/{turno.id}", json=_formulario(turno, telefono_paciente="1199998888"))

    assert r.status_code == 200, r.text
    assert r.json()["telefono_paciente"] == "1199998888"
    assert r.json()["dni_paciente"] == "30111222"


def test_editar_un_turno_sin_paciente_lo_vincula_por_dni(client, db, ana):
    paciente = _paciente(db, ana)
    turno = _turno(db, ana)

    r = client.patch(f"/turnos/{turno.id}", json=_formulario(turno))

    assert r.status_code == 200, r.text
    assert r.json()["paciente_id"] == paciente.id
    assert db.query(Paciente).count() == 1


def test_un_null_en_una_columna_obligatoria_no_cambia_nada(client, db, ana):
    turno = _turno(db, ana)

    r = client.patch(f"/turnos/{turno.id}", json={"fecha": None, "estado": None, "observaciones": "ok"})

    assert r.status_code == 200, r.text
    assert (r.json()["fecha"], r.json()["estado"]) == (str(MANANA), "reservado")


def test_no_se_vincula_un_turno_al_paciente_de_otro_profesional(client, db, ana, otro):
    ajeno = _paciente(db, otro)
    turno = _turno(db, ana)
    nuevo = {"fecha": str(MANANA), "hora_inicio": "11:00", "duracion_minutos": 30, "paciente_id": ajeno.id}

    for r in (
        client.post("/turnos/", json=nuevo),
        client.patch(f"/turnos/{turno.id}", json={"paciente_id": ajeno.id}),
    ):
        assert r.status_code == 404
        assert r.json()["detail"] == "Paciente no encontrado"
    assert db.query(Turno).count() == 1


def test_un_turno_viejo_mal_vinculado_no_muestra_datos_ajenos(client, db, ana, otro):
    ajeno = _paciente(db, otro, nombre="Secreto", telefono="1177776666")
    turno = _turno(db, ana, paciente_id=ajeno.id, nombre_paciente="Propio")

    assert client.get(f"/turnos/{turno.id}").json()["dni_paciente"] is None
    pendientes = client.get("/recordatorios/pendientes").json()
    assert pendientes["total"] == 1
    assert pendientes["turnos"][0]["paciente"] == {"nombre": "Propio", "apellido": None, "telefono": None}


def test_editar_solo_el_telefono_de_un_turno_superpuesto(client, db, ana):
    config = _config(db, ana, permitir_superposicion=True)
    _turno(db, ana)
    turno = _turno(db, ana)

    r = client.patch(f"/turnos/{turno.id}", json=_formulario(turno, telefono_paciente="1"))
    assert r.status_code == 200, r.text
    # Con superposición permitida también se puede mover arriba de otro
    assert client.patch(f"/turnos/{turno.id}", json={"hora_inicio": "09:15"}).status_code == 200

    config.permitir_superposicion = False
    db.commit()
    assert client.patch(f"/turnos/{turno.id}", json={"telefono_paciente": "2"}).status_code == 200
    r = client.patch(f"/turnos/{turno.id}", json={"hora_inicio": "09:10"})
    assert (r.status_code, r.json()["detail"]) == (400, "Ya existe un turno en ese horario")


def test_reactivar_un_turno_cancelado_revisa_el_horario(client, db, ana):
    cancelado = _turno(db, ana, estado=EstadoTurno.cancelado)
    _turno(db, ana)

    assert client.patch(f"/turnos/{cancelado.id}", json={"estado": "reservado"}).status_code == 400


def test_solo_reprogramar_pide_un_recordatorio_nuevo(client, db, ana):
    turno = _turno(db, ana, recordatorio_enviado=True)

    r = client.patch(f"/turnos/{turno.id}", json=_formulario(turno, duracion_minutos=45))
    assert r.json()["recordatorio_enviado"] is True
    r = client.patch(f"/turnos/{turno.id}", json=_formulario(turno, hora_inicio="10:00"))
    assert r.json()["recordatorio_enviado"] is False
    assert r.json()["hora_fin"] == "10:45:00"


@pytest.mark.parametrize("desde", ["reservado", "confirmado"])
@pytest.mark.parametrize("hasta", ["completado", "no_asistio"])
def test_cerrar_un_turno(client, db, ana, desde, hasta):
    turno = _turno(db, ana, estado=EstadoTurno(desde))
    r = client.patch(f"/turnos/{turno.id}", json={"estado": hasta})
    assert (r.status_code, r.json()["estado"]) == (200, hasta)


# ---------------------------------------------------------------- validaciones (2, 3)


@pytest.mark.parametrize("duracion, valida", [(4, False), (5, True), (480, True), (481, False)])
def test_rango_de_duracion_al_guardar(duracion, valida):
    casos = [
        lambda: TurnoCreate(fecha=MANANA, hora_inicio="09:00", duracion_minutos=duracion),
        lambda: TurnoUpdate(duracion_minutos=duracion),
        lambda: TurnoCreatePublic(**_reserva(duracion_minutos=duracion)),
        lambda: LinkTurnoCreate(duracion_minutos=duracion),
        lambda: GenerarLinkRequest(duracion_minutos=duracion),
    ]
    for crear in casos:
        if valida:
            assert crear().duracion_minutos == duracion
        else:
            with pytest.raises(ValidationError, match="entre 5 y 480"):
                crear()


def test_un_turno_guardado_fuera_de_rango_no_rompe_la_agenda(client, db, ana):
    _turno(db, ana, duracion=600)
    _turno(db, ana, hora=time(20, 0), duracion=1)

    r = client.get("/turnos")
    assert r.status_code == 200
    assert [t["duracion_minutos"] for t in r.json()] == [600, 1]


def test_un_descanso_negativo_viejo_no_rompe_la_configuracion(client, db, ana):
    _config(db, ana, intervalo_descanso_minutos=-10)

    assert client.get("/turnos/config/mi-configuracion").json()["intervalo_descanso_minutos"] == -10
    r = client.patch("/turnos/config/mi-configuracion", json={"intervalo_descanso_minutos": -5})
    assert r.status_code == 422


def test_email_del_paciente(client, db, ana):
    _config(db, ana)
    _link(db, ana)

    for malo in ("juan", "juan@", "juan@mail", "ju an@mail.com", "a@b@c.com"):
        r = client.post("/turnos/publico/link/tok/reservar", json=_reserva(email_paciente=malo))
        assert r.status_code == 422, malo
        assert r.json()["detail"][0]["msg"].startswith("Revisá el email")
    assert db.query(Paciente).count() == 0

    r = client.post("/turnos/publico/link/tok/reservar", json=_reserva(email_paciente="  "))
    assert r.status_code == 200, r.text
    assert db.query(Paciente).one().email is None
    assert TurnoUpdate(email_paciente=" a@b.com ").email_paciente == "a@b.com"
    assert TurnoCreate(fecha=MANANA, hora_inicio="09:00", duracion_minutos=30, email_paciente="").email_paciente is None


# ---------------------------------------------------------------- reserva pública (5, 7, 9, 11)


def test_la_reserva_publica_no_pisa_la_ficha_del_paciente(client, db, ana):
    paciente = _paciente(db, ana)
    _config(db, ana)
    link = _link(db, ana)

    r = client.post("/turnos/publico/link/tok/reservar", json=_reserva(email_paciente="otro@example.com"))

    assert r.status_code == 200, r.text
    db.expire_all()
    assert (paciente.nombre, paciente.apellido, paciente.telefono, paciente.email) == (
        "Juan", "Gómez", "1144445555", "juan@example.com",
    )
    turno = db.query(Turno).one()
    assert turno.paciente_id == paciente.id
    assert (turno.nombre_paciente, turno.telefono_paciente, turno.email_paciente) == (
        "Pedro", "1100000000", "otro@example.com",
    )
    assert link.usos_totales == 1


def test_desde_el_panel_solo_se_completan_datos_vacios(client, db, ana):
    paciente = _paciente(db, ana, email=None)

    r = client.post("/turnos/", json=_reserva(email_paciente="nuevo@example.com"))

    assert r.status_code == 200, r.text
    db.refresh(paciente)
    assert (paciente.nombre, paciente.telefono, paciente.email) == ("Juan", "1144445555", "nuevo@example.com")


def test_no_se_reserva_por_numero_de_usuario_ni_con_un_link_desactivado(client, db, ana):
    _config(db, ana)
    link = _link(db, ana)
    link.activo = False
    db.commit()

    assert client.post(f"/turnos/publico/{ana.id}/reservar", json=_reserva()).status_code == 410
    assert client.get(f"/turnos/publico/{ana.id}/disponibilidad").status_code == 410
    assert client.post("/turnos/publico/link/tok/reservar", json=_reserva()).status_code == 400
    assert db.query(Turno).count() == 0


def test_link_vencido(client, db, ana):
    link = _link(db, ana, fecha_expiracion=datetime.utcnow() - timedelta(minutes=5))
    assert client.get("/turnos/publico/link/tok/info").json()["detail"] == "Este enlace venció."
    link.fecha_expiracion = datetime.utcnow() + timedelta(minutes=5)
    db.commit()
    assert client.get("/turnos/publico/link/tok/info").status_code == 200


def test_el_bloqueo_de_la_agenda_se_toma_antes_de_verificar_y_dura_hasta_guardar(client, db, ana, monkeypatch):
    _config(db, ana)
    _link(db, ana)
    pasos = []
    verificar = turnos_repo.check_disponibilidad
    monkeypatch.setattr(turnos_repo, "bloquear_agenda", lambda db, usuario_id: pasos.append(("bloqueo", usuario_id)))
    monkeypatch.setattr(
        turnos_repo, "check_disponibilidad", lambda *a, **k: (pasos.append("verifica"), verificar(*a, **k))[1]
    )
    event.listen(db, "after_commit", lambda s: pasos.append("commit"))
    bloqueo = ("bloqueo", ana.id)

    # Crea también al paciente: guardarlo no puede soltar el bloqueo antes de tiempo
    assert client.post("/turnos/", json=_reserva()).status_code == 200
    assert pasos == [bloqueo, "verifica", "commit"]

    pasos.clear()
    r = client.post("/turnos/publico/link/tok/reservar", json=_reserva(hora_inicio="10:00", dni_paciente="40111222"))
    assert r.status_code == 200, r.text
    assert pasos[:3] == [bloqueo, "verifica", "commit"]


def test_bloqueo_en_postgresql():
    ejecutado = []
    sesion = SimpleNamespace(
        get_bind=lambda: SimpleNamespace(dialect=postgresql.dialect()), execute=lambda stmt: ejecutado.append(stmt)
    )
    turnos_repo.bloquear_agenda(sesion, 7)
    sql = str(ejecutado[0].compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))
    assert "pg_advisory_xact_lock(7201, 7)" in sql


@pytest.mark.parametrize("estado, codigo", [
    ("reservado", 200), ("confirmado", 400), ("cancelado", 400), ("completado", 400), ("no_asistio", 400),
])
def test_solo_se_confirma_un_turno_reservado(client, db, ana, estado, codigo):
    turno = _turno(
        db, ana, estado=EstadoTurno(estado), token_reserva="abc", nombre_paciente="Juan", apellido_paciente="Gómez"
    )

    r = client.post("/turnos/publico/reserva/abc/confirmar", json={"confirmar": True})

    assert r.status_code == codigo
    db.refresh(turno)
    assert turno.estado.value == ("confirmado" if codigo == 200 else estado)
    assert turno.confirmado_por_paciente is (codigo == 200)


# ---------------------------------------------------------------- disponibilidad (8)


def _horas(db, usuario, desde=MANANA, hasta=MANANA, duracion=30):
    respuesta = TurnosService.obtener_slots_disponibles(db, usuario.id, desde, hasta, duracion)
    return [slot.hora_inicio.strftime("%H:%M") for slot in respuesta.slots]


def test_la_disponibilidad_descuenta_los_turnos_con_una_sola_consulta(db, engine, ana, otro):
    _config(db, ana)
    _turno(db, ana, hora=time(9, 15))
    _turno(db, ana, hora=time(11, 0), estado=EstadoTurno.cancelado)
    _turno(db, otro, hora=time(8, 0))
    consultas = []
    event.listen(engine, "before_cursor_execute", lambda c, cur, sql, *a: consultas.append(sql))

    assert _horas(db, ana) == ["08:00", "08:30", "10:00", "10:30", "11:00", "11:30"]
    consultas.clear()
    assert len(_horas(db, ana, hasta=MANANA + timedelta(days=60))) == 8 * 61 - 2
    assert len([sql for sql in consultas if "FROM turnos" in sql]) == 1


@pytest.mark.parametrize("fin, ultimo", [("23:30", "23:00"), ("23:45", "23:00"), ("23:59", "23:00")])
def test_un_bloque_que_termina_cerca_de_medianoche_no_se_cuelga(db, ana, fin, ultimo):
    _config(db, ana, hora_inicio_dia="22:00", hora_fin_dia=fin)
    assert _horas(db, ana) == ["22:00", "22:30", ultimo]


def test_valores_guardados_invalidos_no_cuelgan_el_recorrido(db, ana):
    config = _config(db, ana, intervalo_descanso_minutos=-30, duraciones_permitidas=[0, 30])
    assert len(_horas(db, ana)) == 8
    with pytest.raises(Exception, match="Duración no permitida"):
        _horas(db, ana, duracion=0)
    config.intervalo_descanso_minutos = 30
    assert _horas(db, ana) == ["08:00", "09:00", "10:00", "11:00"]


def test_no_se_reserva_un_turno_que_termina_despues_de_medianoche(db, ana):
    _config(db, ana, hora_inicio_dia="22:00", hora_fin_dia="23:45")
    with pytest.raises(Exception, match="fuera del horario"):
        TurnosService.validar_turno_publico(db, ana.id, MANANA, time(23, 40), 30)


def test_un_turno_que_cruza_la_medianoche_ocupa_los_dos_dias(db, ana):
    _turno(db, ana, hora=time(23, 0), duracion=120)
    siguiente = MANANA + timedelta(days=1)

    assert not turnos_repo.check_disponibilidad(db, ana.id, MANANA, time(23, 30), 30)
    assert not turnos_repo.check_disponibilidad(db, ana.id, siguiente, time(0, 30), 30)
    assert turnos_repo.check_disponibilidad(db, ana.id, siguiente, time(1, 0), 30)
    assert turnos_repo.check_disponibilidad(db, ana.id, MANANA, time(22, 30), 30)


# ---------------------------------------------------------------- recordatorios y avisos (4, 12, 13, 14)


def test_un_recordatorio_omitido_no_se_informa_como_enviado(client, db, ana, twilio):
    muy_cerca = _turno(db, ana, fecha=HOY, hora=time(11, 0), telefono_paciente="1144445555")
    sin_telefono = _turno(db, ana)

    for turno, motivo in ((muy_cerca, "menos de 2 horas"), (sin_telefono, "no tiene teléfono")):
        r = client.post("/recordatorios/enviar-recordatorio", json={"turno_id": turno.id})
        assert r.status_code == 200
        assert (r.json()["success"], r.json()["skipped"]) == (False, True)
        assert motivo in r.json()["message"]
    assert twilio.enviados == []
    db.expire_all()
    assert not muy_cerca.recordatorio_enviado and not sin_telefono.recordatorio_enviado


def test_un_turno_a_tres_horas_recibe_recordatorio(client, db, ana):
    turno = _turno(db, ana, fecha=HOY, hora=time(13, 10), telefono_paciente="1144445555")

    r = client.post("/recordatorios/enviar-recordatorio", json={"turno_id": turno.id})

    assert (r.json()["success"], r.json()["message"]) == (True, "Recordatorio enviado correctamente")
    db.refresh(turno)
    assert turno.recordatorio_enviado


def test_el_envio_masivo_separa_enviados_fallidos_y_omitidos(client, db, ana, twilio):
    _turno(db, ana, telefono_paciente="1144445555")
    _turno(db, ana, hora=time(10, 0))

    r = client.post("/recordatorios/enviar-automaticos", json={}).json()
    assert (r["total"], r["enviados"], r["fallidos"], r["omitidos"]) == (2, 1, 0, 1)

    _turno(db, ana, hora=time(11, 0), telefono_paciente="1144445555")
    twilio.resultado = {"success": False, "error": "caído"}
    r = client.post("/recordatorios/enviar-automaticos", json={}).json()
    assert (r["total"], r["enviados"], r["fallidos"], r["omitidos"]) == (2, 0, 1, 1)


def test_el_job_sigue_con_los_demas_si_un_usuario_falla(db, engine, ana, otro, monkeypatch, twilio):
    _turno(db, otro, telefono_paciente="1144445555")
    monkeypatch.setattr(job, "SessionLocal", sessionmaker(bind=engine, autoflush=False))
    original = modulo_recordatorios.RecordatoriosService.enviar_recordatorios_automaticos

    def enviar(db, usuario_id, **kwargs):
        if usuario_id == ana.id:
            db.add(Turno(usuario_id=ana.id))  # Falta todo lo obligatorio: el flush deja la sesión rota
            db.flush()
        return original(db=db, usuario_id=usuario_id, **kwargs)

    monkeypatch.setattr(job.recordatorios_service, "enviar_recordatorios_automaticos", enviar)

    resultado = job.enviar_recordatorios_a_todos_los_usuarios()

    assert (resultado["total_enviados"], resultado["usuarios_con_error"]) == (1, 1)


def test_el_job_se_puede_importar_solo():
    """Como lo corre el cron: sin que la app haya cargado antes los modelos."""
    codigo = (
        "import app.jobs.enviar_recordatorios_diarios; "
        "from sqlalchemy.orm import configure_mappers; configure_mappers()"
    )
    raiz = Path(__file__).resolve().parents[1]
    proceso = subprocess.run([sys.executable, "-c", codigo], cwd=raiz, capture_output=True, text=True, timeout=60)
    assert proceso.returncode == 0, proceso.stderr


def test_crear_y_cancelar_avisan_sin_hacer_fallar_el_pedido(client, db, ana, twilio):
    twilio.resultado = RuntimeError("Twilio caído")

    r = client.post("/turnos/", json=_reserva())
    assert r.status_code == 200, r.text
    r = client.post(f"/turnos/{r.json()['id']}/cancelar", json={"motivo": "Feriado"})
    assert (r.status_code, r.json()["estado"]) == (200, "cancelado")

    assert [tipo for tipo, _ in twilio.enviados] == ["confirmacion", "cancelacion"]
    datos = twilio.enviados[1][1]
    assert (datos["to_phone"], datos["motivo"]) == ("1100000000", "Feriado")
    assert datos["appointment_date"] == datetime.combine(MANANA, time(9, 0))


def test_el_cliente_de_twilio_tiene_timeout(monkeypatch):
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "ACprueba")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "prueba")
    assert modulo_twilio.TwilioService().client.http_client.timeout == modulo_twilio.TIMEOUT_TWILIO


# ---------------------------------------------------------------- fechas y orden (13, 15)


def test_hoy_no_es_una_fecha_pasada(client):
    assert client.post("/turnos/", json=_reserva(fecha=str(HOY), hora_inicio="22:00")).status_code == 200
    ayer = str(HOY - timedelta(days=1))
    assert client.post("/turnos/", json=_reserva(fecha=ayer)).status_code == 400


def test_dos_turnos_a_la_misma_hora_salen_siempre_en_el_mismo_orden(client, db, ana, engine):
    ids = [_turno(db, ana).id for _ in range(3)]
    consultas = []
    event.listen(engine, "before_cursor_execute", lambda c, cur, sql, *a: consultas.append(sql))

    assert [t["id"] for t in client.get("/turnos").json()] == ids
    assert any("ORDER BY turnos.fecha, turnos.hora_inicio, turnos.id" in sql for sql in consultas)
