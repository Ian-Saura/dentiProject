from __future__ import annotations

from datetime import date
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.models import Consulta, Paciente, Pago, Presupuesto
from app.schemas import PagoCreate
from app.services.saldos import compute_consulta_saldo, sum_pagos_por_consulta


def list_pagos(
    db: Session,
    usuario_id: int,
    *,
    paciente_id: Optional[int] = None,
    consulta_id: Optional[int] = None,
    presupuesto_id: Optional[int] = None,
    limit: int = 100,
    offset: int = 0,
) -> List[Pago]:
    query = (
        select(Pago)
        .where(Pago.usuario_id == usuario_id)
        .order_by(Pago.fecha.desc(), Pago.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if paciente_id:
        query = query.where(Pago.paciente_id == paciente_id)
    if consulta_id:
        query = query.where(Pago.consulta_id == consulta_id)
    if presupuesto_id:
        query = query.where(Pago.presupuesto_id == presupuesto_id)
    return db.execute(query).scalars().all()


def get_pago(db: Session, pago_id: int, usuario_id: int) -> Optional[Pago]:
    return db.execute(
        select(Pago).where(Pago.id == pago_id, Pago.usuario_id == usuario_id)
    ).scalar_one_or_none()


def create_pago(db: Session, dto: PagoCreate, usuario_id: int) -> Pago:
    if not dto.consulta_id and not dto.presupuesto_id:
        raise ValueError("El pago debe estar vinculado a una prestación o un presupuesto")

    paciente = db.execute(
        select(Paciente).where(Paciente.id == dto.paciente_id, Paciente.usuario_id == usuario_id)
    ).scalar_one_or_none()
    if not paciente:
        raise ValueError("Paciente no pertenece al usuario")

    consulta = None
    if dto.consulta_id:
        consulta = db.execute(
            select(Consulta).where(Consulta.id == dto.consulta_id, Consulta.usuario_id == usuario_id)
        ).scalar_one_or_none()
        if not consulta:
            raise ValueError("Prestación no encontrada")
        if consulta.paciente_id != dto.paciente_id:
            raise ValueError("La prestación no pertenece a ese paciente")

        pagos_map = sum_pagos_por_consulta(db, usuario_id, [consulta.id])
        has_pagos = consulta.id in pagos_map
        abonado, saldo = compute_consulta_saldo(consulta, pagos_map.get(consulta.id), has_pagos)
        if dto.monto - saldo > 0.009:
            raise ValueError(f"El pago supera el saldo pendiente (${saldo:,.2f})")

    if dto.presupuesto_id:
        presupuesto = db.execute(
            select(Presupuesto).where(
                Presupuesto.id == dto.presupuesto_id, Presupuesto.usuario_id == usuario_id
            )
        ).scalar_one_or_none()
        if not presupuesto:
            raise ValueError("Presupuesto no encontrado")

    pago = Pago(
        usuario_id=usuario_id,
        paciente_id=dto.paciente_id,
        consulta_id=dto.consulta_id,
        presupuesto_id=dto.presupuesto_id,
        monto=dto.monto,
        medio_pago=dto.medio_pago,
        fecha=dto.fecha or date.today(),
        notas=dto.notas,
    )
    db.add(pago)
    db.commit()
    db.refresh(pago)
    return pago


def delete_pago(db: Session, pago_id: int, usuario_id: int) -> bool:
    pago = get_pago(db, pago_id, usuario_id)
    if not pago:
        return False
    db.delete(pago)
    db.commit()
    return True


def list_consultas_con_paciente(db: Session, usuario_id: int, paciente_id: Optional[int] = None) -> List[Consulta]:
    query = (
        select(Consulta)
        .where(Consulta.usuario_id == usuario_id)
        .options(joinedload(Consulta.paciente), joinedload(Consulta.prestacion_usuario))
    )
    if paciente_id:
        query = query.where(Consulta.paciente_id == paciente_id)
    return db.execute(query).unique().scalars().all()
