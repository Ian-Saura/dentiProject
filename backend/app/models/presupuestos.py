from __future__ import annotations

import enum
from datetime import date, datetime
from typing import List, Optional

from sqlalchemy import DECIMAL, Date, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class EstadoPresupuesto(str, enum.Enum):
    borrador = "borrador"
    vigente = "vigente"
    aceptado = "aceptado"
    rechazado = "rechazado"
    vencido = "vencido"


class CategoriaPresupuestoItem(str, enum.Enum):
    material = "material"
    mano_obra = "mano_obra"
    laboratorio = "laboratorio"
    prestacion = "prestacion"
    otro = "otro"


class Presupuesto(Base):
    __tablename__ = "presupuestos"
    __table_args__ = (
        Index("idx_presupuestos_usuario", "usuario_id"),
        Index("idx_presupuestos_paciente", "paciente_id"),
        Index("idx_presupuestos_consulta", "consulta_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    usuario_id: Mapped[int] = mapped_column(Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False)
    paciente_id: Mapped[int] = mapped_column(Integer, ForeignKey("pacientes.id", ondelete="RESTRICT"), nullable=False)
    consulta_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("consultas.id", ondelete="SET NULL"), nullable=True
    )
    titulo: Mapped[str] = mapped_column(String(200), nullable=False)
    dias_validez: Mapped[int] = mapped_column(Integer, nullable=False, default=15)
    fecha_emision: Mapped[date] = mapped_column(Date, nullable=False)
    fecha_vencimiento: Mapped[date] = mapped_column(Date, nullable=False)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default=EstadoPresupuesto.vigente.value)
    observaciones: Mapped[Optional[str]] = mapped_column(Text)
    nombre_profesional: Mapped[Optional[str]] = mapped_column(String(200))
    matricula_profesional: Mapped[Optional[str]] = mapped_column(String(80))
    fecha_creacion: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    fecha_actualizacion: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    usuario: Mapped["Usuario"] = relationship(back_populates="presupuestos")
    paciente: Mapped["Paciente"] = relationship(back_populates="presupuestos")
    consulta: Mapped[Optional["Consulta"]] = relationship(
        back_populates="presupuesto_origen",
        foreign_keys=[consulta_id],
    )
    items: Mapped[List["PresupuestoItem"]] = relationship(
        back_populates="presupuesto", cascade="all, delete-orphan", order_by="PresupuestoItem.id"
    )
    pagos: Mapped[List["Pago"]] = relationship(back_populates="presupuesto")


class PresupuestoItem(Base):
    __tablename__ = "presupuesto_items"
    __table_args__ = (Index("idx_presupuesto_items_presupuesto", "presupuesto_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    presupuesto_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("presupuestos.id", ondelete="CASCADE"), nullable=False
    )
    categoria: Mapped[str] = mapped_column(String(30), nullable=False, default=CategoriaPresupuestoItem.otro.value)
    descripcion: Mapped[str] = mapped_column(String(250), nullable=False)
    cantidad: Mapped[float] = mapped_column(DECIMAL(10, 2), nullable=False, default=1)
    precio_unitario: Mapped[float] = mapped_column(DECIMAL(12, 2), nullable=False, default=0)
    subtotal: Mapped[float] = mapped_column(DECIMAL(12, 2), nullable=False, default=0)

    presupuesto: Mapped["Presupuesto"] = relationship(back_populates="items")


