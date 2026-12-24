from datetime import date, timedelta

import pytest
from sqlalchemy.orm import Session

from app.models import Prestacion, Usuario
from app.schemas import (
    ConsultaCreate,
    PacienteCreate,
    PagoCreate,
    PresupuestoAceptar,
    PresupuestoCreate,
    PresupuestoItemCreate,
    PresupuestoUpdate,
)
from app.services.consultas import ConsultasService
from app.services.pacientes import PacientesService
from app.services.pagos import PagosService
from app.services.presupuestos import PresupuestosService


@pytest.fixture
def test_user(db: Session) -> Usuario:
    user = Usuario(
        username="presu_user",
        password_hash="hash",
        nombre="Sofia",
        apellido="Test",
        email="sofia.presu@example.com",
        especialidad="odontologia",
        plan="trial",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def test_prestacion(db: Session) -> Prestacion:
    prestacion = Prestacion(
        codigo="PRE001",
        nombre="Consulta",
        categoria="diagnostico",
        tiempo_estimado_min=30,
        complejidad="baja",
    )
    db.add(prestacion)
    db.commit()
    db.refresh(prestacion)
    return prestacion


@pytest.fixture
def paciente(db: Session, test_user: Usuario):
    return PacientesService.create_paciente(
        db,
        PacienteCreate(nombre="Ana", apellido="Lopez", dni="30111222"),
        test_user.id,
    )


def _presupuesto_dto(paciente_id: int) -> PresupuestoCreate:
    return PresupuestoCreate(
        paciente_id=paciente_id,
        titulo="Corona sobre implante",
        dias_validez=15,
        observaciones="Incluye laboratorio",
        items=[
            PresupuestoItemCreate(
                categoria="prestacion",
                descripcion="Corona zirconio",
                cantidad=1,
                precio_unitario=80000,
            ),
            PresupuestoItemCreate(
                categoria="material",
                descripcion="Pilar",
                cantidad=1,
                precio_unitario=20000,
            ),
            PresupuestoItemCreate(
                categoria="mano_obra",
                descripcion="Honorarios",
                cantidad=1,
                precio_unitario=30000,
            ),
        ],
    )


def test_presupuesto_crud_y_total(db: Session, test_user: Usuario, paciente):
    created = PresupuestosService.create_presupuesto(db, _presupuesto_dto(paciente.id), test_user.id)
    assert created.titulo == "Corona sobre implante"
    assert created.total == 130000
    assert created.estado == "vigente"
    assert created.fecha_vencimiento == created.fecha_emision + timedelta(days=15)
    assert len(created.items) == 3

    listed, total = PresupuestosService.list_presupuestos(db, test_user.id, paciente_id=paciente.id)
    assert total == 1
    assert listed[0].id == created.id

    updated = PresupuestosService.update_presupuesto(
        db,
        created.id,
        PresupuestoUpdate(dias_validez=30),
        test_user.id,
    )
    assert updated.dias_validez == 30
    assert updated.fecha_vencimiento == updated.fecha_emision + timedelta(days=30)


def test_sugerencias_hibridas(db: Session, test_user: Usuario, paciente):
    PresupuestosService.create_presupuesto(db, _presupuesto_dto(paciente.id), test_user.id)
    sugerencias = PresupuestosService.sugerencias(db, test_user.id, q="pilar")
    assert any(s.descripcion.lower() == "pilar" for s in sugerencias)


def test_consulta_parcial_deja_saldo(db: Session, test_user: Usuario, test_prestacion, paciente):
    from app.schemas import PrestacionUsuarioCreate
    from app.services.prestaciones_usuario import PrestacionesUsuarioService

    prestacion = PrestacionesUsuarioService.create_prestacion_usuario(
        db,
        PrestacionUsuarioCreate(prestacion_id=test_prestacion.id, nombre_personalizado="Limpieza"),
        test_user.id,
    )
    consulta = ConsultasService.create_consulta(
        db,
        ConsultaCreate(
            paciente_id=paciente.id,
            prestacion_usuario_id=prestacion.id,
            fecha_consulta=date.today(),
            monto_ars=50000,
            monto_abonado=20000,
            medio_pago="efectivo",
        ),
        test_user.id,
    )
    assert consulta.monto_abonado == 20000
    assert consulta.saldo == 30000

    resumen = PagosService.resumen(db, test_user.id, paciente_id=paciente.id)
    assert resumen.total_por_cobrar == 30000
    assert resumen.tratamientos_con_deuda == 1
    assert resumen.por_tratamiento[0].tratamiento == "Limpieza"


def test_consulta_legacy_sin_pagos_no_genera_deuda(db: Session, test_user: Usuario, test_prestacion, paciente):
    from app.models import Consulta
    from app.models.consultas import MedioPago

    consulta = Consulta(
        paciente_id=paciente.id,
        prestacion_usuario_id=test_prestacion.id,
        usuario_id=test_user.id,
        fecha_consulta=date.today(),
        monto_ars=40000,
        medio_pago=MedioPago.efectivo,
    )
    # Need a prestacion_usuario, not catalog prestacion
    from app.schemas import PrestacionUsuarioCreate
    from app.services.prestaciones_usuario import PrestacionesUsuarioService

    prestacion = PrestacionesUsuarioService.create_prestacion_usuario(
        db,
        PrestacionUsuarioCreate(prestacion_id=test_prestacion.id, nombre_personalizado="Legacy"),
        test_user.id,
    )
    consulta.prestacion_usuario_id = prestacion.id
    db.add(consulta)
    db.commit()

    loaded = ConsultasService.get_consulta(db, consulta.id, test_user.id)
    assert loaded.monto_abonado == 40000
    assert loaded.saldo == 0

    resumen = PagosService.resumen(db, test_user.id, paciente_id=paciente.id)
    assert resumen.total_por_cobrar == 0


def test_pago_no_supera_saldo(db: Session, test_user: Usuario, test_prestacion, paciente):
    from app.schemas import PrestacionUsuarioCreate
    from app.services.prestaciones_usuario import PrestacionesUsuarioService

    prestacion = PrestacionesUsuarioService.create_prestacion_usuario(
        db,
        PrestacionUsuarioCreate(prestacion_id=test_prestacion.id, nombre_personalizado="Endodoncia"),
        test_user.id,
    )
    consulta = ConsultasService.create_consulta(
        db,
        ConsultaCreate(
            paciente_id=paciente.id,
            prestacion_usuario_id=prestacion.id,
            fecha_consulta=date.today(),
            monto_ars=100000,
            monto_abonado=40000,
            medio_pago="transferencia",
        ),
        test_user.id,
    )

    pago = PagosService.create_pago(
        db,
        PagoCreate(
            paciente_id=paciente.id,
            consulta_id=consulta.id,
            monto=30000,
            medio_pago="efectivo",
        ),
        test_user.id,
    )
    assert pago.monto == 30000

    updated = ConsultasService.get_consulta(db, consulta.id, test_user.id)
    assert updated.monto_abonado == 70000
    assert updated.saldo == 30000

    with pytest.raises(ValueError, match="supera el saldo"):
        PagosService.create_pago(
            db,
            PagoCreate(
                paciente_id=paciente.id,
                consulta_id=consulta.id,
                monto=40000,
                medio_pago="efectivo",
            ),
            test_user.id,
        )


def test_aceptar_presupuesto_crea_consulta_y_sena(
    db: Session, test_user: Usuario, test_prestacion, paciente
):
    created = PresupuestosService.create_presupuesto(db, _presupuesto_dto(paciente.id), test_user.id)
    consulta = PresupuestosService.aceptar(
        db,
        created.id,
        PresupuestoAceptar(monto_abonado=13000, medio_pago="efectivo"),
        test_user.id,
    )
    assert consulta.monto_ars == 130000
    assert consulta.monto_abonado == 13000
    assert consulta.saldo == 117000
    assert consulta.presupuesto_id == created.id

    refreshed = PresupuestosService.get_presupuesto(db, created.id, test_user.id)
    assert refreshed.estado == "aceptado"
    assert refreshed.consulta_id == consulta.id

    pdf, filename = PresupuestosService.pdf_bytes(db, created.id, test_user.id)
    assert pdf[:4] == b"%PDF"
    assert str(created.id) in filename


def test_merge_mueve_presupuestos_y_pagos(db: Session, test_user: Usuario, test_prestacion):
    principal = PacientesService.create_paciente(
        db, PacienteCreate(nombre="Juan", apellido="Perez", dni="20111222"), test_user.id
    )
    duplicado = PacientesService.create_paciente(
        db, PacienteCreate(nombre="Juan", apellido="Perez", dni="20111333"), test_user.id
    )
    PresupuestosService.create_presupuesto(db, _presupuesto_dto(duplicado.id), test_user.id)

    merged = PacientesService.merge_pacientes(db, principal.id, duplicado.id, test_user.id)
    assert merged.id == principal.id

    listed, total = PresupuestosService.list_presupuestos(db, test_user.id, paciente_id=principal.id)
    assert total == 1
    assert listed[0].paciente_id == principal.id
