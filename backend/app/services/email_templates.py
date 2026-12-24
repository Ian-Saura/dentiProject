"""Plantillas de los correos de Manny.

Cada función devuelve (asunto, html, texto). El HTML usa tablas y estilos en
línea porque es lo único que se ve igual en Gmail, Outlook y Apple Mail.
"""
from __future__ import annotations

from datetime import date
from html import escape
from typing import Optional, Sequence, Tuple

from app.core.config import get_settings
from app.services.email_service import LOGO_CID

# Colores de marca (los mismos del logo y de la web).
CYAN = "#06b6d4"
BLUE = "#2563eb"
PURPLE = "#9333ea"
INK = "#0f172a"
BODY = "#334155"
MUTED = "#64748b"
LINE = "#e2e8f0"
SURFACE = "#f8fafc"

FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, Helvetica, Arial, sans-serif"

MESES = (
    "enero", "febrero", "marzo", "abril", "mayo", "junio",
    "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
)


def fecha_larga(value: date) -> str:
    return f"{value.day} de {MESES[value.month - 1]} de {value.year}"


def fecha_corta(value: date) -> str:
    return value.strftime("%d/%m/%Y")


def formato_importe(monto: float, moneda: str = "ARS") -> str:
    """39999 -> '$ 39.999' · 30 USD -> 'USD 30' (con centavos solo si hacen falta)."""
    entero = float(monto).is_integer()
    numero = f"{monto:,.0f}" if entero else f"{monto:,.2f}"
    numero = numero.replace(",", "X").replace(".", ",").replace("X", ".")
    return f"USD {numero}" if moneda.upper() == "USD" else f"$ {numero}"


def _saludo(nombre: Optional[str]) -> str:
    nombre = (nombre or "").strip()
    return f"Hola {nombre}:" if nombre else "Hola:"


def _frontend(path: str = "") -> str:
    return get_settings().frontend_url.rstrip("/") + path


def _button(label: str, url: str) -> str:
    return f"""
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 4px;">
      <tr>
        <td align="center" bgcolor="{BLUE}" style="border-radius:10px;background-color:{BLUE};background-image:linear-gradient(90deg,{CYAN},{BLUE} 55%,{PURPLE});">
          <a href="{escape(url, quote=True)}" target="_blank"
             style="display:inline-block;padding:14px 30px;font-family:{FONT};font-size:15px;font-weight:600;line-height:1;color:#ffffff;text-decoration:none;border-radius:10px;">
            {escape(label)}
          </a>
        </td>
      </tr>
    </table>"""


def _details(rows: Sequence[Tuple[str, str]]) -> str:
    cells = []
    for index, (label, value) in enumerate(rows):
        border = "" if index == len(rows) - 1 else f"border-bottom:1px solid {LINE};"
        cells.append(
            f"""
          <tr>
            <td style="padding:12px 18px;{border}font-family:{FONT};font-size:13px;color:{MUTED};white-space:nowrap;">{escape(label)}</td>
            <td align="right" style="padding:12px 18px;{border}font-family:{FONT};font-size:14px;font-weight:600;color:{INK};">{escape(value)}</td>
          </tr>"""
        )
    return f"""
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
           style="margin:24px 0 0;background-color:{SURFACE};border:1px solid {LINE};border-radius:12px;border-collapse:separate;">
      {''.join(cells)}
    </table>"""


def _paragraph(html_text: str) -> str:
    return f'<p style="margin:0 0 16px;font-family:{FONT};font-size:15px;line-height:1.65;color:{BODY};">{html_text}</p>'


def _layout(preheader: str, title: str, body_html: str, footer_note: str) -> str:
    settings = get_settings()
    soporte = escape(settings.email_reply_to or "soporte@manny.com.ar")
    return f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light only">
  <title>{escape(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f1f5f9;">{escape(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
          <tr>
            <td style="height:4px;line-height:4px;font-size:0;border-radius:16px 16px 0 0;background-color:{BLUE};background-image:linear-gradient(90deg,{CYAN},{BLUE} 55%,{PURPLE});">&nbsp;</td>
          </tr>
          <tr>
            <td style="background-color:#ffffff;border:1px solid {LINE};border-top:0;border-radius:0 0 16px 16px;padding:36px 40px 40px;">
              <img src="cid:{LOGO_CID}" width="92" alt="Manny" style="display:block;border:0;outline:none;width:92px;height:auto;margin:0 0 28px;">
              <h1 style="margin:0 0 18px;font-family:{FONT};font-size:24px;line-height:1.3;font-weight:700;letter-spacing:-0.01em;color:{INK};">{escape(title)}</h1>
              {body_html}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 24px 0;font-family:{FONT};font-size:12px;line-height:1.7;color:{MUTED};">
              {escape(footer_note)}<br>
              ¿Necesitás ayuda? Respondé este correo o escribinos a
              <a href="mailto:{soporte}" style="color:{BLUE};text-decoration:none;">{soporte}</a>.<br>
              Manny · Gestión para consultorios ·
              <a href="{escape(_frontend(), quote=True)}" style="color:{MUTED};text-decoration:underline;">{escape(_frontend().replace('https://', '').replace('http://', ''))}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


# ---------------------------------------------------------------------------
# Bienvenida / confirmación de registro
# ---------------------------------------------------------------------------

def bienvenida(
    nombre: str,
    email: str,
    username: Optional[str],
    fecha_fin_prueba: Optional[date],
    con_google: bool = False,
) -> Tuple[str, str, str]:
    saludo = _saludo(nombre)
    login_url = _frontend("/login")
    asunto = "Tu cuenta de Manny ya está lista"
    preheader = "Gracias por registrarte. Tenés acceso completo durante tu prueba gratuita."

    detalles = [("Cuenta", email)]
    if con_google:
        detalles.append(("Ingreso", "Con tu cuenta de Google"))
    elif username:
        detalles.append(("Usuario", username))
    if fecha_fin_prueba:
        detalles.append(("Prueba gratuita hasta", fecha_larga(fecha_fin_prueba)))
    detalles.append(("Acceso", "Completo, sin tarjeta"))

    pasos = [
        ("Cargá tus costos fijos", "Con eso Manny calcula cuánto te cuesta cada hora de consultorio."),
        ("Agendá tu primer turno", "La agenda y los recordatorios quedan funcionando desde el primer día."),
        ("Registrá una prestación", "Vas a ver al instante cuánto ganás con cada tratamiento."),
    ]
    pasos_html = "".join(
        f"""
        <tr>
          <td valign="top" style="padding:0 14px 16px 0;">
            <div style="width:26px;height:26px;line-height:26px;border-radius:13px;background-color:#eff6ff;color:{BLUE};font-family:{FONT};font-size:13px;font-weight:700;text-align:center;">{i}</div>
          </td>
          <td valign="top" style="padding:0 0 16px;font-family:{FONT};font-size:14px;line-height:1.55;color:{BODY};">
            <strong style="color:{INK};">{escape(titulo)}</strong><br>{escape(texto)}
          </td>
        </tr>"""
        for i, (titulo, texto) in enumerate(pasos, start=1)
    )

    body = (
        _paragraph(escape(saludo))
        + _paragraph(
            "Gracias por registrarte en Manny. Tu cuenta quedó creada y ya podés empezar a usarla."
        )
        + _details(detalles)
        + f"""
        <h2 style="margin:32px 0 16px;font-family:{FONT};font-size:15px;font-weight:700;color:{INK};">Para empezar</h2>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">{pasos_html}</table>"""
        + _button("Entrar a Manny", login_url)
    )
    html = _layout(preheader, "Tu cuenta ya está lista", body, "Recibís este correo porque creaste una cuenta en Manny.")

    lineas = [
        saludo,
        "",
        "Gracias por registrarte en Manny. Tu cuenta quedó creada y ya podés empezar a usarla.",
        "",
        *[f"{label}: {value}" for label, value in detalles],
        "",
        "Para empezar:",
        *[f"{i}. {titulo}. {texto}" for i, (titulo, texto) in enumerate(pasos, start=1)],
        "",
        f"Entrar a Manny: {login_url}",
        "",
        "¿Necesitás ayuda? Respondé este correo.",
    ]
    return asunto, html, "\n".join(lineas)


# ---------------------------------------------------------------------------
# Comprobante de pago de la suscripción
# ---------------------------------------------------------------------------

def comprobante_pago(
    nombre: str,
    numero: str,
    fecha: date,
    concepto: str,
    periodo_desde: date,
    periodo_hasta: date,
    monto: float,
    moneda: str,
    medio_pago: str,
) -> Tuple[str, str, str]:
    saludo = _saludo(nombre)
    importe = formato_importe(monto, moneda)
    suscripcion_url = _frontend("/subscription")
    asunto = f"Recibimos tu pago · Comprobante {numero}"
    preheader = f"Pago de {importe} acreditado. Adjuntamos tu comprobante en PDF."

    detalles = [
        ("Comprobante", numero),
        ("Fecha de pago", fecha_larga(fecha)),
        ("Concepto", concepto),
        ("Período", f"{fecha_corta(periodo_desde)} al {fecha_corta(periodo_hasta)}"),
        ("Medio de pago", medio_pago),
        ("Importe", importe),
    ]
    body = (
        _paragraph(escape(saludo))
        + _paragraph(
            "Recibimos tu pago y tu suscripción está al día. Gracias por seguir eligiendo Manny."
        )
        + _details(detalles)
        + f'<p style="margin:20px 0 0;font-family:{FONT};font-size:14px;line-height:1.6;color:{BODY};">'
        "Adjuntamos el comprobante en PDF para tus registros.</p>"
        + _button("Ver mi suscripción", suscripcion_url)
    )
    html = _layout(
        preheader,
        "Recibimos tu pago",
        body,
        "Este comprobante acredita el pago de tu suscripción y no reemplaza a una factura.",
    )

    lineas = [
        saludo,
        "",
        "Recibimos tu pago y tu suscripción está al día. Gracias por seguir eligiendo Manny.",
        "",
        *[f"{label}: {value}" for label, value in detalles],
        "",
        "Adjuntamos el comprobante en PDF para tus registros.",
        f"Ver mi suscripción: {suscripcion_url}",
    ]
    return asunto, html, "\n".join(lineas)


# ---------------------------------------------------------------------------
# Código para restablecer la contraseña
# ---------------------------------------------------------------------------

def codigo_reset_password(nombre: str, codigo: str, minutos: int = 15) -> Tuple[str, str, str]:
    saludo = _saludo(nombre)
    reset_url = _frontend("/reset-password")
    asunto = "Tu código para restablecer la contraseña"
    preheader = f"El código vence en {minutos} minutos."

    body = (
        _paragraph(escape(saludo))
        + _paragraph("Usá este código para elegir una contraseña nueva en Manny:")
        + f"""
        <div style="margin:24px 0 8px;padding:22px 16px;background-color:{SURFACE};border:1px solid {LINE};border-radius:12px;text-align:center;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:{INK};">{escape(codigo)}</div>
        <p style="margin:0 0 4px;font-family:{FONT};font-size:13px;line-height:1.6;color:{MUTED};text-align:center;">Vence en {minutos} minutos.</p>"""
        + _button("Restablecer contraseña", reset_url)
        + f'<p style="margin:24px 0 0;font-family:{FONT};font-size:13px;line-height:1.6;color:{MUTED};">'
        "Si no pediste este cambio, ignorá este correo: tu contraseña sigue siendo la misma.</p>"
    )
    html = _layout(preheader, "Restablecé tu contraseña", body, "Recibís este correo porque se pidió un cambio de contraseña para tu cuenta.")

    texto = "\n".join(
        [
            saludo,
            "",
            f"Tu código para restablecer la contraseña de Manny es: {codigo}",
            f"Vence en {minutos} minutos.",
            "",
            f"Ingresalo acá: {reset_url}",
            "",
            "Si no pediste este cambio, ignorá este correo.",
        ]
    )
    return asunto, html, texto
