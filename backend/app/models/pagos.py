from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import DECIMAL, Date, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class Pago(Base):
    __tablename__ = "pagos"
    __table_args__ = (
        Index("idx_pagos_usuario", "usuario_id"),
        Index("idx_pagos_paciente", "paciente_id"),
        Index("idx_pagos_consulta", "consulta_id"),
        Index("idx_pagos_presupuesto", "presupuesto_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    usuario_id: Mapped[int] = mapped_column(Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False)
    paciente_id: Mapped[int] = mapped_column(Integer, ForeignKey("pacientes.id", ondelete="RESTRICT"), nullable=False)
    consulta_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("consultas.id", ondelete="SET NULL"), nullable=True
    )
    presupuesto_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("presupuestos.id", ondelete="SET NULL"), nullable=True
    )
    monto: Mapped[float] = mapped_column(DECIMAL(12, 2), nullable=False)
    medio_pago: Mapped[str] = mapped_column(String(30), nullable=False)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    notas: Mapped[Optional[str]] = mapped_column(String(500))
    fecha_creacion: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    usuario: Mapped["Usuario"] = relationship(back_populates="pagos")
    paciente: Mapped["Paciente"] = relationship(back_populates="pagos")
    consulta: Mapped[Optional["Consulta"]] = relationship(back_populates="pagos")
    presupuesto: Mapped[Optional["Presupuesto"]] = relationship(back_populates="pagos")


