"""Prueba el envío de correos con la configuración actual.

    python -m app.jobs.probar_correo                      # solo revisa conexión e inicio de sesión
    python -m app.jobs.probar_correo destino@ejemplo.com  # además envía la bienvenida y un comprobante de ejemplo

Nunca muestra la contraseña. Los correos de prueba llevan "[Prueba]" en el asunto.
"""
from __future__ import annotations

import smtplib
import socket
import ssl
import sys
from datetime import date, timedelta

from app.core.config import get_settings
from app.services import email_templates
from app.services.email_service import Attachment, build_message, deliver, open_smtp
from app.services.recibo_pdf import build_recibo_pdf


def _explicar(exc: Exception) -> str:
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        return "El servidor rechazó el usuario o la contraseña. Revisá SMTP_USER (la dirección completa) y SMTP_PASSWORD."
    if isinstance(exc, ssl.SSLCertVerificationError):
        return (
            "El certificado del servidor no corresponde a SMTP_HOST. Usá el nombre de servidor seguro que "
            "indica tu proveedor de correo (no el del dominio propio)."
        )
    if isinstance(exc, (socket.timeout, TimeoutError, ConnectionRefusedError, socket.gaierror)):
        return "No se pudo conectar. Revisá SMTP_HOST y SMTP_PORT, y que este equipo tenga salida a ese puerto."
    if isinstance(exc, smtplib.SMTPRecipientsRefused):
        return "El servidor no aceptó la dirección de destino."
    if isinstance(exc, smtplib.SMTPSenderRefused):
        return "El servidor no aceptó el remitente. EMAIL_FROM tiene que ser una casilla de la misma cuenta."
    return f"{type(exc).__name__}: {exc}"


def main(argv: list) -> int:
    settings = get_settings()
    destino = argv[1].strip() if len(argv) > 1 else None

    print("Configuración de correo")
    print(f"  Servidor     {settings.smtp_host or '(falta SMTP_HOST)'}:{settings.smtp_port}")
    print(f"  Usuario      {settings.smtp_user or '(falta SMTP_USER)'}")
    print(f"  Contraseña   {'cargada' if settings.smtp_password else '(falta SMTP_PASSWORD)'}")
    print(f"  Remitente    {settings.email_from}")
    print(f"  Responder a  {settings.email_reply_to or '-'}")

    faltan = [
        nombre
        for nombre, valor in (
            ("SMTP_HOST", settings.smtp_host),
            ("SMTP_USER", settings.smtp_user),
            ("SMTP_PASSWORD", settings.smtp_password),
        )
        if not valor
    ]
    if faltan:
        print(f"\nFalta cargar: {', '.join(faltan)}. No se intentó ningún envío.")
        return 2

    print("\nConectando e iniciando sesión…")
    try:
        open_smtp().quit()
    except Exception as exc:  # noqa: BLE001 - es una herramienta de diagnóstico
        print(f"  No funcionó. {_explicar(exc)}")
        return 1
    print("  Conexión segura e inicio de sesión correctos.")

    if not destino:
        print("\nPara enviar los correos de prueba, pasá una dirección de destino.")
        return 0

    hoy = date.today()
    bienvenida = email_templates.bienvenida(
        nombre="Ana", email=destino, username="ana", fecha_fin_prueba=hoy + timedelta(days=14)
    )
    comprobante = email_templates.comprobante_pago(
        nombre="Ana",
        numero="MNY-000000",
        fecha=hoy,
        concepto="Suscripción Manny Premium",
        periodo_desde=hoy,
        periodo_hasta=hoy + timedelta(days=30),
        monto=settings.plan_premium_precio_ars,
        moneda="ARS",
        medio_pago="MercadoPago",
    )
    pdf = build_recibo_pdf(
        numero="MNY-000000",
        fecha=hoy,
        cliente_nombre="Ana Martínez",
        cliente_email=destino,
        concepto="Suscripción Manny Premium",
        periodo_desde=hoy,
        periodo_hasta=hoy + timedelta(days=30),
        monto=settings.plan_premium_precio_ars,
        moneda="ARS",
        medio_pago="MercadoPago",
    )
    envios = [
        ("Bienvenida", bienvenida, []),
        ("Comprobante con PDF", comprobante, [Attachment("Comprobante-Manny-MNY-000000.pdf", pdf)]),
    ]

    print(f"\nEnviando a {destino}…")
    errores = 0
    for etiqueta, (asunto, html, texto), adjuntos in envios:
        try:
            deliver(build_message(destino, f"[Prueba] {asunto}", html, texto, adjuntos))
            print(f"  {etiqueta}: aceptado por el servidor.")
        except Exception as exc:  # noqa: BLE001
            errores += 1
            print(f"  {etiqueta}: no salió. {_explicar(exc)}")
    if not errores:
        print("\nListo. Revisá la bandeja de entrada (y la de spam) del destino.")
    return 1 if errores else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
