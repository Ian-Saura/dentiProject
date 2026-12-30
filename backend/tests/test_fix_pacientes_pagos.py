"""Pacientes, prestaciones, pagos, presupuestos e importación CSV.

Usa su propia base SQLite con solo las tablas que necesita. SQLite no tiene
columnas ARRAY, así que `consultas.dientes_tratados` se guarda como JSON.
"""
from datetime import date, datetime, time, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import ARRAY, JSON, Integer, create_engine, event, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.tiempo import hoy_argentina
from app.db.base import Base
from app.db.session import get_db
from app.deps import get_current_user
from app.models import (
    Compra,
    Consulta,
    CostoEquipo,
    GastoFijo,
    InsumoBasico,
    Paciente,
    Pago,
    Prestacion,
    PrestacionUsuario,
    Presupuesto,
    PresupuestoItem,
    Role,
    Turno,
    Usuario,
)
from app.models.consultas import MedioPago
from app.repositories import pacientes as pacientes_repo
from app.schemas import ConsultaCreate, PagoCreate, PresupuestoAceptar, PresupuestoCreate
from app.services import import_csv
from app.services.analytics import AnalyticsService
from app.services.consultas import ConsultasService
from app.services.import_csv import ImportCsvService
from app.services.pacientes import PacientesService
from app.services.pagos import PagosService
from app.services.presupuestos import PresupuestosService
from app.utils.normalizers import normalizar_fecha_flexible


@compiles(ARRAY, "sqlite")
def _array_en_sqlite(element, compiler, **kw):
    return "JSON"


# Para leer y escribir listas, no solo para crear la columna
Consulta.__table__.c.dientes_tratados.type = ARRAY(Integer).with_variant(JSON(), "sqlite")

TABLES = [
    modelo.__table__
    for modelo in (
        Role, Usuario, Paciente, Prestacion, PrestacionUsuario, Consulta, Presupuesto,
        PresupuestoItem, Pago, Turno, InsumoBasico, Compra, GastoFijo, CostoEquipo,
    )
]


@pytest.fixture()
def engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )

    # Sin esto el driver de SQLite no maneja bien los savepoints
    @event.listens_for(engine, "connect")
    def _connect(conexion, _):
        conexion.isolation_level = None
        conexion.execute("PRAGMA foreign_keys=ON")

    @event.listens_for(engine, "begin")
    def _begin(conexion):
        conexion.exec_driver_sql("BEGIN")

    Base.metadata.create_all(bind=engine, tables=TABLES)
    yield engine
    engine.dispose()


@pytest.fixture()
def db(engine):
    session = sessionmaker(bind=engine, autocommit=False, autoflush=False)()
    yield session
    session.close()


@pytest.fixture()
def user(db):
    return _usuario(db, "ana")


@pytest.fixture()
def client(db, user):
    from app.main import app

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: user
    yield TestClient(app)
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture()
def catalogo(db):
    prestacion = Prestacion(
        codigo="PRE001", nombre="Consulta", categoria="diagnostico",
        tiempo_estimado_min=30, complejidad="baja",
    )
    db.add(prestacion)
    db.commit()
    return prestacion


@pytest.fixture()
def tratamiento(db, user, catalogo):
    pu = PrestacionUsuario(usuario_id=user.id, prestacion_id=catalogo.id, nombre_personalizado="Limpieza")
    db.add(pu)
    db.commit()
    return pu


def _usuario(db, nombre):
    usuario = Usuario(
        username=nombre, email=f"{nombre}@example.com", nombre=nombre, apellido="Prueba",
        especialidad="odontologia", plan="premium", activo=True,
    )
    db.add(usuario)
    db.commit()
    return usuario


def _paciente(db, user, nombre="Juan", apellido="Pérez", dni="30111222", **datos):
    paciente = Paciente(usuario_id=user.id, nombre=nombre, apellido=apellido, dni=dni, **datos)
    db.add(paciente)
    db.commit()
    return paciente


def _consulta(db, user, paciente, tratamiento, monto=50000, abonado=20000):
    return ConsultasService.create_consulta(
        db,
        ConsultaCreate(
            paciente_id=paciente.id, prestacion_usuario_id=tratamiento.id,
            fecha_consulta=hoy_argentina(), monto_ars=monto, monto_abonado=abonado,
            medio_pago="efectivo",
        ),
        user.id,
    )


def _consulta_vieja(db, user, paciente, tratamiento, monto=40000):
    """Anterior al registro de pagos: no tiene ninguna fila en `pagos`."""
    consulta = Consulta(
        paciente_id=paciente.id, prestacion_usuario_id=tratamiento.id, usuario_id=user.id,
        fecha_consulta=hoy_argentina(), monto_ars=monto, medio_pago=MedioPago.efectivo,
    )
    db.add(consulta)
    db.commit()
    return consulta


def _presupuesto(db, user, paciente, total=100000, **datos):
    return PresupuestosService.create_presupuesto(
        db,
        PresupuestoCreate(
            paciente_id=paciente.id, titulo="Corona",
            items=[{"descripcion": "Corona", "precio_unitario": total}], **datos,
        ),
        user.id,
    )


def _contar_consultas_sql(engine, funcion):
    sentencias = []

    def registrar(conn, cursor, statement, *args):
        if statement != "BEGIN":
            sentencias.append(statement)

    event.listen(engine, "before_cursor_execute", registrar)
    try:
        resultado = funcion()
    finally:
        event.remove(engine, "before_cursor_execute", registrar)
    return resultado, sentencias


# ---------------------------------------------------------------------------
# Pacientes: lista, búsqueda, edición y baja
# ---------------------------------------------------------------------------

def test_un_email_malo_no_rompe_la_lista(client, db, user):
    _paciente(db, user, dni="30111222", email="no-es-un-email")
    _paciente(db, user, dni="30111333", email="  ")
    _paciente(db, user, dni="30111444", tratamientos_previos=[{"diente": 99, "descripcion": ""}])

    respuesta = client.get("/v1/pacientes/", params={"order_by": "id"})
    assert respuesta.status_code == 200
    assert [p["email"] for p in respuesta.json()] == ["no-es-un-email", None, None]


def test_el_email_se_sigue_validando_al_guardar(client, db, user):
    paciente = _paciente(db, user)
    assert client.patch(f"/v1/pacientes/{paciente.id}", json={"email": "malo"}).status_code == 422


def test_contar_no_trae_las_filas(engine, db, user):
    for i in range(5):
        _paciente(db, user, dni=f"3000000{i}", activo=i != 0)
    _paciente(db, _usuario(db, "otro"))

    user_id = user.id
    total, sentencias = _contar_consultas_sql(
        engine, lambda: pacientes_repo.count_pacientes(db, user_id, {"activo": True})
    )
    assert total == 4
    assert len(sentencias) == 1 and "count(" in sentencias[0].lower()


def test_total_de_todas_las_listas(client, db, user, tratamiento):
    paciente = _paciente(db, user)
    for _ in range(3):
        _consulta(db, user, paciente, tratamiento)
        _presupuesto(db, user, paciente)
    insumo = InsumoBasico(codigo="GUA01", nombre="Guantes", categoria="descartable", unidad_medida="caja")
    db.add(insumo)
    db.commit()

    esperados = {
        "/v1/consultas/": 3, "/v1/presupuestos/": 3, "/v1/compras/": 0, "/v1/gastos/": 0,
        "/v1/equipos/": 0, "/v1/insumos-basicos/": 1, "/v1/prestaciones/": 1, "/v1/prestaciones-usuario/": 1,
    }
    for ruta, total in esperados.items():
        respuesta = client.get(ruta, params={"limit": 1})
        assert respuesta.status_code == 200, ruta
        assert respuesta.headers["X-Total-Count"] == str(total), ruta


@pytest.mark.parametrize("q", [
    "Juan Pérez", "Pérez Juan", "perez", "JUAN PEREZ", "Pérez, Juan", "  juan   perez ",
    "30111222", "perez 30111", "JP", "Pe\u0301rez",
])
def test_busqueda_encuentra(client, db, user, q):
    buscado = _paciente(db, user)
    _paciente(db, user, nombre="Ana", apellido="López", dni="28999888")
    _paciente(db, _usuario(db, "otro"))

    respuesta = client.get("/v1/pacientes/", params={"q": q})
    assert [p["id"] for p in respuesta.json()] == [buscado.id]
    assert respuesta.headers["X-Total-Count"] == "1"


def test_busqueda_sin_tilde_guardada_y_mayusculas(client, db, user):
    _paciente(db, user, nombre="ÁNGELA", apellido="MUÑOZ")
    for q in ("angela munoz", "Ángela", "muñoz"):
        assert len(client.get("/v1/pacientes/", params={"q": q}).json()) == 1, q


def test_busqueda_no_mezcla_ni_usa_comodines(client, db, user):
    _paciente(db, user)
    for q in ("Juan López", "%", "_"):
        assert client.get("/v1/pacientes/", params={"q": q}).json() == [], q


def test_busqueda_en_postgres_no_usa_extensiones():
    sql = str(
        select(Paciente.id).where(pacientes_repo.condicion_busqueda_paciente("Pérez"))
        .compile(dialect=postgresql.dialect())
    )
    assert "translate(lower(pacientes.nombre)" in sql
    assert "unaccent" not in sql and "similarity" not in sql
    assert len(pacientes_repo._CON_ACENTO) == len(pacientes_repo._SIN_ACENTO)


def test_editar_con_dni_de_otro_paciente(client, db, user):
    _paciente(db, user, dni="30111222")
    otro = _paciente(db, user, nombre="Ana", dni="28999888")
    respuesta = client.patch(f"/v1/pacientes/{otro.id}", json={"dni": "30111222"})
    assert respuesta.status_code == 409
    assert "30111222" in respuesta.json()["detail"]
    assert client.get(f"/v1/pacientes/{otro.id}").json()["dni"] == "28999888"


def test_editar_con_dni_nulo_no_dice_que_esta_repetido(client, db, user):
    paciente = _paciente(db, user)
    assert client.patch(f"/v1/pacientes/{paciente.id}", json={"dni": None}).status_code == 400


def test_eliminar_paciente_con_pagos_o_presupuestos(client, db, user, tratamiento):
    con_pagos = _paciente(db, user, dni="30111222")
    _consulta(db, user, con_pagos, tratamiento)
    con_presupuesto = _paciente(db, user, dni="30111333")
    _presupuesto(db, user, con_presupuesto)

    for paciente_id in (con_pagos.id, con_presupuesto.id):
        respuesta = client.delete(f"/v1/pacientes/{paciente_id}")
        assert respuesta.status_code == 409
        assert "inactivo" in respuesta.json()["detail"]
        assert client.get(f"/v1/pacientes/{paciente_id}").status_code == 200
    assert db.query(Consulta).count() == 1
    assert db.query(Pago).count() == 1


def test_eliminar_paciente_sin_historial(client, db, user, tratamiento):
    paciente = _paciente(db, user)
    _consulta_vieja(db, user, paciente, tratamiento)
    assert client.delete(f"/v1/pacientes/{paciente.id}").status_code == 204
    assert client.get(f"/v1/pacientes/{paciente.id}").status_code == 404


def test_una_marca_suelta_no_impide_eliminar(client, db, user, tratamiento):
    paciente = _paciente(db, user)
    consulta = _consulta(db, user, paciente, tratamiento, abonado=0)
    assert client.delete(f"/v1/consultas/{consulta.id}").status_code == 204
    # Marca que dejaban las prestaciones eliminadas antes de este cambio
    db.add(Pago(usuario_id=user.id, paciente_id=paciente.id, monto=0, medio_pago="efectivo", fecha=hoy_argentina()))
    db.commit()
    assert client.delete(f"/v1/pacientes/{paciente.id}").status_code == 204
    assert db.query(Pago).count() == 0


# ---------------------------------------------------------------------------
# Fusión de pacientes
# ---------------------------------------------------------------------------

def test_fusionar_conserva_todo(client, db, user, tratamiento):
    principal = _paciente(
        db, user, dni="CSV-1700000000-1234", telefono="111", alergias="Penicilina",
        observaciones_medicas="Hipertenso", tratamientos_previos=[{"diente": 11, "descripcion": "Corona"}],
    )
    duplicado = _paciente(
        db, user, dni="30111222", telefono="222", alergias="Látex", medicamentos_actuales="Enalapril",
        observaciones_medicas="hipertenso", contacto_emergencia="Marta 333", numero_afiliado="A-55",
        tratamientos_previos=[{"diente": 11, "descripcion": "Corona"}, {"diente": 21, "descripcion": "Perno"}],
    )
    consulta = _consulta(db, user, duplicado, tratamiento)
    presupuesto = _presupuesto(db, user, duplicado)
    turno = Turno(
        usuario_id=user.id, paciente_id=duplicado.id, fecha=date(2027, 1, 10),
        hora_inicio=time(10), hora_fin=time(10, 30), duracion_minutos=30,
    )
    db.add(turno)
    db.commit()
    duplicado_id = duplicado.id

    respuesta = client.post(f"/v1/pacientes/{principal.id}/merge/{duplicado_id}")
    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos["dni"] == "30111222"
    assert datos["telefono"] == "111"
    assert datos["alergias"] == "Penicilina\nLátex"
    assert datos["medicamentos_actuales"] == "Enalapril"
    assert datos["observaciones_medicas"] == "Hipertenso"
    assert datos["contacto_emergencia"] == "Marta 333"
    assert datos["numero_afiliado"] == "A-55"
    assert [t["diente"] for t in datos["tratamientos_previos"]] == [11, 21]

    db.expire_all()
    assert db.get(Paciente, duplicado_id) is None
    assert db.get(Turno, turno.id).paciente_id == principal.id
    assert db.get(Consulta, consulta.id).paciente_id == principal.id
    assert db.get(Presupuesto, presupuesto.id).paciente_id == principal.id
    assert {p.paciente_id for p in db.query(Pago)} == {principal.id}


def test_fusionar_no_descarta_datos_medicos_parecidos(client, db, user):
    principal = _paciente(db, user, dni="30111222", alergias="Sin alergia a la penicilina")
    duplicado = _paciente(db, user, dni="30111333", alergias="Penicilina\nsin alergia a la PENICILINA")
    datos = client.post(f"/v1/pacientes/{principal.id}/merge/{duplicado.id}").json()
    assert datos["alergias"] == "Sin alergia a la penicilina\nPenicilina"


def test_no_se_fusiona_consigo_mismo(client, db, user):
    paciente = _paciente(db, user)
    respuesta = client.post(f"/v1/pacientes/{paciente.id}/merge/{paciente.id}")
    assert respuesta.status_code == 400
    assert client.get(f"/v1/pacientes/{paciente.id}").status_code == 200


def test_fusion_que_no_entra_no_pierde_nada(client, db, user):
    principal = _paciente(db, user, dni="30111222", alergias="a" * 600)
    duplicado = _paciente(db, user, dni="30111333", alergias="b" * 600)
    assert client.post(f"/v1/pacientes/{principal.id}/merge/{duplicado.id}").status_code == 409
    assert client.get(f"/v1/pacientes/{duplicado.id}").json()["alergias"] == "b" * 600


def test_no_se_fusiona_un_paciente_de_otro_profesional(client, db, user):
    propio = _paciente(db, user)
    ajeno = _paciente(db, _usuario(db, "otro"))
    assert client.post(f"/v1/pacientes/{propio.id}/merge/{ajeno.id}").status_code == 404


# ---------------------------------------------------------------------------
# Pagos y saldos
# ---------------------------------------------------------------------------

def test_borrar_el_ultimo_pago_deja_la_deuda(client, db, user, tratamiento):
    paciente = _paciente(db, user)
    consulta = _consulta(db, user, paciente, tratamiento, monto=50000, abonado=50000)
    pago = client.get("/v1/pagos/", params={"consulta_id": consulta.id}).json()[0]

    assert client.delete(f"/v1/pagos/{pago['id']}").status_code == 204
    assert client.delete(f"/v1/pagos/{pago['id']}").status_code == 404

    actual = client.get(f"/v1/consultas/{consulta.id}").json()
    assert (actual["monto_abonado"], actual["saldo"]) == (0, 50000)
    assert client.get("/v1/pagos/resumen").json()["total_por_cobrar"] == 50000
    assert client.get("/v1/pagos/").json() == []
    assert AnalyticsService.get_resumen(db, user.id)["ingreso_total"] == 0

    # Se puede volver a cobrar
    nuevo = client.post("/v1/pagos/", json={"paciente_id": paciente.id, "consulta_id": consulta.id, "monto": 50000})
    assert nuevo.status_code == 200
    assert nuevo.json()["fecha"] == hoy_argentina().isoformat()
    assert client.get(f"/v1/consultas/{consulta.id}").json()["saldo"] == 0


def test_consulta_sin_registro_de_pagos_sigue_cobrada(client, db, user, tratamiento):
    consulta = _consulta_vieja(db, user, _paciente(db, user), tratamiento)
    actual = client.get(f"/v1/consultas/{consulta.id}").json()
    assert (actual["monto_abonado"], actual["saldo"]) == (40000, 0)
    assert client.get("/v1/pagos/resumen").json()["total_por_cobrar"] == 0


def test_la_marca_interna_no_se_borra(client, db, user, tratamiento):
    consulta = _consulta(db, user, _paciente(db, user), tratamiento, abonado=0)
    marca = db.query(Pago).filter(Pago.consulta_id == consulta.id).one()
    assert client.delete(f"/v1/pagos/{marca.id}").status_code == 404
    assert client.get(f"/v1/consultas/{consulta.id}").json()["saldo"] == 50000


def test_no_se_paga_de_mas(client, db, user, tratamiento):
    paciente = _paciente(db, user)
    consulta = _consulta(db, user, paciente, tratamiento, monto=50000, abonado=20000)
    pago = {"paciente_id": paciente.id, "consulta_id": consulta.id, "monto": 30000}
    assert client.post("/v1/pagos/", json=pago).status_code == 200
    assert client.post("/v1/pagos/", json=pago).status_code == 422


def test_pago_y_aceptar_bloquean_la_fila(db, user, tratamiento, monkeypatch):
    """SQLite ignora el FOR UPDATE: se mira que la consulta lo pida para PostgreSQL."""
    paciente = _paciente(db, user)
    consulta = _consulta(db, user, paciente, tratamiento)
    presupuesto = _presupuesto(db, user, paciente)
    bloqueadas = []
    ejecutar = db.execute

    def espiar(sentencia, *args, **kwargs):
        sql = str(sentencia.compile(dialect=postgresql.dialect()))
        if "FOR UPDATE" in sql:
            assert "JOIN" not in sql
            bloqueadas.append(sentencia.get_final_froms()[0].name)
        return ejecutar(sentencia, *args, **kwargs)

    monkeypatch.setattr(db, "execute", espiar)
    PagosService.create_pago(
        db, PagoCreate(paciente_id=paciente.id, consulta_id=consulta.id, monto=100), user.id
    )
    PresupuestosService.aceptar(db, presupuesto.id, PresupuestoAceptar(monto_abonado=0), user.id)
    assert bloqueadas == ["consultas", "presupuestos"]


def test_cambiar_el_paciente_mueve_los_pagos(client, db, user, tratamiento):
    equivocado = _paciente(db, user)
    correcto = _paciente(db, user, nombre="Ana", dni="28999888")
    consulta = _consulta(db, user, equivocado, tratamiento)
    assert client.patch(f"/v1/consultas/{consulta.id}", json={"paciente_id": correcto.id}).status_code == 200
    assert client.get("/v1/pagos/", params={"paciente_id": equivocado.id}).json() == []
    assert len(client.get("/v1/pagos/", params={"paciente_id": correcto.id}).json()) == 1


# ---------------------------------------------------------------------------
# Presupuestos
# ---------------------------------------------------------------------------

def test_aceptar_dos_veces(client, db, user, tratamiento):
    presupuesto = _presupuesto(db, user, _paciente(db, user))
    ruta = f"/v1/presupuestos/{presupuesto.id}/aceptar"
    assert client.post(ruta, json={"monto_abonado": 10000}).status_code == 200
    segunda = client.post(ruta, json={"monto_abonado": 10000})
    assert segunda.status_code == 409
    assert db.query(Consulta).count() == 1
    assert db.query(Pago).count() == 1


def test_eliminar_la_prestacion_reabre_el_presupuesto(client, db, user, tratamiento):
    presupuesto = _presupuesto(db, user, _paciente(db, user))
    ruta = f"/v1/presupuestos/{presupuesto.id}"
    consulta = client.post(f"{ruta}/aceptar", json={"monto_abonado": 6000}).json()
    client.post("/v1/pagos/", json={
        "paciente_id": consulta["paciente_id"], "consulta_id": consulta["id"], "monto": 4000,
    })
    assert client.delete(f"/v1/consultas/{consulta['id']}").status_code == 204

    actual = client.get(ruta).json()
    assert (actual["estado"], actual["consulta_id"]) == ("vigente", None)
    assert client.patch(ruta, json={"titulo": "Corona nueva"}).status_code == 200

    # Lo pagado antes no se pierde: cuenta para la prestación nueva
    assert client.post(f"{ruta}/aceptar", json={"monto_abonado": 95000}).status_code == 422
    nueva = client.post(f"{ruta}/aceptar", json={"monto_abonado": 0}).json()
    assert (nueva["monto_abonado"], nueva["saldo"]) == (10000, 90000)


def test_presupuesto_que_ya_estaba_trabado_se_destraba(client, db, user):
    presupuesto = _presupuesto(db, user, _paciente(db, user))
    db.get(Presupuesto, presupuesto.id).estado = "aceptado"
    db.commit()
    assert client.get("/v1/presupuestos/").json()[0]["estado"] == "vigente"
    assert client.delete(f"/v1/presupuestos/{presupuesto.id}").status_code == 204


def test_no_se_marca_aceptado_editando(client, db, user):
    presupuesto = _presupuesto(db, user, _paciente(db, user))
    assert client.patch(f"/v1/presupuestos/{presupuesto.id}", json={"estado": "aceptado"}).status_code == 422
    assert client.patch(f"/v1/presupuestos/{presupuesto.id}", json={"estado": "rechazado"}).status_code == 200


def test_listar_presupuestos_solo_guarda_si_cambio_algo(engine, db, user):
    paciente = _paciente(db, user)
    for _ in range(3):
        _presupuesto(db, user, paciente)
    user_id = user.id
    db.expire_all()

    def listar():
        return PresupuestosService.list_presupuestos(db, user_id)

    _, sentencias = _contar_consultas_sql(engine, listar)
    assert len(sentencias) == 2  # la lista y el total

    vencido = _presupuesto(db, user, paciente, fecha_emision=hoy_argentina() - timedelta(days=60))
    db.get(Presupuesto, vencido.id).estado = "vigente"
    db.commit()
    (items, _), sentencias = _contar_consultas_sql(engine, listar)
    assert {i.id: i.estado for i in items}[vencido.id] == "vencido"
    assert len(sentencias) == 4  # la lista, el UPDATE, la relectura y el total


def test_catalogo_con_nombres_repetidos(client, db, user, catalogo):
    for codigo in ("COR1", "COR2"):
        db.add(Prestacion(codigo=codigo, nombre="Corona", categoria="protesis", tiempo_estimado_min=60))
    db.commit()
    presupuesto = _presupuesto(db, user, _paciente(db, user))
    assert client.post(f"/v1/presupuestos/{presupuesto.id}/aceptar", json={}).status_code == 200
    primera = db.query(Prestacion).filter(Prestacion.codigo == "COR1").one()
    assert db.query(PrestacionUsuario).one().prestacion_id == primera.id


# ---------------------------------------------------------------------------
# Filtros y rutas
# ---------------------------------------------------------------------------

def test_filtros_por_insumo_y_prestacion(client, db, user, tratamiento):
    guantes = InsumoBasico(codigo="GUA01", nombre="Guantes", categoria="descartable", unidad_medida="caja")
    resina = InsumoBasico(codigo="RES01", nombre="Resina", categoria="material_restaurador", unidad_medida="gr")
    db.add_all([guantes, resina])
    db.flush()
    for insumo in (guantes, resina):
        db.add(Compra(
            usuario_id=user.id, insumo_basico_id=insumo.id, cantidad=1, precio_total_ars=10,
            fecha_compra=date(2026, 12, 1),
        ))
    db.commit()

    compras = client.get("/v1/compras/", params={"insumo_q": "guan"})
    assert [c["insumo_basico_id"] for c in compras.json()] == [guantes.id]
    assert compras.headers["X-Total-Count"] == "1"

    for q, cantidad in (("consulta", 1), ("PRE001", 1), ("limp", 1), ("nada", 0)):
        respuesta = client.get("/v1/prestaciones-usuario/", params={"q": q})
        assert len(respuesta.json()) == cantidad, q
        assert respuesta.headers["X-Total-Count"] == str(cantidad), q


def test_busqueda_y_vista_de_consultas_responden(client, db, user, tratamiento):
    consulta = _consulta(db, user, _paciente(db, user), tratamiento)
    busqueda = client.get("/v1/consultas/busqueda", params={"paciente": "juan perez"})
    vista = client.get("/v1/consultas/vista", params={"mostrar_desde": "Este mes"})
    for respuesta in (busqueda, vista):
        assert respuesta.status_code == 200
        assert [c["id"] for c in respuesta.json()] == [consulta.id]
    assert client.get(f"/v1/consultas/{consulta.id}").status_code == 200
    assert client.get("/v1/consultas/999999").status_code == 404
    assert client.get("/v1/consultas/", params={"paciente_q": "Pérez Juan"}).json()[0]["id"] == consulta.id


# ---------------------------------------------------------------------------
# Importación CSV
# ---------------------------------------------------------------------------

def _importar(db, user, texto, **columnas):
    return ImportCsvService.importar_csv(
        db, user.id, texto.encode(), "paciente", "tratamiento", "monto", **columnas
    )


def test_importar_dni_temporales_unicos(db, user, catalogo, monkeypatch):
    # Aunque todo caiga en el mismo segundo y con el mismo hash
    monkeypatch.setattr("time.time", lambda: 1_700_000_000)
    monkeypatch.setattr(import_csv, "hash", lambda _: 1, raising=False)
    filas = "\n".join(f"Persona Numero{i},Consulta,1000" for i in range(20))
    resultado = _importar(db, user, f"paciente,tratamiento,monto\n{filas}")

    assert resultado["migrados"] == 20
    pacientes = db.query(Paciente).all()
    assert len({p.dni for p in pacientes}) == 20
    assert {p.apellido for p in pacientes} == {f"Numero{i}" for i in range(20)}
    assert all(p.dni.startswith("CSV-") and len(p.dni) <= 20 for p in pacientes)


def test_importar_una_fila_mala_falla_sola(db, user, catalogo, monkeypatch):
    crear = ImportCsvService._obtener_prestacion_usuario

    def falla_en_la_base(db, usuario_id, nombre):
        if nombre == "Explota":
            # Ya se creó el paciente de esta fila: tiene que deshacerse
            db.add(PrestacionUsuario(usuario_id=usuario_id, prestacion_id=99999, nombre_personalizado=nombre))
            db.flush()
        return crear(db, usuario_id, nombre)

    monkeypatch.setattr(ImportCsvService, "_obtener_prestacion_usuario", staticmethod(falla_en_la_base))
    texto = (
        "paciente,tratamiento,monto,fecha\n"      # 1
        "Juan Perez,Consulta,$1.000,03/12/2026\n"  # 2
        "\n"                                       # 3
        "Ana Lopez,Explota,2000,03/12/2026\n"      # 4
        "Luis Diaz,Consulta,3000,no es fecha\n"    # 5
        "Luis Diaz,Consulta,3000,\n"               # 6
        ",,,\n"                                    # 7
        "Eva Gil,Consulta,abc,03/12/2026\n"        # 8
        "Eva Gil,Consulta,1,03/12/2026,de mas\n"   # 9
        "Eva Gil,Consulta,,03/12/2026\n"           # 10
        "Juan Perez,Consulta,$1.000,03/12/2026\n"  # 11, repetida
        "Eva Gil,Consulta,4000,04/12/2026\n"       # 12
    )
    resultado = _importar(db, user, texto, col_fecha="fecha")

    assert [e["fila"] for e in resultado["filas_con_error"]] == [4, 5, 6, 8, 9, 10]
    motivos = {e["fila"]: e["motivo"] for e in resultado["filas_con_error"]}
    assert motivos[4] == import_csv.ERROR_AL_GUARDAR
    assert "Fecha inválida" in motivos[5]
    assert (resultado["migrados"], resultado["duplicados"], resultado["errores"]) == (2, 1, 6)
    assert resultado["total_ars"] == 5000

    db.rollback()  # lo informado tiene que estar guardado de verdad
    assert {float(c.monto_ars) for c in db.query(Consulta)} == {1000, 4000}
    assert {p.nombre for p in db.query(Paciente)} == {"Juan", "Eva"}

    # Al reintentar, las filas que habían fallado no quedan como duplicadas
    monkeypatch.setattr(ImportCsvService, "_obtener_prestacion_usuario", staticmethod(crear))
    reintento = _importar(db, user, texto, col_fecha="fecha")
    assert (reintento["migrados"], reintento["duplicados"]) == (1, 3)


def _guardado(db):
    return {(c.paciente.nombre, c.paciente.apellido, float(c.monto_ars)) for c in db.query(Consulta)}


def test_importar_separado_por_punto_y_coma(db, user, catalogo):
    texto = (
        '"paciente";tratamiento ; monto;"notas, varias"\r\n'
        "Juan Perez;Consulta;40.000;a, b, c\r\n"
        '"Lopez; Ana";Consulta;"1.500,50";\r\n'
        "Eva Gil;Consulta;5;x;de mas\r\n"
    )
    resultado = _importar(db, user, texto)
    assert _guardado(db) == {("Juan", "Perez", 40000), ("Lopez;", "Ana", 1500.5)}
    assert [e["fila"] for e in resultado["filas_con_error"]] == [4]


def test_importar_filas_entre_comillas(db, user, catalogo):
    texto = (
        "paciente,tratamiento,monto\n"
        '"Pérez, Juan",Consulta,"30.000,50"\n'            # bien escrita
        '"Ana","Consulta","2000"\n'                       # bien escrita
        '"Daira Baez (transf),Consulta,""$100.000"""\n'   # toda la fila entre comillas
    )
    resultado = _importar(db, user, texto)
    assert resultado["errores"] == 0
    assert _guardado(db) == {
        ("Pérez,", "Juan", 30000.5), ("Ana", "", 2000), ("Daira", "Baez (transf)", 100000),
    }


def test_importar_montos_con_punto_de_miles(db, user, catalogo):
    # Toda la columna parece decimal: pandas la leía como 40.0 y 15.5
    resultado = _importar(db, user, "paciente,tratamiento,monto\nJuan P,Consulta,40.000\nAna L,Consulta,15.500")
    assert resultado["total_ars"] == 55500


def test_importar_sin_columna_de_fecha_usa_hoy(db, user, catalogo):
    _importar(db, user, "paciente,tratamiento,monto\nJuan Perez,Consulta,1000")
    assert db.query(Consulta).one().fecha_consulta == hoy_argentina()


def test_importar_topea_el_detalle(db, user, catalogo):
    filas = "\n".join("Juan Perez,Consulta,nada" for _ in range(250))
    resultado = _importar(db, user, f"paciente,tratamiento,monto\n{filas}")
    assert resultado["errores"] == 250
    assert len(resultado["filas_con_error"]) == 200


def test_fecha_que_no_se_entiende_da_error():
    for valor in ("no es fecha", "31/02/2025", "1/1", "", None):
        with pytest.raises(ValueError):
            normalizar_fecha_flexible(valor)
    assert normalizar_fecha_flexible("03/12/2026").startswith("2026-12-03")


def _subir(client, contenido, nombre="datos.csv", **columnas):
    datos = {"col_paciente": "paciente", "col_tratamiento": "tratamiento", "col_monto": "monto", **columnas}
    return client.post("/v1/import/", files={"file": (nombre, contenido, "text/csv")}, data=datos)


def test_ruta_de_importacion(client, catalogo):
    respuesta = _subir(client, b"paciente,tratamiento,monto\nJuan Perez,Consulta,1000")
    assert respuesta.status_code == 200
    assert respuesta.json() == {
        "migrados": 1, "errores": 0, "duplicados": 0, "total_ars": 1000, "filas_con_error": [],
    }


@pytest.mark.parametrize("contenido, nombre", [
    (b"x", "datos.xlsx"),
    (b"", "datos.csv"),
    (b"\n\n", "datos.csv"),
    (b"otra,cosa\n1,2", "datos.csv"),
    (b"paciente,tratamiento,monto\nJuan,Consulta,1000,", "datos.csv"),
    (b"paciente\ttratamiento\tmonto\nJuan\tConsulta\t1000", "datos.csv"),
])
def test_ruta_de_importacion_archivo_invalido(client, catalogo, contenido, nombre):
    respuesta = _subir(client, contenido, nombre)
    assert respuesta.status_code == 400
    assert isinstance(respuesta.json()["detail"], str)


def test_ruta_de_importacion_no_muestra_el_error_interno(client, catalogo, monkeypatch):
    def explota(*args, **kwargs):
        raise OperationalError("SELECT secreto FROM pacientes", {}, Exception("conexión caída"))

    monkeypatch.setattr(ImportCsvService, "importar_csv", staticmethod(explota))
    respuesta = _subir(client, b"paciente,tratamiento,monto\nJuan,Consulta,1000")
    assert respuesta.status_code == 500
    assert "SELECT" not in respuesta.text and "conexión" not in respuesta.text
