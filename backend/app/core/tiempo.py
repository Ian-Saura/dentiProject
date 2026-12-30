"""Fecha y hora del consultorio.

El servidor corre en UTC y los consultorios trabajan con hora de Argentina
(UTC-3, sin horario de verano). `date.today()` y `datetime.utcnow().date()`
dan el día siguiente entre las 21:00 y las 24:00 de Argentina, así que todo
lo que sea "hoy" para el usuario (fecha de un pago, de un presupuesto, turnos
de hoy, vencimientos) tiene que salir de acá.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

ZONA_ARGENTINA = timezone(timedelta(hours=-3))


def ahora_argentina() -> datetime:
    """Fecha y hora actuales en Argentina, sin zona (igual que las fechas y horas guardadas)."""
    return datetime.now(ZONA_ARGENTINA).replace(tzinfo=None)


def hoy_argentina() -> date:
    """Fecha de hoy en Argentina."""
    return ahora_argentina().date()
