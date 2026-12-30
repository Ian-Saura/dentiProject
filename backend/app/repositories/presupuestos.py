from __future__ import annotations

from datetime import timedelta
from typing import Dict, List, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.core.tiempo import hoy_argentina
from app.models import Paciente, PrestacionUsuario, Presupuesto, PresupuestoItem
from app.models.presupuestos import EstadoPresupuesto
from app.schemas import PresupuestoCreate, PresupuestoUpdate


def _item_subtotal(cantidad: float, precio_unitario: float) -> float:
    return round(float(cantidad) * float(precio_unitario), 2)


def reabrir_presupuesto(presupuesto: Presupuesto) -> None:
    """Vuelve a dejar disponible un presupuesto aceptado cuya prestación se eliminó."""
    presupuesto.consulta_id = None
    presupuesto.estado = (
        EstadoPresupuesto.vencido.value
        if presupuesto.fecha_vencimiento < hoy_argentina()
        else EstadoPresupuesto.vigente.value
    )


def _refresh_estado(presupuesto: Presupuesto) -> None:
    # Aceptar siempre crea la prestación: si no está, es que la eliminaron
    if presupuesto.estado == EstadoPresupuesto.aceptado.value and presupuesto.consulta_id is None:
        reabrir_presupuesto(presupuesto)
        return
    if presupuesto.estado in (EstadoPresupuesto.aceptado.value, EstadoPresupuesto.rechazado.value):
        return
    if presupuesto.fecha_vencimiento < hoy_argentina():
        presupuesto.estado = EstadoPresupuesto.vencido.value


def list_presupuestos(
    db: Session,
    usuario_id: int,
    *,
    limit: int = 50,
    offset: int = 0,
    paciente_id: Optional[int] = None,
) -> List[Presupuesto]:
    query = (
        select(Presupuesto)
        .where(Presupuesto.usuario_id == usuario_id)
        .options(joinedload(Presupuesto.items), joinedload(Presupuesto.paciente))
        .order_by(Presupuesto.fecha_creacion.desc())
        .limit(limit)
        .offset(offset)
    )
    if paciente_id:
        query = query.where(Presupuesto.paciente_id == paciente_id)
    presupuestos = db.execute(query).unique().scalars().all()
    for presupuesto in presupuestos:
        _refresh_estado(presupuesto)
    if any(db.is_modified(presupuesto) for presupuesto in presupuestos):
        db.commit()
        # El commit vence lo cargado: se relee todo junto y no fila por fila
        presupuestos = db.execute(query).unique().scalars().all()
    return presupuestos


def count_presupuestos(db: Session, usuario_id: int, paciente_id: Optional[int] = None) -> int:
    query = select(func.count(Presupuesto.id)).where(Presupuesto.usuario_id == usuario_id)
    if paciente_id:
        query = query.where(Presupuesto.paciente_id == paciente_id)
    return db.execute(query).scalar_one()


def get_presupuesto(db: Session, presupuesto_id: int, usuario_id: int) -> Optional[Presupuesto]:
    query = (
        select(Presupuesto)
        .where(Presupuesto.id == presupuesto_id, Presupuesto.usuario_id == usuario_id)
        .options(joinedload(Presupuesto.items), joinedload(Presupuesto.paciente))
    )
    presupuesto = db.execute(query).unique().scalar_one_or_none()
    if presupuesto:
        previous = presupuesto.estado
        _refresh_estado(presupuesto)
        if previous != presupuesto.estado:
            db.commit()
            db.refresh(presupuesto)
    return presupuesto


def create_presupuesto(db: Session, dto: PresupuestoCreate, usuario_id: int) -> Presupuesto:
    paciente = db.execute(
        select(Paciente).where(Paciente.id == dto.paciente_id, Paciente.usuario_id == usuario_id)
    ).scalar_one_or_none()
    if not paciente:
        raise ValueError("Paciente no pertenece al usuario")

    fecha_emision = dto.fecha_emision or hoy_argentina()
    presupuesto = Presupuesto(
        usuario_id=usuario_id,
        paciente_id=dto.paciente_id,
        titulo=dto.titulo.strip(),
        dias_validez=dto.dias_validez,
        fecha_emision=fecha_emision,
        fecha_vencimiento=fecha_emision + timedelta(days=dto.dias_validez),
        estado=EstadoPresupuesto.vigente.value,
        observaciones=dto.observaciones,
        nombre_profesional=(dto.nombre_profesional or "").strip() or None,
        matricula_profesional=(dto.matricula_profesional or "").strip() or None,
    )
    for item in dto.items:
        presupuesto.items.append(
            PresupuestoItem(
                categoria=item.categoria.value if hasattr(item.categoria, "value") else item.categoria,
                descripcion=item.descripcion.strip(),
                cantidad=item.cantidad,
                precio_unitario=item.precio_unitario,
                subtotal=_item_subtotal(item.cantidad, item.precio_unitario),
            )
        )
    db.add(presupuesto)
    db.commit()
    return get_presupuesto(db, presupuesto.id, usuario_id)


def update_presupuesto(
    db: Session, presupuesto_id: int, dto: PresupuestoUpdate, usuario_id: int
) -> Optional[Presupuesto]:
    presupuesto = get_presupuesto(db, presupuesto_id, usuario_id)
    if not presupuesto:
        return None
    if presupuesto.estado == EstadoPresupuesto.aceptado.value:
        raise ValueError("No se puede editar un presupuesto aceptado")

    if dto.estado == EstadoPresupuesto.aceptado:
        raise ValueError("Para aceptar el presupuesto usá la opción Aceptar, así se crea la prestación")

    data = dto.model_dump(exclude_unset=True)
    items = data.pop("items", None)
    if "titulo" in data and data["titulo"]:
        data["titulo"] = data["titulo"].strip()
    if "nombre_profesional" in data:
        data["nombre_profesional"] = (data["nombre_profesional"] or "").strip() or None
    if "matricula_profesional" in data:
        data["matricula_profesional"] = (data["matricula_profesional"] or "").strip() or None
    for field, value in data.items():
        if field == "estado" and value is not None:
            setattr(presupuesto, field, value.value if hasattr(value, "value") else value)
        else:
            setattr(presupuesto, field, value)

    if "dias_validez" in data or "fecha_emision" in data:
        presupuesto.fecha_vencimiento = presupuesto.fecha_emision + timedelta(days=presupuesto.dias_validez)
        if presupuesto.estado not in (EstadoPresupuesto.aceptado.value, EstadoPresupuesto.rechazado.value):
            presupuesto.estado = (
                EstadoPresupuesto.vencido.value
                if presupuesto.fecha_vencimiento < hoy_argentina()
                else EstadoPresupuesto.vigente.value
            )

    if items is not None:
        presupuesto.items.clear()
        for item in items:
            presupuesto.items.append(
                PresupuestoItem(
                    categoria=item["categoria"].value if hasattr(item["categoria"], "value") else item["categoria"],
                    descripcion=item["descripcion"].strip(),
                    cantidad=item["cantidad"],
                    precio_unitario=item["precio_unitario"],
                    subtotal=_item_subtotal(item["cantidad"], item["precio_unitario"]),
                )
            )

    db.commit()
    return get_presupuesto(db, presupuesto.id, usuario_id)


def delete_presupuesto(db: Session, presupuesto_id: int, usuario_id: int) -> bool:
    presupuesto = get_presupuesto(db, presupuesto_id, usuario_id)
    if not presupuesto:
        return False
    if presupuesto.estado == EstadoPresupuesto.aceptado.value:
        raise ValueError("No se puede eliminar un presupuesto aceptado")
    db.delete(presupuesto)
    db.commit()
    return True


def list_sugerencias(db: Session, usuario_id: int, q: Optional[str] = None, limit: int = 20) -> List[Dict]:
    term = (q or "").strip()
    results: List[Dict] = []
    seen = set()

    items_query = (
        select(PresupuestoItem.descripcion, PresupuestoItem.categoria, PresupuestoItem.precio_unitario)
        .join(Presupuesto, PresupuestoItem.presupuesto_id == Presupuesto.id)
        .where(Presupuesto.usuario_id == usuario_id)
        .order_by(PresupuestoItem.id.desc())
        .limit(80)
    )
    if term:
        items_query = items_query.where(PresupuestoItem.descripcion.ilike(f"%{term}%"))
    for descripcion, categoria, precio in db.execute(items_query).all():
        key = descripcion.strip().lower()
        if key in seen:
            continue
        seen.add(key)
        results.append({
            "descripcion": descripcion,
            "categoria": categoria,
            "precio_unitario": float(precio) if precio is not None else None,
            "origen": "presupuesto",
        })

    prest_query = select(PrestacionUsuario.nombre_personalizado).where(
        PrestacionUsuario.usuario_id == usuario_id,
        PrestacionUsuario.nombre_personalizado.is_not(None),
    )
    if term:
        prest_query = prest_query.where(PrestacionUsuario.nombre_personalizado.ilike(f"%{term}%"))
    prest_query = prest_query.order_by(PrestacionUsuario.id.desc()).limit(40)
    for (nombre,) in db.execute(prest_query).all():
        if not nombre:
            continue
        key = nombre.strip().lower()
        if key in seen:
            continue
        seen.add(key)
        results.append({
            "descripcion": nombre,
            "categoria": "prestacion",
            "precio_unitario": None,
            "origen": "prestacion",
        })

    return results[:limit]
