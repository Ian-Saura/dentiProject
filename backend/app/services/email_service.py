"""Envío de correos transaccionales por SMTP.

Funciona con cualquier proveedor que dé credenciales SMTP (Resend, Brevo,
Amazon SES, Google Workspace...). Si SMTP_HOST no está configurado el correo
no se envía y solo queda registrado en el log, así el resto de la app sigue
funcionando igual en desarrollo.

Las funciones de este módulo nunca levantan excepciones: un correo que falla
no debe romper el registro ni la verificación de un pago.
"""
from __future__ import annotations

import re
import smtplib
import ssl
from dataclasses import dataclass
from datetime import datetime
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path
from typing import Optional, Sequence

from loguru import logger

from app.core.config import get_settings

LOGO_PATH = Path(__file__).resolve().parent.parent / "assets" / "manny-logo.png"
LOGO_CID = "manny-logo"


@dataclass
class Attachment:
    filename: str
    content: bytes
    mime_type: str = "application/pdf"


def _load_logo() -> Optional[bytes]:
    try:
        return LOGO_PATH.read_bytes()
    except OSError:
        logger.warning("No se encontró el logo para los correos en {}", LOGO_PATH)
        return None


def build_message(
    to: str,
    subject: str,
    html: str,
    text: str,
    attachments: Sequence[Attachment] = (),
) -> EmailMessage:
    settings = get_settings()
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.email_from
    msg["To"] = to
    if settings.email_reply_to:
        msg["Reply-To"] = settings.email_reply_to
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain="manny.com.ar")

    msg.set_content(text)
    msg.add_alternative(html, subtype="html")

    logo = _load_logo() if f"cid:{LOGO_CID}" in html else None
    if logo:
        html_part = msg.get_payload()[1]
        html_part.add_related(logo, maintype="image", subtype="png", cid=f"<{LOGO_CID}>")

    for attachment in attachments:
        maintype, _, subtype = attachment.mime_type.partition("/")
        msg.add_attachment(
            attachment.content,
            maintype=maintype,
            subtype=subtype or "octet-stream",
            filename=attachment.filename,
        )
    return msg


def _save_to_outbox(msg: EmailMessage, directory: str) -> None:
    try:
        outbox = Path(directory)
        outbox.mkdir(parents=True, exist_ok=True)
        slug = re.sub(r"[^a-z0-9]+", "-", str(msg["Subject"]).lower()).strip("-")[:40]
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        (outbox / f"{stamp}-{slug}.eml").write_bytes(msg.as_bytes())
    except OSError as exc:
        logger.warning("No se pudo guardar la copia del correo: {}", exc)


def send_email(
    to: Optional[str],
    subject: str,
    html: str,
    text: str,
    attachments: Sequence[Attachment] = (),
) -> bool:
    """Envía un correo. Devuelve True si el servidor SMTP lo aceptó."""
    if not to:
        return False

    settings = get_settings()
    try:
        msg = build_message(to, subject, html, text, attachments)
    except Exception as exc:  # noqa: BLE001 - nunca romper el flujo que llama
        logger.error("No se pudo armar el correo '{}': {}", subject, exc)
        return False

    if settings.email_outbox_dir:
        _save_to_outbox(msg, settings.email_outbox_dir)

    if not settings.smtp_host:
        logger.info("Correo no enviado (SMTP sin configurar): '{}'", subject)
        return False
    if settings.smtp_user and not settings.smtp_password:
        # Sin contraseña no se intenta: cada intento fallido cuenta como un inicio de sesión rechazado.
        logger.info("Correo no enviado (falta SMTP_PASSWORD): '{}'", subject)
        return False

    try:
        deliver(msg)
        logger.info("Correo enviado: '{}'", subject)
        return True
    except Exception as exc:  # noqa: BLE001
        logger.error("Falló el envío del correo '{}': {}", subject, exc)
        return False


def open_smtp() -> smtplib.SMTP:
    """Abre la conexión con el servidor SMTP configurado e inicia sesión. Levanta la excepción si algo falla."""
    settings = get_settings()
    if settings.smtp_port == 465:
        server: smtplib.SMTP = smtplib.SMTP_SSL(
            settings.smtp_host, settings.smtp_port, timeout=20, context=ssl.create_default_context()
        )
    else:
        server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20)
    try:
        if settings.smtp_port != 465 and settings.smtp_use_tls:
            server.starttls(context=ssl.create_default_context())
        if settings.smtp_user:
            server.login(settings.smtp_user, settings.smtp_password)
    except Exception:
        server.close()
        raise
    return server


def deliver(msg: EmailMessage) -> None:
    """Entrega un mensaje ya armado. A diferencia de send_email, levanta la excepción (para diagnósticos)."""
    with open_smtp() as server:
        server.send_message(msg)
