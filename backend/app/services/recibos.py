"""Comprobantes de pago de la suscripción: alta, PDF y envío por correo."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import List, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.tiempo import hoy_argentina
from app.db.session import SessionLocal
from app.models import ReciboSuscripcion, Usuario
from app.services import email_templates
from app.services.email_service import Attachment, send_email
from app.services.recibo_pdf import build_recibo_pdf

MEDIO_PAGO_POR_MONEDA = {"ARS": "MercadoPago", "USD": "OneInfinite"}
DIAS_PERIODO = 30
# Un doble clic (o un reintento) dentro de este plazo no genera otro comprobante
VENTANA_REPETIDO = timedelta(minutes=2)
# Comprobantes cuyo correo está saliendo ahora (en memoria: la app corre en un solo proceso).
# Permite que un pedido repetido no mande el correo dos veces.
envios_en_curso: set[int] = set()


@dataclass
class DatosUsuario:
    """Lo que el comprobante necesita del usuario, sin depender de la sesión del request."""
    username: str
    nombre: str
    apellido: Optional[str]
    email: Optional[str]


@dataclass
class DatosRecibo:
    """Copia de un comprobante para armarlo y enviarlo después de cerrada la sesión."""
    id: int
    numero: str
    fecha: date
    concepto: str
    periodo_desde: date
    periodo_hasta: date
    monto: float
    moneda: str
    medio_pago: str


def _nombre_completo(user: Usuario | DatosUsuario) -> str:
    return " ".join(part for part in (user.nombre, user.apellido) if part).strip() or user.username


def _plan_label(user: Usuario) -> str:
    plan = getattr(user.plan, "value", user.plan) or "premium"
    return "Premium" if plan == "trial" else str(plan).capitalize()


def _resolver_pago(monto: Optional[float], moneda: str, medio_pago: Optional[str]) -> tuple[float, str, str]:
    """Completa con el precio del plan y el medio de pago habitual lo que no se haya indicado."""
    settings = get_settings()
    moneda = (moneda or "ARS").upper()
    if monto is None:
        monto = settings.plan_premium_precio_usd if moneda == "USD" else settings.plan_premium_precio_ars
    return monto, moneda, medio_pago or MEDIO_PAGO_POR_MONEDA.get(moneda, "Transferencia")


class RecibosService:
    @staticmethod
    def buscar_repetido(
        db: Session,
        user: Usuario,
        monto: Optional[float] = None,
        moneda: str = "ARS",
        medio_pago: Optional[str] = None,
    ) -> Optional[ReciboSuscripcion]:
        """Comprobante idéntico emitido hace un momento, si lo hay."""
        monto, moneda, medio_pago = _resolver_pago(monto, moneda, medio_pago)
        stmt = (
            select(ReciboSuscripcion)
            .where(
                ReciboSuscripcion.usuario_id == user.id,
                ReciboSuscripcion.moneda == moneda,
                ReciboSuscripcion.medio_pago == medio_pago,
                ReciboSuscripcion.fecha_creacion >= datetime.utcnow() - VENTANA_REPETIDO,
            )
            .order_by(ReciboSuscripcion.id.desc())
        )
        for recibo in db.execute(stmt).scalars():
            if abs(float(recibo.monto) - float(monto)) < 0.01:
                return recibo
        return None

    @staticmethod
    def crear(
        db: Session,
        user: Usuario,
        monto: Optional[float] = None,
        moneda: str = "ARS",
        medio_pago: Optional[str] = None,
        fecha: Optional[date] = None,
        commit: bool = True,
    ) -> ReciboSuscripcion:
        """Con commit=False el comprobante queda en la transacción de quien llama."""
        monto, moneda, medio_pago = _resolver_pago(monto, moneda, medio_pago)
        fecha = fecha or hoy_argentina()

        recibo = ReciboSuscripcion(
            usuario_id=user.id,
            fecha=fecha,
            concepto=f"Suscripción Manny {_plan_label(user)}",
            periodo_desde=fecha,
            periodo_hasta=fecha + timedelta(days=DIAS_PERIODO),
            monto=monto,
            moneda=moneda,
            medio_pago=medio_pago,
        )
        db.add(recibo)
        if not commit:
            db.flush()
            return recibo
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
    def pdf(recibo: ReciboSuscripcion | DatosRecibo, user: Usuario | DatosUsuario) -> bytes:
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
    def _enviar(recibo: ReciboSuscripcion | DatosRecibo, user: Usuario | DatosUsuario) -> bool:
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
        return send_email(user.email, asunto, html, texto, attachments=[adjunto])

    @staticmethod
    def enviar_por_correo(db: Session, recibo: ReciboSuscripcion, user: Usuario) -> bool:
        """Manda el comprobante en PDF al usuario. Devuelve True si salió."""
        enviado = RecibosService._enviar(recibo, user)
        if enviado:
            recibo.enviado_en = datetime.utcnow()
            db.commit()
        return enviado

    @staticmethod
    def puede_enviar(user: Usuario) -> bool:
        """Si hay a quién y con qué enviar el correo (mismas condiciones que send_email)."""
        settings = get_settings()
        return bool(
            user.email and settings.smtp_host and not (settings.smtp_user and not settings.smtp_password)
        )

    @staticmethod
    def datos_para_envio(recibo: ReciboSuscripcion, user: Usuario) -> tuple[DatosRecibo, DatosUsuario]:
        """Copia los datos del envío para usarlos en segundo plano, cuando la sesión ya se cerró."""
        return (
            DatosRecibo(
                id=recibo.id,
                numero=recibo.numero,
                fecha=recibo.fecha,
                concepto=recibo.concepto,
                periodo_desde=recibo.periodo_desde,
                periodo_hasta=recibo.periodo_hasta,
                monto=float(recibo.monto),
                moneda=recibo.moneda,
                medio_pago=recibo.medio_pago,
            ),
            DatosUsuario(
                username=user.username, nombre=user.nombre, apellido=user.apellido, email=user.email
            ),
        )

    @staticmethod
    def enviar_en_segundo_plano(recibo: DatosRecibo, user: DatosUsuario) -> None:
        """Arma el PDF, lo manda y anota el envío con una sesión propia."""
        db = None
        try:
            if not RecibosService._enviar(recibo, user):
                logger.warning("El comprobante {} no se envió", recibo.numero)
                return
            db = SessionLocal()
            db.query(ReciboSuscripcion).filter(ReciboSuscripcion.id == recibo.id).update(
                {"enviado_en": datetime.utcnow()}
            )
            db.commit()
        except Exception as exc:  # noqa: BLE001 - el pago ya está registrado
            logger.error("Falló el envío del comprobante {} o su registro: {}", recibo.numero, exc)
        finally:
            envios_en_curso.discard(recibo.id)
            if db:
                db.close()
