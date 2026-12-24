from __future__ import annotations

from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator


class PagoCreate(BaseModel):
    model_config = {"extra": "forbid"}

    paciente_id: int
    consulta_id: Optional[int] = None
    presupuesto_id: Optional[int] = None
    monto: float = Field(..., gt=0)
    medio_pago: str = "efectivo"
    fecha: Optional[date] = None
    notas: Optional[str] = Field(None, max_length=500)

    @field_validator("medio_pago")
    @classmethod
    def validate_medio(cls, v: str) -> str:
        allowed = {"efectivo", "transferencia", "debito", "credito", "mercadopago", "otro"}
        if v not in allowed:
            raise ValueError("Medio de pago inválido")
        return v


class PagoOut(BaseModel):
    id: int
    paciente_id: int
    consulta_id: Optional[int] = None
    presupuesto_id: Optional[int] = None
    monto: float
    medio_pago: str
    fecha: date
    notas: Optional[str] = None
    fecha_creacion: datetime

    model_config = {"from_attributes": True}


class DeudaTratamiento(BaseModel):
    consulta_id: int
    paciente_id: int
    paciente_nombre: str
    tratamiento: str
    fecha_consulta: date
    monto_total: float
    monto_abonado: float
    saldo: float


class DeudaPaciente(BaseModel):
    paciente_id: int
    paciente_nombre: str
    saldo: float
    tratamientos_con_deuda: int


class DeudaResumen(BaseModel):
    total_por_cobrar: float
    pacientes_con_deuda: int
    tratamientos_con_deuda: int
    por_tratamiento: List[DeudaTratamiento] = []
    por_paciente: List[DeudaPaciente] = []
