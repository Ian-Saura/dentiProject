"""Textos que recibe el paciente por WhatsApp y SMS.

Funciones puras: arman el mensaje y nada más, para poder probarlas sin Twilio.
"""
from __future__ import annotations

import unicodedata
from datetime import datetime
from typing import Optional

from app.services.email_templates import MESES

DIAS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")
DIAS_CORTOS = ("lun", "mar", "mié", "jue", "vie", "sáb", "dom")


def nombre_profesional(usuario) -> str:
    """Nombre completo del profesional tal como lo cargó, sin tratamientos genéricos."""
    if not usuario:
        return "tu profesional"
    partes = [getattr(usuario, "nombre", None), getattr(usuario, "apellido", None)]
    nombre = " ".join(p.strip() for p in partes if p and p.strip())
    return nombre or "tu profesional"


def dia_y_fecha(cuando: datetime) -> str:
    """martes 5 de enero"""
    return f"{DIAS[cuando.weekday()]} {cuando.day} de {MESES[cuando.month - 1]}"


def hora(cuando: datetime) -> str:
    return cuando.strftime("%H:%M")


def _para_sms(texto: str) -> str:
    """Quita tildes para que el SMS use el alfabeto básico (más barato y sin caracteres rotos)."""
    salida = []
    for caracter in texto:
        if caracter in "ñÑ":
            salida.append(caracter)
            continue
        base = unicodedata.normalize("NFKD", caracter)
        salida.append("".join(c for c in base if not unicodedata.combining(c)))
    return "".join(salida).replace("¡", "").replace("¿", "")


def _primer_nombre(nombre: Optional[str]) -> str:
    nombre = (nombre or "").strip()
    return nombre.split()[0] if nombre else ""


def _saludo(nombre: Optional[str]) -> str:
    primero = _primer_nombre(nombre)
    return f"Hola {primero}" if primero and primero.lower() != "paciente" else "Hola"


def _dia_corto(cuando: datetime) -> str:
    return f"{DIAS_CORTOS[cuando.weekday()]} {cuando.strftime('%d/%m')}"


def confirmacion_whatsapp(paciente: str, cuando: datetime, profesional: str) -> str:
    return (
        f"{_saludo(paciente)}, tu turno quedó agendado.\n\n"
        f"*{dia_y_fecha(cuando).capitalize()} a las {hora(cuando)}*\n"
        f"Con {profesional}\n\n"
        "Si no podés asistir, avisanos con tiempo para reprogramarlo."
    )


def confirmacion_sms(paciente: str, cuando: datetime, profesional: str) -> str:
    return _para_sms(
        f"{_saludo(paciente)}, tu turno quedó agendado: {_dia_corto(cuando)} a las {hora(cuando)} con {profesional}."
    )


def recordatorio_sms(paciente: str, cuando: datetime, profesional: str) -> str:
    return _para_sms(
        f"{_saludo(paciente)}, te recordamos tu turno: {_dia_corto(cuando)} a las {hora(cuando)} con {profesional}."
    )


def _motivo(motivo: Optional[str]) -> str:
    return (motivo or "").strip().rstrip(".").strip()


def cancelacion_whatsapp(paciente: str, cuando: datetime, profesional: str, motivo: Optional[str] = None) -> str:
    mensaje = (
        f"{_saludo(paciente)}, tu turno del {dia_y_fecha(cuando)} a las {hora(cuando)} "
        f"con {profesional} fue cancelado.\n\n"
    )
    if _motivo(motivo):
        mensaje += f"Motivo: {_motivo(motivo)}.\n\n"
    return mensaje + "Escribinos para coordinar un nuevo horario."


def cancelacion_sms(paciente: str, cuando: datetime, profesional: str, motivo: Optional[str] = None) -> str:
    mensaje = f"{_saludo(paciente)}, tu turno del {_dia_corto(cuando)} a las {hora(cuando)} con {profesional} fue cancelado."
    if _motivo(motivo):
        mensaje += f" Motivo: {_motivo(motivo)}."
    return _para_sms(mensaje + " Escribinos para reprogramarlo.")
