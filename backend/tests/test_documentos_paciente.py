"""Lo que recibe el paciente: mensajes de turnos y PDF de presupuesto. Sin base de datos ni Twilio."""
import re
from datetime import date, datetime, timedelta
from types import SimpleNamespace

from app.services import mensajes_paciente as m
from app.models.usuarios import Especialidad
from app.services.presupuesto_pdf import build_presupuesto_pdf, etiqueta_especialidad, numero_presupuesto

MARTES = datetime(2027, 1, 5, 10, 30)


def test_nombre_profesional_sin_tratamiento_generico():
    assert m.nombre_profesional(SimpleNamespace(nombre="Ana", apellido="Martínez")) == "Ana Martínez"
    assert m.nombre_profesional(SimpleNamespace(nombre="Ana", apellido=None)) == "Ana"
    assert m.nombre_profesional(None) == "tu profesional"


def test_confirmacion_whatsapp_dice_dia_fecha_y_hora():
    texto = m.confirmacion_whatsapp("Lucía Benítez", MARTES, "Ana Martínez")
    assert texto.startswith("Hola Lucía, tu turno quedó agendado.")
    assert "*Martes 5 de enero a las 10:30*" in texto
    assert "Con Ana Martínez" in texto
    assert "Dr/a" not in texto


def test_saludo_sin_nombre_del_paciente():
    assert m.confirmacion_whatsapp("paciente", MARTES, "Ana").startswith("Hola, tu turno")
    assert m.confirmacion_whatsapp("", MARTES, "Ana").startswith("Hola, tu turno")


def test_cancelacion_con_y_sin_motivo():
    con_motivo = m.cancelacion_whatsapp("Lucía", MARTES, "Ana Martínez", "Corte de luz en el consultorio.")
    assert "tu turno del martes 5 de enero a las 10:30 con Ana Martínez fue cancelado" in con_motivo
    assert "Motivo: Corte de luz en el consultorio.\n" in con_motivo
    assert ".." not in con_motivo

    sin_motivo = m.cancelacion_whatsapp("Lucía", MARTES, "Ana Martínez", "  ")
    assert "Motivo" not in sin_motivo
    assert sin_motivo.endswith("Escribinos para coordinar un nuevo horario.")


def test_sms_cortos_y_sin_tildes():
    for texto in (
        m.recordatorio_sms("Lucía", MARTES, "Ana Martínez"),
        m.confirmacion_sms("Lucía", MARTES, "Ana Martínez"),
        m.cancelacion_sms("Lucía", MARTES, "Ana Martínez", "Reprogramación"),
    ):
        assert len(texto) <= 160
        assert not set(texto) & set("áéíóúÁÉÍÓÚ¡¿")
    assert "mar 05/01 a las 10:30" in m.recordatorio_sms("Lucía", MARTES, "Ana Martínez")
    assert "Muñoz" in m.recordatorio_sms("Lucía", MARTES, "Ana Muñoz")


def _presupuesto(estado="vigente", items=None, observaciones=None):
    hoy = date(2026, 12, 23)
    items = items or [
        SimpleNamespace(categoria="prestacion", descripcion="Corona & perno <definitivo>", cantidad=1,
                        precio_unitario=320000, subtotal=320000),
        SimpleNamespace(categoria="material", descripcion="Provisorio", cantidad=2, precio_unitario=18500.5,
                        subtotal=37001),
    ]
    return SimpleNamespace(
        id=12, fecha_emision=hoy, fecha_vencimiento=hoy + timedelta(days=15), dias_validez=15, estado=estado,
        titulo="Rehabilitación <pieza 16> & corona", nombre_profesional=None, matricula_profesional="MN 45.678",
        observaciones=observaciones, items=items,
        paciente=SimpleNamespace(nombre="Lucía", apellido="Benítez", dni="30111222"),
    )


USUARIO = SimpleNamespace(nombre="Ana", apellido="Martínez", especialidad="odontologia")


def test_presupuesto_pdf_con_caracteres_especiales():
    presupuesto = _presupuesto(observaciones="50 % al iniciar\nResto < 30 días & sin interés")
    pdf = build_presupuesto_pdf(presupuesto, USUARIO, 357001)
    assert pdf[:4] == b"%PDF"
    assert numero_presupuesto(presupuesto) == "PRE-2026-0012"


def test_presupuesto_pdf_vencido_sin_items_ni_dni():
    presupuesto = _presupuesto(estado="vencido", items=[])
    presupuesto.items = []
    presupuesto.paciente.dni = None
    assert build_presupuesto_pdf(presupuesto, USUARIO, 0)[:4] == b"%PDF"


def test_presupuesto_pdf_largo_ocupa_varias_paginas():
    items = [
        SimpleNamespace(categoria="prestacion", descripcion=f"Restauración pieza {n}", cantidad=1,
                        precio_unitario=45000, subtotal=45000)
        for n in range(60)
    ]
    pdf = build_presupuesto_pdf(_presupuesto(items=items), USUARIO, 60 * 45000)
    assert len(re.findall(rb"/Type\s*/Page(?!s)", pdf)) >= 3


def test_especialidad_se_muestra_con_su_nombre_y_no_como_enum():
    assert etiqueta_especialidad(SimpleNamespace(especialidad=Especialidad.odontologia)) == "Odontología"
    assert etiqueta_especialidad(SimpleNamespace(especialidad="kinesiologia")) == "Kinesiología"
    assert etiqueta_especialidad(SimpleNamespace(especialidad=None)) == ""
