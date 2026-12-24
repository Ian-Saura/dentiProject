from __future__ import annotations

import enum
from datetime import date, datetime
from typing import Optional, List

from pydantic import BaseModel, Field, validator


class MedioPago(str, enum.Enum):
    efectivo = "efectivo"
    transferencia = "transferencia"
    debito = "debito"
    credito = "credito"
    mercadopago = "mercadopago"
    otro = "otro"


class EstadoConsulta(str, enum.Enum):
    completada = "completada"
    pendiente = "pendiente"
    cancelada = "cancelada"
    no_asistio = "no_asistio"


class ConsultaCreate(BaseModel):
    model_config = {"extra": "forbid"}

    paciente_id: int
    prestacion_usuario_id: int
    fecha_consulta: date
    monto_ars: float = Field(..., gt=0)
    medio_pago: MedioPago
    pieza_dental: Optional[str] = Field(None, max_length=10)
    dientes_tratados: Optional[List[int]] = Field(default_factory=list)
    tiempo_real_minutos: Optional[int] = Field(None, gt=0)
    estado: EstadoConsulta = EstadoConsulta.completada
    proxima_cita: Optional[date] = None
    observaciones: Optional[str] = Field(None, max_length=1000)
    notas_privadas: Optional[str] = Field(None, max_length=1000)
    descuento_aplicado: float = Field(0.0, ge=0, le=100)
    presupuesto_id: Optional[int] = None
    monto_abonado: Optional[float] = Field(None, ge=0)


class ConsultaUpdate(BaseModel):
    model_config = {"extra": "forbid"}

    paciente_id: Optional[int] = None
    prestacion_usuario_id: Optional[int] = None
    fecha_consulta: Optional[date] = None
    monto_ars: Optional[float] = Field(None, gt=0)
    medio_pago: Optional[MedioPago] = None
    pieza_dental: Optional[str] = Field(None, max_length=10)
    dientes_tratados: Optional[List[int]] = None
    tiempo_real_minutos: Optional[int] = Field(None, gt=0)
    estado: Optional[EstadoConsulta] = None
    proxima_cita: Optional[date] = None
    observaciones: Optional[str] = Field(None, max_length=1000)
    notas_privadas: Optional[str] = Field(None, max_length=1000)
    descuento_aplicado: Optional[float] = Field(None, ge=0, le=100)
    presupuesto_id: Optional[int] = None


class PacienteSimple(BaseModel):
    id: int
    nombre: str
    apellido: Optional[str] = ""
    dni: Optional[str] = None
    
    model_config = {"from_attributes": True}


class PrestacionBase(BaseModel):
    id: int
    nombre: str
    
    model_config = {"from_attributes": True}


class PrestacionSimple(BaseModel):
    id: int
    nombre_personalizado: Optional[str] = None
    prestacion_id: Optional[int] = None
    prestacion: Optional[PrestacionBase] = None
    
    model_config = {"from_attributes": True}


class ConsultaOut(BaseModel):
    id: int
    paciente_id: int
    prestacion_usuario_id: int
    fecha_consulta: date
    monto_ars: float
    medio_pago: MedioPago
    pieza_dental: Optional[str] = None
    dientes_tratados: Optional[List[int]] = None
    tiempo_real_minutos: Optional[int] = None
    estado: EstadoConsulta
    proxima_cita: Optional[date] = None
    observaciones: Optional[str] = None
    notas_privadas: Optional[str] = None
    descuento_aplicado: float
    fecha_creacion: datetime
    presupuesto_id: Optional[int] = None
    monto_abonado: float = 0
    saldo: float = 0
    
    # Related objects - these will be populated from the ORM relationships
    paciente: Optional[PacienteSimple] = None
    prestacion_usuario: Optional[PrestacionSimple] = None

    model_config = {"from_attributes": True}
