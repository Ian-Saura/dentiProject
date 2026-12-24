"""Horarios que se le ofrecen al paciente en la reserva pública."""
from datetime import date, datetime, time
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services import turnos_service
from app.services.turnos_service import TurnosService

HOY = date(2026, 12, 23)
MANANA = date(2026, 12, 24)


@pytest.fixture
def consultorio(monkeypatch):
    """Consultorio que atiende de 8 a 12, sin turnos tomados, un miércoles a las 10:10."""
    config = SimpleNamespace(
        activo=True,
        duraciones_permitidas=[30],
        dias_anticipacion_min=0,
        dias_anticipacion_max=30,
        dias_bloqueados=[],
        horarios_atencion={},
        hora_inicio_dia="08:00",
        hora_fin_dia="12:00",
        intervalo_descanso_minutos=0,
    )
    monkeypatch.setattr(turnos_service.turnos_repo, "get_configuracion_turnos", lambda db, usuario_id: config)
    monkeypatch.setattr(turnos_service.turnos_repo, "check_disponibilidad", lambda **kwargs: True)
    monkeypatch.setattr(turnos_service, "ahora_consultorio", lambda: datetime(2026, 12, 23, 10, 10))
    return config


def _horas(respuesta, fecha):
    return [slot.hora_inicio for slot in respuesta.slots if slot.fecha == fecha]


def test_no_se_ofrecen_horarios_de_hoy_que_ya_pasaron(consultorio):
    respuesta = TurnosService.obtener_slots_disponibles(None, 1, HOY, MANANA, 30)

    assert _horas(respuesta, HOY) == [time(10, 30), time(11, 0), time(11, 30)]
    assert _horas(respuesta, MANANA)[0] == time(8, 0)
    assert len(_horas(respuesta, MANANA)) == 8


def test_no_se_puede_reservar_un_horario_de_hoy_que_ya_paso(consultorio):
    with pytest.raises(HTTPException) as error:
        TurnosService.validar_turno_publico(None, 1, HOY, time(9, 0), 30)

    assert error.value.status_code == 400
    assert "ya pasó" in error.value.detail


def test_un_horario_de_hoy_mas_tarde_se_puede_reservar(consultorio):
    assert TurnosService.validar_turno_publico(None, 1, HOY, time(11, 0), 30)
