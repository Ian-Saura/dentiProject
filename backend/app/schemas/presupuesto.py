from __future__ import annotations

from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator

from app.models.presupuestos import CategoriaPresupuestoItem, EstadoPresupuesto


class PresupuestoItemCreate(BaseModel):
    model_config = {"extra": "forbid"}

    categoria: CategoriaPresupuestoItem = CategoriaPresupuestoItem.otro
    descripcion: str = Field(..., min_length=1, max_length=250)
    cantidad: float = Field(1, gt=0)
    precio_unitario: float = Field(..., ge=0)


class PresupuestoItemOut(BaseModel):
    id: int
    categoria: str
    descripcion: str
    cantidad: float
    precio_unitario: float
    subtotal: float

    model_config = {"from_attributes": True}


class PresupuestoCreate(BaseModel):
    model_config = {"extra": "forbid"}

    paciente_id: int
    titulo: str = Field(..., min_length=1, max_length=200)
    dias_validez: int = Field(15, ge=1, le=365)
    fecha_emision: Optional[date] = None
    observaciones: Optional[str] = None
    nombre_profesional: Optional[str] = Field(None, max_length=200)
    matricula_profesional: Optional[str] = Field(None, max_length=80)
    items: List[PresupuestoItemCreate] = Field(..., min_length=1)


class PresupuestoUpdate(BaseModel):
    model_config = {"extra": "forbid"}

    titulo: Optional[str] = Field(None, min_length=1, max_length=200)
    dias_validez: Optional[int] = Field(None, ge=1, le=365)
    fecha_emision: Optional[date] = None
    observaciones: Optional[str] = None
    nombre_profesional: Optional[str] = Field(None, max_length=200)
    matricula_profesional: Optional[str] = Field(None, max_length=80)
    estado: Optional[EstadoPresupuesto] = None
    items: Optional[List[PresupuestoItemCreate]] = Field(None, min_length=1)


class PresupuestoAceptar(BaseModel):
    model_config = {"extra": "forbid"}

    monto_abonado: float = Field(0, ge=0)
    medio_pago: str = "efectivo"
    fecha_consulta: Optional[date] = None

    @field_validator("medio_pago")
    @classmethod
    def validate_medio(cls, v: str) -> str:
        allowed = {"efectivo", "transferencia", "debito", "credito", "mercadopago", "otro"}
        if v not in allowed:
            raise ValueError("Medio de pago inválido")
        return v


class PacientePresupuestoSimple(BaseModel):
    id: int
    nombre: str
    apellido: Optional[str] = ""
    dni: Optional[str] = None

    model_config = {"from_attributes": True}


class PresupuestoOut(BaseModel):
    id: int
    paciente_id: int
    consulta_id: Optional[int] = None
    titulo: str
    dias_validez: int
    fecha_emision: date
    fecha_vencimiento: date
    estado: str
    observaciones: Optional[str] = None
    nombre_profesional: Optional[str] = None
    matricula_profesional: Optional[str] = None
    fecha_creacion: datetime
    total: float = 0
    items: List[PresupuestoItemOut] = []
    paciente: Optional[PacientePresupuestoSimple] = None

    model_config = {"from_attributes": True}


class PresupuestoSugerencia(BaseModel):
    descripcion: str
    categoria: Optional[str] = None
    precio_unitario: Optional[float] = None
    origen: str
