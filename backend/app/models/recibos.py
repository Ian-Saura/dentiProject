from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import DECIMAL, Date, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ReciboSuscripcion(Base):
    """Comprobante de pago de la suscripción a Manny (lo que paga el profesional)."""

    __tablename__ = "recibos_suscripcion"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    usuario_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False, index=True
    )
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    concepto: Mapped[str] = mapped_column(String(200), nullable=False)
    periodo_desde: Mapped[date] = mapped_column(Date, nullable=False)
    periodo_hasta: Mapped[date] = mapped_column(Date, nullable=False)
    monto: Mapped[float] = mapped_column(DECIMAL(12, 2), nullable=False)
    moneda: Mapped[str] = mapped_column(String(3), nullable=False, default="ARS")
    medio_pago: Mapped[str] = mapped_column(String(60), nullable=False)
    enviado_en: Mapped[Optional[datetime]] = mapped_column(DateTime)
    fecha_creacion: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    @property
    def numero(self) -> str:
        return f"MNY-{self.id:06d}"
