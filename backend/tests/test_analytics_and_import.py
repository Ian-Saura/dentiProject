from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy.orm import Session

from app.models import Consulta, Prestacion, Usuario
from app.models.consultas import MedioPago
from app.schemas import ConsultaCreate, PacienteCreate, PrestacionUsuarioCreate
from app.services import AnalyticsService, CostosService, CalculadoraService, ImportCsvService
from app.services.analytics import _ingreso_consulta
from app.services.consultas import ConsultasService
from app.services.pacientes import PacientesService
from app.services.prestaciones_usuario import PrestacionesUsuarioService


@pytest.fixture
def test_user(db: Session) -> Usuario:
    user = Usuario(
        username="testuser2",
        password_hash="hash",
        nombre="Test",
        apellido="User",
        email="test2@example.com",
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
        codigo="ANL001",
        nombre="Consulta",
        categoria="diagnostico",
        tiempo_estimado_min=30,
        complejidad="baja",
    )
    db.add(prestacion)
    db.commit()
    db.refresh(prestacion)
    return prestacion


def test_ingreso_consulta_parcial_usa_lo_cobrado():
    consulta = SimpleNamespace(id=1, monto_ars=200)
    assert _ingreso_consulta(consulta, {1: 50.0}) == 50.0


def test_ingreso_consulta_legacy_sin_pagos_usa_monto_ars():
    consulta = SimpleNamespace(id=2, monto_ars=400)
    assert _ingreso_consulta(consulta, {}) == 400.0


def test_analytics_resumen(db: Session, test_user: Usuario):
    resumen = AnalyticsService.get_resumen(db, test_user.id)
    assert "total_consultas" in resumen
    assert "ingreso_total" in resumen
    assert "promedio_consulta" in resumen
    assert "tratamiento_popular" in resumen
    assert "ingresos_mes" in resumen


def test_costos_analisis(db: Session, test_user: Usuario):
    analisis = CostosService.analisis_costos(db, test_user.id)
    assert "costo_hora_ars" in analisis
    assert "costo_equipos_anual" in analisis
    assert "costo_gastos_anual" in analisis
    assert "costo_total_anual" in analisis
    assert "horas_anuales" in analisis


def test_calculadora_recomendaciones(db: Session, test_user: Usuario):
    recomendaciones = CalculadoraService.recomendaciones(db, test_user.id, 2.0, 5000.0, False)
    assert len(recomendaciones) == 4
    for rec in recomendaciones:
        assert "margen" in rec
        assert "precio" in rec
        assert "ganancia" in rec


def test_import_csv(db: Session, test_user: Usuario):
    csv_content = b"paciente,tratamiento,monto\nJuan Perez,Consulta,1000\nAna Lopez,Operatoria,2000"
    result = ImportCsvService.importar_csv(
        db, test_user.id, csv_content, "paciente", "tratamiento", "monto"
    )
    assert result["migrados"] >= 0
    assert result["errores"] >= 0
    assert "total_ars" in result


def test_ingreso_total_usa_monto_cobrado_no_tratamiento(
    db: Session, test_user: Usuario, test_prestacion: Prestacion
):
    paciente = PacientesService.create_paciente(
        db, PacienteCreate(nombre="Ana", apellido="Lopez", dni="30111222"), test_user.id
    )
    prestacion = PrestacionesUsuarioService.create_prestacion_usuario(
        db,
        PrestacionUsuarioCreate(prestacion_id=test_prestacion.id, nombre_personalizado="Corona"),
        test_user.id,
    )
    ConsultasService.create_consulta(
        db,
        ConsultaCreate(
            paciente_id=paciente.id,
            prestacion_usuario_id=prestacion.id,
            fecha_consulta=date.today(),
            monto_ars=200,
            monto_abonado=50,
            medio_pago="efectivo",
        ),
        test_user.id,
    )

    resumen = AnalyticsService.get_resumen(db, test_user.id)
    assert resumen["ingreso_total"] == 50
    assert resumen["ingresos_mes"] == 50
    assert resumen["promedio_consulta"] == 50

    kpis = AnalyticsService.get_kpis(db, test_user.id)
    assert kpis["ingreso_promedio_diario"] == round(50 / 30, 2)


def test_ingreso_total_consulta_legacy_sin_pagos_cuenta_monto_ars(
    db: Session, test_user: Usuario, test_prestacion: Prestacion
):
    paciente = PacientesService.create_paciente(
        db, PacienteCreate(nombre="Juan", apellido="Perez", dni="20111222"), test_user.id
    )
    prestacion = PrestacionesUsuarioService.create_prestacion_usuario(
        db,
        PrestacionUsuarioCreate(prestacion_id=test_prestacion.id, nombre_personalizado="Legacy"),
        test_user.id,
    )
    consulta = Consulta(
        paciente_id=paciente.id,
        prestacion_usuario_id=prestacion.id,
        usuario_id=test_user.id,
        fecha_consulta=date.today(),
        monto_ars=400,
        medio_pago=MedioPago.efectivo,
    )
    db.add(consulta)
    db.commit()

    resumen = AnalyticsService.get_resumen(db, test_user.id)
    assert resumen["ingreso_total"] == 400
    assert resumen["ingresos_mes"] == 400
