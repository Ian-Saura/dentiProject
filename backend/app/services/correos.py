"""Correos transaccionales de la cuenta.

Reciben valores simples (no objetos de la base) porque se ejecutan como tareas
en segundo plano, cuando la sesión del request ya se cerró.
"""
from __future__ import annotations

from datetime import date
from typing import Optional

from app.services import email_templates
from app.services.email_service import send_email


def enviar_bienvenida(
    nombre: str,
    email: Optional[str],
    username: Optional[str],
    fecha_fin_prueba: Optional[date],
    con_google: bool = False,
) -> bool:
    if not email:
        return False
    asunto, html, texto = email_templates.bienvenida(
        nombre=nombre,
        email=email,
        username=username,
        fecha_fin_prueba=fecha_fin_prueba,
        con_google=con_google,
    )
    return send_email(email, asunto, html, texto)


def enviar_codigo_reset(nombre: str, email: Optional[str], codigo: str, minutos: int = 15) -> bool:
    if not email:
        return False
    asunto, html, texto = email_templates.codigo_reset_password(nombre, codigo, minutos)
    return send_email(email, asunto, html, texto)
