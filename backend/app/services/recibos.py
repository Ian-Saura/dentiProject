"""Comprobantes de pago de la suscripción: alta, PDF y envío por correo."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import ReciboSuscripcion, Usuario
from app.services import email_templates
from app.services.email_service import Attachment, send_email
from app.services.recibo_pdf import build_recibo_pdf

MEDIO_PAGO_POR_MONEDA = {"ARS": "MercadoPago", "USD": "OneInfinite"}
DIAS_PERIODO = 30


def _nombre_completo(user: Usuario) -> str:
    return " ".join(part for part in (user.nombre, user.apellido) if part).strip() or user.username


def _plan_label(user: Usuario) -> str:
    plan = getattr(user.plan, "value", user.plan) or "premium"
    return "Premium" if plan == "trial" else str(plan).capitalize()


class RecibosService:
    @staticmethod
    def crear(
        db: Session,
        user: Usuario,
        monto: Optional[float] = None,
        moneda: str = "ARS",
        medio_pago: Optional[str] = None,
        fecha: Optional[date] = None,
    ) -> ReciboSuscripcion:
        settings = get_settings()
        moneda = (moneda or "ARS").upper()
        if monto is None:
            monto = settings.plan_premium_precio_usd if moneda == "USD" else settings.plan_premium_precio_ars
        fecha = fecha or date.today()

        recibo = ReciboSuscripcion(
            usuario_id=user.id,
            fecha=fecha,
            concepto=f"Suscripción Manny {_plan_label(user)}",
            periodo_desde=fecha,
            periodo_hasta=fecha + timedelta(days=DIAS_PERIODO),
            monto=monto,
            moneda=moneda,
            medio_pago=medio_pago or MEDIO_PAGO_POR_MONEDA.get(moneda, "Transferencia"),
        )
        db.add(recibo)
        db.commit()
        db.refresh(recibo)
        return recibo

    @staticmethod
    def listar(db: Session, usuario_id: int) -> List[ReciboSuscripcion]:
        stmt = (
            select(ReciboSuscripcion)
            .where(ReciboSuscripcion.usuario_id == usuario_id)
            .order_by(ReciboSuscripcion.fecha.desc(), ReciboSuscripcion.id.desc())
        )
        return list(db.execute(stmt).scalars())

    @staticmethod
    def obtener(db: Session, recibo_id: int, usuario_id: int) -> Optional[ReciboSuscripcion]:
        stmt = select(ReciboSuscripcion).where(
            ReciboSuscripcion.id == recibo_id,
            ReciboSuscripcion.usuario_id == usuario_id,
        )
        return db.execute(stmt).scalar_one_or_none()

    @staticmethod
    def pdf(recibo: ReciboSuscripcion, user: Usuario) -> bytes:
        return build_recibo_pdf(
            numero=recibo.numero,
            fecha=recibo.fecha,
            cliente_nombre=_nombre_completo(user),
            cliente_email=user.email,
            concepto=recibo.concepto,
            periodo_desde=recibo.periodo_desde,
            periodo_hasta=recibo.periodo_hasta,
            monto=float(recibo.monto),
            moneda=recibo.moneda,
            medio_pago=recibo.medio_pago,
        )

    @staticmethod
    def enviar_por_correo(db: Session, recibo: ReciboSuscripcion, user: Usuario) -> bool:
        """Manda el comprobante en PDF al usuario. Devuelve True si salió."""
        if not user.email:
            return False
        asunto, html, texto = email_templates.comprobante_pago(
            nombre=user.nombre,
            numero=recibo.numero,
            fecha=recibo.fecha,
            concepto=recibo.concepto,
            periodo_desde=recibo.periodo_desde,
            periodo_hasta=recibo.periodo_hasta,
            monto=float(recibo.monto),
            moneda=recibo.moneda,
            medio_pago=recibo.medio_pago,
        )
        adjunto = Attachment(
            filename=f"Comprobante-Manny-{recibo.numero}.pdf",
            content=RecibosService.pdf(recibo, user),
        )
        enviado = send_email(user.email, asunto, html, texto, attachments=[adjunto])
        if enviado:
            recibo.enviado_en = datetime.utcnow()
            db.commit()
        return enviado
