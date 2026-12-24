from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.deps import TenantContext, get_current_user, require_roles
from app.models import Usuario
from app.schemas import DeudaResumen, PagoCreate, PagoOut
from app.services.pagos import PagosService

router = APIRouter(prefix="/pagos", tags=["pagos"])


@router.get("/resumen", response_model=DeudaResumen)
def resumen_deuda(
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
    paciente_id: int = Query(None),
):
    tenant = TenantContext(current_user)
    return PagosService.resumen(db, tenant.user_id, paciente_id=paciente_id)


@router.get("/", response_model=List[PagoOut])
def list_pagos(
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
    paciente_id: int = Query(None),
    consulta_id: int = Query(None),
    presupuesto_id: int = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    tenant = TenantContext(current_user)
    return PagosService.list_pagos(
        db,
        tenant.user_id,
        paciente_id=paciente_id,
        consulta_id=consulta_id,
        presupuesto_id=presupuesto_id,
        limit=limit,
        offset=offset,
    )


@router.post("/", response_model=PagoOut)
def create_pago(
    dto: PagoCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    try:
        return PagosService.create_pago(db, dto, tenant.user_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.delete("/{pago_id}", status_code=204)
def delete_pago(
    pago_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    if not PagosService.delete_pago(db, pago_id, tenant.user_id):
        raise HTTPException(status_code=404, detail="Pago no encontrado")
