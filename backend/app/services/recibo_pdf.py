"""PDF del comprobante de pago de la suscripción a Manny."""
from __future__ import annotations

from datetime import date
from io import BytesIO
from pathlib import Path
from typing import Optional

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.core.config import get_settings
from app.services.email_templates import fecha_corta, fecha_larga, formato_importe

LOGO_PATH = Path(__file__).resolve().parent.parent / "assets" / "manny-logo.png"

# Colores de marca
CYAN = colors.HexColor("#06b6d4")
BLUE = colors.HexColor("#2563eb")
PURPLE = colors.HexColor("#9333ea")
INK = colors.HexColor("#0f172a")
BODY = colors.HexColor("#334155")
MUTED = colors.HexColor("#64748b")
LINE = colors.HexColor("#e2e8f0")
SURFACE = colors.HexColor("#f8fafc")
GREEN = colors.HexColor("#047857")
GREEN_BG = colors.HexColor("#ecfdf5")

MARGIN = 20 * mm


def _style(name: str, **kwargs) -> ParagraphStyle:
    base = dict(fontName="Helvetica", fontSize=10, leading=14, textColor=BODY)
    base.update(kwargs)
    return ParagraphStyle(name, **base)


LABEL = _style("label", fontSize=7.5, leading=10, textColor=MUTED, fontName="Helvetica-Bold")
VALUE = _style("value", fontSize=10.5, leading=15, textColor=INK)
SMALL = _style("small", fontSize=8.5, leading=12.5, textColor=MUTED)
TITLE = _style("title", fontSize=17, leading=21, textColor=INK, fontName="Helvetica-Bold", alignment=TA_RIGHT)
TITLE_META = _style("title_meta", fontSize=9.5, leading=14, textColor=MUTED, alignment=TA_RIGHT)
TH = _style("th", fontSize=7.5, leading=10, textColor=MUTED, fontName="Helvetica-Bold")
TH_RIGHT = _style("th_right", fontSize=7.5, leading=10, textColor=MUTED, fontName="Helvetica-Bold", alignment=TA_RIGHT)
TD = _style("td", fontSize=10.5, leading=15, textColor=INK)
TD_SUB = _style("td_sub", fontSize=9, leading=13, textColor=MUTED)
TD_RIGHT = _style("td_right", fontSize=10.5, leading=15, textColor=INK, alignment=TA_RIGHT)
TOTAL_LABEL = _style("total_label", fontSize=10, leading=14, textColor=MUTED, alignment=TA_RIGHT)
TOTAL = _style("total", fontSize=18, leading=22, textColor=INK, fontName="Helvetica-Bold", alignment=TA_RIGHT)
PAID_CENTER = _style("paid", fontSize=8.5, leading=11, textColor=GREEN, fontName="Helvetica-Bold", alignment=TA_CENTER)


def _label(text: str) -> Paragraph:
    return Paragraph(text.upper(), LABEL)


def _draw_page(canvas, doc) -> None:
    width, height = A4
    canvas.saveState()

    # Franja superior con el gradiente de la marca.
    bar_height = 3.2 * mm
    path = canvas.beginPath()
    path.rect(0, height - bar_height, width, bar_height)
    canvas.clipPath(path, stroke=0, fill=0)
    canvas.linearGradient(0, 0, width, 0, (CYAN, BLUE, PURPLE), positions=(0, 0.55, 1))
    canvas.restoreState()

    # Pie de página.
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(MARGIN, 22 * mm, width - MARGIN, 22 * mm)
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(MARGIN, 16.5 * mm, "Este comprobante acredita el pago de la suscripción. No es válido como factura.")
    settings = get_settings()
    sitio = settings.frontend_url.replace("https://", "").replace("http://", "").rstrip("/")
    canvas.drawRightString(width - MARGIN, 16.5 * mm, f"{sitio}  ·  {settings.email_reply_to}")
    canvas.restoreState()


def build_recibo_pdf(
    numero: str,
    fecha: date,
    cliente_nombre: str,
    cliente_email: Optional[str],
    concepto: str,
    periodo_desde: date,
    periodo_hasta: date,
    monto: float,
    moneda: str,
    medio_pago: str,
) -> bytes:
    settings = get_settings()
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=22 * mm,
        bottomMargin=30 * mm,
        title=f"Comprobante de pago {numero}",
        author="Manny",
        subject="Comprobante de pago de suscripción",
    )
    content_width = A4[0] - 2 * MARGIN
    importe = formato_importe(monto, moneda)
    moneda_label = "Dólares estadounidenses (USD)" if moneda.upper() == "USD" else "Pesos argentinos (ARS)"
    story = []

    # Encabezado: logo + título
    if LOGO_PATH.exists():
        logo = Image(str(LOGO_PATH), width=30 * mm, height=30 * mm * 324 / 300)
        logo.hAlign = "LEFT"
    else:
        logo = Paragraph("Manny", _style("brand", fontSize=22, leading=26, fontName="Helvetica-Bold", textColor=INK))
    header_right = [
        Paragraph("Comprobante de pago", TITLE),
        Spacer(1, 2 * mm),
        Paragraph(f"N.º {numero}", TITLE_META),
        Paragraph(fecha_larga(fecha).capitalize(), TITLE_META),
        Spacer(1, 3 * mm),
        Table(
            [["", Paragraph("PAGADO", PAID_CENTER)]],
            colWidths=[content_width * 0.6 - 22 * mm, 22 * mm],
            style=TableStyle(
                [
                    ("BACKGROUND", (1, 0), (1, 0), GREEN_BG),
                    ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                    ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        ),
    ]
    story.append(
        Table(
            [[logo, header_right]],
            colWidths=[content_width * 0.4, content_width * 0.6],
            style=TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    )
    story.append(Spacer(1, 12 * mm))

    # Emisor / cliente
    emisor = [_label("Emitido por"), Spacer(1, 1.5 * mm)]
    emisor.append(Paragraph(settings.empresa_razon_social or "Manny", VALUE))
    if settings.empresa_cuit:
        emisor.append(Paragraph(f"CUIT {settings.empresa_cuit}", SMALL))
    emisor.append(Paragraph("Gestión para consultorios", SMALL))

    cliente = [_label("Pagado por"), Spacer(1, 1.5 * mm), Paragraph(cliente_nombre or "—", VALUE)]
    if cliente_email:
        cliente.append(Paragraph(cliente_email, SMALL))

    story.append(
        Table(
            [[emisor, cliente]],
            colWidths=[content_width / 2, content_width / 2],
            style=TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    )
    story.append(Spacer(1, 11 * mm))

    # Detalle
    detalle = [
        [Paragraph("CONCEPTO", TH), Paragraph("PERÍODO", TH), Paragraph("IMPORTE", TH_RIGHT)],
        [
            [Paragraph(concepto, TD), Paragraph("Acceso completo a la plataforma", TD_SUB)],
            Paragraph(f"{fecha_corta(periodo_desde)} al {fecha_corta(periodo_hasta)}", TD),
            Paragraph(importe, TD_RIGHT),
        ],
    ]
    story.append(
        Table(
            detalle,
            colWidths=[content_width * 0.44, content_width * 0.34, content_width * 0.22],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), SURFACE),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.6, LINE),
                    ("LINEABOVE", (0, 0), (-1, 0), 0.6, LINE),
                    ("LINEBELOW", (0, 1), (-1, 1), 0.6, LINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, 0), 7),
                    ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
                    ("TOPPADDING", (0, 1), (-1, 1), 11),
                    ("BOTTOMPADDING", (0, 1), (-1, 1), 12),
                    ("LEFTPADDING", (0, 0), (-1, -1), 10),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ]
            ),
        )
    )
    story.append(Spacer(1, 7 * mm))

    # Total
    story.append(
        Table(
            [[Paragraph("Total pagado", TOTAL_LABEL), Paragraph(importe, TOTAL)]],
            colWidths=[content_width * 0.62, content_width * 0.38],
            style=TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 10),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    )
    story.append(Spacer(1, 11 * mm))

    # Datos del pago
    datos = [
        [_label("Medio de pago"), _label("Fecha de pago"), _label("Moneda")],
        [
            Paragraph(medio_pago, VALUE),
            Paragraph(fecha_corta(fecha), VALUE),
            Paragraph(moneda_label, VALUE),
        ],
    ]
    story.append(
        Table(
            datos,
            colWidths=[content_width / 3] * 3,
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), SURFACE),
                    ("BOX", (0, 0), (-1, -1), 0.6, LINE),
                    ("ROUNDEDCORNERS", [6, 6, 6, 6]),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 12),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                    ("TOPPADDING", (0, 0), (-1, 0), 11),
                    ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
                    ("TOPPADDING", (0, 1), (-1, 1), 0),
                    ("BOTTOMPADDING", (0, 1), (-1, 1), 11),
                ]
            ),
        )
    )
    story.append(Spacer(1, 10 * mm))
    story.append(
        Table(
            [[Paragraph("Gracias por confiar en Manny.", _style("thanks", fontSize=10.5, textColor=BODY))]],
            colWidths=[content_width],
            style=TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0)]),
        )
    )

    doc.build(story, onFirstPage=_draw_page, onLaterPages=_draw_page)
    return buffer.getvalue()
