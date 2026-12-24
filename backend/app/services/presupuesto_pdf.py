"""PDF del presupuesto de tratamiento que el profesional le entrega al paciente."""
from __future__ import annotations

from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.services.email_templates import fecha_corta, fecha_larga

CATEGORIA_LABELS = {
    "material": "Materiales",
    "mano_obra": "Mano de obra",
    "laboratorio": "Laboratorio",
    "prestacion": "Prestaciones",
    "otro": "Otros",
}

ESTADO_LABELS = {
    "borrador": "Borrador",
    "vigente": "Vigente",
    "aceptado": "Aceptado",
    "rechazado": "Rechazado",
    "vencido": "Vencido",
}

ESPECIALIDAD_LABELS = {
    "odontologia": "Odontología",
    "dermatologia": "Dermatología",
    "kinesiologia": "Kinesiología",
}

# Mismo lenguaje visual que el resto de los documentos de Manny.
CYAN = colors.HexColor("#06b6d4")
BLUE = colors.HexColor("#2563eb")
PURPLE = colors.HexColor("#9333ea")
INK = colors.HexColor("#0f172a")
BODY = colors.HexColor("#334155")
MUTED = colors.HexColor("#64748b")
LINE = colors.HexColor("#e2e8f0")
SURFACE = colors.HexColor("#f8fafc")

# (texto, fondo) de la etiqueta de estado
ESTADO_COLORS = {
    "vigente": (colors.HexColor("#047857"), colors.HexColor("#ecfdf5")),
    "aceptado": (colors.HexColor("#047857"), colors.HexColor("#ecfdf5")),
    "borrador": (colors.HexColor("#475569"), colors.HexColor("#f1f5f9")),
    "rechazado": (colors.HexColor("#b91c1c"), colors.HexColor("#fef2f2")),
    "vencido": (colors.HexColor("#b91c1c"), colors.HexColor("#fef2f2")),
}

MARGIN = 20 * mm
CONTENT_WIDTH = A4[0] - 2 * MARGIN


def _style(name: str, **kwargs) -> ParagraphStyle:
    base = dict(fontName="Helvetica", fontSize=10, leading=14, textColor=BODY)
    base.update(kwargs)
    return ParagraphStyle(name, **base)


LABEL = _style("label", fontSize=7.5, leading=10, textColor=MUTED, fontName="Helvetica-Bold")
VALUE = _style("value", fontSize=10.5, leading=15, textColor=INK)
SMALL = _style("small", fontSize=8.5, leading=12.5, textColor=MUTED)
PRO_NAME = _style("pro_name", fontSize=15, leading=19, textColor=INK, fontName="Helvetica-Bold")
PRO_META = _style("pro_meta", fontSize=9.5, leading=14, textColor=MUTED)
TITLE = _style("title", fontSize=17, leading=21, textColor=INK, fontName="Helvetica-Bold", alignment=TA_RIGHT)
TITLE_META = _style("title_meta", fontSize=9.5, leading=14, textColor=MUTED, alignment=TA_RIGHT)
TREATMENT = _style("treatment", fontSize=13, leading=17, textColor=INK, fontName="Helvetica-Bold")
TH = _style("th", fontSize=7.5, leading=10, textColor=MUTED, fontName="Helvetica-Bold")
TH_RIGHT = _style("th_right", fontSize=7.5, leading=10, textColor=MUTED, fontName="Helvetica-Bold", alignment=TA_RIGHT)
TD = _style("td", fontSize=10, leading=14, textColor=INK)
TD_RIGHT = _style("td_right", fontSize=10, leading=14, textColor=INK, alignment=TA_RIGHT)
TD_MUTED_RIGHT = _style("td_muted_right", fontSize=10, leading=14, textColor=BODY, alignment=TA_RIGHT)
CATEGORY = _style("category", fontSize=7.5, leading=10, textColor=BLUE, fontName="Helvetica-Bold")
TOTAL_LABEL = _style("total_label", fontSize=10, leading=14, textColor=MUTED, alignment=TA_RIGHT)
TOTAL = _style("total", fontSize=18, leading=22, textColor=INK, fontName="Helvetica-Bold", alignment=TA_RIGHT)
NOTE = _style("note", fontSize=9.5, leading=14, textColor=BODY)
SIGN = _style("sign", fontSize=8.5, leading=12, textColor=MUTED, alignment=TA_CENTER)


def _label(text: str) -> Paragraph:
    return Paragraph(escape(text.upper()), LABEL)


def _money(value: float, con_centavos: bool) -> str:
    numero = f"{value:,.2f}" if con_centavos else f"{value:,.0f}"
    return "$ " + numero.replace(",", "X").replace(".", ",").replace("X", ".")


def _cantidad(value: float) -> str:
    return f"{value:g}".replace(".", ",")


def numero_presupuesto(presupuesto) -> str:
    return f"PRE-{presupuesto.fecha_emision.year}-{presupuesto.id:04d}"


def etiqueta_especialidad(usuario) -> str:
    """Especialidad del profesional lista para mostrar ("Odontología")."""
    valor = getattr(usuario, "especialidad", None)
    # En el modelo es un Enum: str() daría "Especialidad.odontologia".
    crudo = str(getattr(valor, "value", valor) or "")
    return ESPECIALIDAD_LABELS.get(crudo, crudo.replace("_", " ").title())


def build_presupuesto_pdf(presupuesto, usuario, total: float) -> bytes:
    numero = numero_presupuesto(presupuesto)
    profesional = (getattr(presupuesto, "nombre_profesional", None) or "").strip() or " ".join(
        part for part in [getattr(usuario, "nombre", None), getattr(usuario, "apellido", None)] if part
    ) or "Profesional"
    matricula = (getattr(presupuesto, "matricula_profesional", None) or "").strip()
    especialidad = etiqueta_especialidad(usuario)
    paciente = presupuesto.paciente
    paciente_nombre = f"{paciente.nombre} {paciente.apellido}".strip() if paciente else "Paciente"
    paciente_dni = paciente.dni if paciente and paciente.dni else None
    estado = presupuesto.estado
    items = list(presupuesto.items or [])

    valores = [float(total)] + [float(v) for item in items for v in (item.precio_unitario, item.subtotal)]
    con_centavos = any(not v.is_integer() for v in valores)

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=MARGIN - 6,  # el marco suma 6 pt de relleno por lado
        rightMargin=MARGIN - 6,
        topMargin=22 * mm,
        bottomMargin=28 * mm,
        title=f"Presupuesto {numero}",
        author=profesional,
        subject=f"Presupuesto de tratamiento para {paciente_nombre}",
    )
    story = []

    # ---------- Encabezado: quién lo emite / qué documento es ----------
    meta_profesional = " · ".join(part for part in [especialidad, f"Matrícula {matricula}" if matricula else ""] if part)
    izquierda = [Paragraph(escape(profesional), PRO_NAME)]
    if meta_profesional:
        izquierda.append(Paragraph(escape(meta_profesional), PRO_META))

    texto_estado, fondo_estado = ESTADO_COLORS.get(estado, ESTADO_COLORS["borrador"])
    badge_style = _style(
        "badge", fontSize=8.5, leading=11, textColor=texto_estado, fontName="Helvetica-Bold", alignment=TA_CENTER
    )
    badge = Table(
        [["", Paragraph(escape(ESTADO_LABELS.get(estado, estado).upper()), badge_style)]],
        colWidths=[CONTENT_WIDTH * 0.45 - 26 * mm, 26 * mm],
    )
    badge.setStyle(TableStyle([
        ("BACKGROUND", (1, 0), (1, 0), fondo_estado),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    derecha = [
        Paragraph("Presupuesto", TITLE),
        Paragraph(f"N.º {numero}", TITLE_META),
        Paragraph(fecha_larga(presupuesto.fecha_emision), TITLE_META),
        Spacer(1, 6),
        badge,
    ]
    header = Table([[izquierda, derecha]], colWidths=[CONTENT_WIDTH * 0.55, CONTENT_WIDTH * 0.45])
    header.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(header)
    story.append(Spacer(1, 10 * mm))

    # ---------- Paciente / validez ----------
    col_paciente = [_label("Paciente"), Spacer(1, 3), Paragraph(escape(paciente_nombre), VALUE)]
    if paciente_dni:
        col_paciente.append(Paragraph(f"DNI {escape(str(paciente_dni))}", SMALL))
    col_validez = [
        _label("Válido hasta"),
        Spacer(1, 3),
        Paragraph(fecha_larga(presupuesto.fecha_vencimiento), VALUE),
        Paragraph(f"{presupuesto.dias_validez} días desde la emisión", SMALL),
    ]
    partes = Table([[col_paciente, col_validez]], colWidths=[CONTENT_WIDTH * 0.5, CONTENT_WIDTH * 0.5])
    partes.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(partes)
    story.append(Spacer(1, 8 * mm))

    # ---------- Tratamiento ----------
    story.append(_label("Tratamiento"))
    story.append(Spacer(1, 3))
    story.append(Paragraph(escape(presupuesto.titulo), TREATMENT))
    story.append(Spacer(1, 6 * mm))

    # ---------- Detalle ----------
    grouped: dict = {}
    for item in items:
        grouped.setdefault(item.categoria, []).append(item)
    mostrar_categorias = len(grouped) > 1

    rows = [[
        Paragraph("DESCRIPCIÓN", TH),
        Paragraph("CANT.", TH_RIGHT),
        Paragraph("PRECIO UNITARIO", TH_RIGHT),
        Paragraph("SUBTOTAL", TH_RIGHT),
    ]]
    style_cmds = [
        ("BACKGROUND", (0, 0), (-1, 0), SURFACE),
        ("LINEABOVE", (0, 0), (-1, 0), 0.6, LINE),
        ("LINEBELOW", (0, 0), (-1, 0), 0.6, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, 0), 7),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
    ]
    for categoria, categoria_items in grouped.items():
        if mostrar_categorias:
            rows.append([Paragraph(escape(CATEGORIA_LABELS.get(categoria, categoria).upper()), CATEGORY), "", "", ""])
            fila = len(rows) - 1
            style_cmds += [
                ("SPAN", (0, fila), (-1, fila)),
                ("TOPPADDING", (0, fila), (-1, fila), 10),
                ("BOTTOMPADDING", (0, fila), (-1, fila), 2),
            ]
        for item in categoria_items:
            rows.append([
                Paragraph(escape(item.descripcion), TD),
                Paragraph(_cantidad(float(item.cantidad)), TD_MUTED_RIGHT),
                Paragraph(_money(float(item.precio_unitario), con_centavos), TD_MUTED_RIGHT),
                Paragraph(_money(float(item.subtotal), con_centavos), TD_RIGHT),
            ])
            fila = len(rows) - 1
            style_cmds += [
                ("TOPPADDING", (0, fila), (-1, fila), 8),
                ("BOTTOMPADDING", (0, fila), (-1, fila), 8),
                ("LINEBELOW", (0, fila), (-1, fila), 0.5, LINE),
            ]
    detalle = Table(
        rows,
        colWidths=[CONTENT_WIDTH * 0.48, CONTENT_WIDTH * 0.10, CONTENT_WIDTH * 0.21, CONTENT_WIDTH * 0.21],
        repeatRows=1,
    )
    detalle.setStyle(TableStyle(style_cmds))
    story.append(detalle)

    total_table = Table(
        [[Paragraph("Total", TOTAL_LABEL), Paragraph(_money(float(total), con_centavos), TOTAL)]],
        colWidths=[CONTENT_WIDTH * 0.58, CONTENT_WIDTH * 0.42],
    )
    total_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 12),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(total_table)
    story.append(Spacer(1, 6 * mm))

    # ---------- Observaciones y condiciones ----------
    if presupuesto.observaciones and presupuesto.observaciones.strip():
        observaciones = Table(
            [[[
                _label("Observaciones"),
                Spacer(1, 4),
                Paragraph(escape(presupuesto.observaciones.strip()).replace("\n", "<br/>"), NOTE),
            ]]],
            colWidths=[CONTENT_WIDTH],
        )
        observaciones.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), SURFACE),
            ("BOX", (0, 0), (-1, -1), 0.6, LINE),
            ("LEFTPADDING", (0, 0), (-1, -1), 12),
            ("RIGHTPADDING", (0, 0), (-1, -1), 12),
            ("TOPPADDING", (0, 0), (-1, -1), 10),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 11),
        ]))
        story.append(observaciones)
        story.append(Spacer(1, 6 * mm))

    story.append(Paragraph(
        f"Los valores de este presupuesto se mantienen hasta el {fecha_corta(presupuesto.fecha_vencimiento)}. "
        "Pueden ajustarse si cambian los materiales o el plan de tratamiento.",
        SMALL,
    ))

    # ---------- Firmas ----------
    firmas = Table(
        [["", "", ""], [Paragraph(escape(profesional), SIGN), "", Paragraph("Conformidad del paciente", SIGN)]],
        colWidths=[CONTENT_WIDTH * 0.4, CONTENT_WIDTH * 0.2, CONTENT_WIDTH * 0.4],
        rowHeights=[14 * mm, None],
    )
    firmas.setStyle(TableStyle([
        ("LINEBELOW", (0, 0), (0, 0), 0.6, MUTED),
        ("LINEBELOW", (2, 0), (2, 0), 0.6, MUTED),
        ("TOPPADDING", (0, 1), (-1, 1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(KeepTogether([Spacer(1, 6 * mm), firmas]))

    def _draw_page(canvas, _doc) -> None:
        width, height = A4

        # Franja superior con el gradiente de la marca.
        canvas.saveState()
        bar_height = 3.2 * mm
        path = canvas.beginPath()
        path.rect(0, height - bar_height, width, bar_height)
        canvas.clipPath(path, stroke=0, fill=0)
        canvas.linearGradient(0, 0, width, 0, (CYAN, BLUE, PURPLE), positions=(0, 0.55, 1))
        canvas.restoreState()

        if estado == "vencido":
            canvas.saveState()
            canvas.setFillColor(colors.Color(0.73, 0.11, 0.11, alpha=0.07))
            canvas.setFont("Helvetica-Bold", 84)
            canvas.translate(width / 2, height / 2)
            canvas.rotate(35)
            canvas.drawCentredString(0, 0, "VENCIDO")
            canvas.restoreState()

        # Pie de página.
        canvas.saveState()
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.6)
        canvas.line(MARGIN, 20 * mm, width - MARGIN, 20 * mm)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(MUTED)
        canvas.drawString(MARGIN, 14.5 * mm, f"Presupuesto {numero}  ·  {paciente_nombre}  ·  Página {canvas.getPageNumber()}")
        canvas.drawRightString(width - MARGIN, 14.5 * mm, "Hecho con Manny  ·  manny.com.ar")
        canvas.restoreState()

    doc.build(story, onFirstPage=_draw_page, onLaterPages=_draw_page)
    return buffer.getvalue()
