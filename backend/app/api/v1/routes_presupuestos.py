from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.deps import TenantContext, get_current_user, require_roles
from app.models import Usuario
from app.schemas import (
    ConsultaOut,
    PresupuestoAceptar,
    PresupuestoCreate,
    PresupuestoOut,
    PresupuestoSugerencia,
    PresupuestoUpdate,
)
from app.services.presupuestos import PresupuestosService
from app.utils import validate_pagination_params

router = APIRouter(prefix="/presupuestos", tags=["presupuestos"])


@router.get("/sugerencias", response_model=List[PresupuestoSugerencia])
def sugerencias(
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
    q: str = Query(None),
):
    tenant = TenantContext(current_user)
    return PresupuestosService.sugerencias(db, tenant.user_id, q=q)


@router.get("/", response_model=List[PresupuestoOut])
def list_presupuestos(
    response: Response,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    paciente_id: int = Query(None),
):
    tenant = TenantContext(current_user)
    pagination = validate_pagination_params(limit, offset)
    items, total = PresupuestosService.list_presupuestos(
        db, tenant.user_id, **pagination, paciente_id=paciente_id
    )
    response.headers["X-Total-Count"] = str(total)
    return items


@router.post("/", response_model=PresupuestoOut)
def create_presupuesto(
    dto: PresupuestoCreate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    try:
        return PresupuestosService.create_presupuesto(db, dto, tenant.user_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/{presupuesto_id}", response_model=PresupuestoOut)
def get_presupuesto(
    presupuesto_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    presupuesto = PresupuestosService.get_presupuesto(db, presupuesto_id, tenant.user_id)
    if not presupuesto:
        raise HTTPException(status_code=404, detail="Presupuesto no encontrado")
    return presupuesto


@router.patch("/{presupuesto_id}", response_model=PresupuestoOut)
def update_presupuesto(
    presupuesto_id: int,
    dto: PresupuestoUpdate,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    try:
        updated = PresupuestosService.update_presupuesto(db, presupuesto_id, dto, tenant.user_id)
        if not updated:
            raise HTTPException(status_code=404, detail="Presupuesto no encontrado")
        return updated
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.delete("/{presupuesto_id}", status_code=204)
def delete_presupuesto(
    presupuesto_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    try:
        if not PresupuestosService.delete_presupuesto(db, presupuesto_id, tenant.user_id):
            raise HTTPException(status_code=404, detail="Presupuesto no encontrado")
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/{presupuesto_id}/aceptar", response_model=ConsultaOut)
def aceptar_presupuesto(
    presupuesto_id: int,
    dto: PresupuestoAceptar,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    try:
        return PresupuestosService.aceptar(db, presupuesto_id, dto, tenant.user_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/{presupuesto_id}/pdf")
def export_pdf(
    presupuesto_id: int,
    db: Session = Depends(get_db),
    current_user: Usuario = Depends(get_current_user),
    _=Depends(require_roles()),
):
    tenant = TenantContext(current_user)
    try:
        pdf, filename = PresupuestosService.pdf_bytes(db, presupuesto_id, tenant.user_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    safe_name = filename.replace('"', "")
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )
