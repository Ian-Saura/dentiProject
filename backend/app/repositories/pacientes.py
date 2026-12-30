from __future__ import annotations

from typing import Dict, List, Optional

from sqlalchemy import String, and_, delete, func, not_, or_, select
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy.sql.functions import FunctionElement
from fastapi import HTTPException

from app.models import Paciente, Pago, Presupuesto
from app.schemas import PacienteCreate, PacienteUpdate


# Búsqueda sin acentos. No se usa la extensión unaccent porque puede no estar
# instalada en la base. Incluye las mayúsculas acentuadas porque lower() no las
# convierte en todas las configuraciones regionales.
_CON_ACENTO = "áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ"
_SIN_ACENTO = "aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc"
# Acentos guardados como carácter aparte (texto pegado desde macOS): se eliminan
_ACENTOS_SUELTOS = "\u0300\u0301\u0302\u0303\u0308\u0327"
_TABLA_ACENTOS = str.maketrans(_CON_ACENTO, _SIN_ACENTO, _ACENTOS_SUELTOS)


class _sin_acentos(FunctionElement):
    type = String()
    inherit_cache = True


@compiles(_sin_acentos)
def _sin_acentos_default(element, compiler, **kw):
    # translate() borra los caracteres de origen que no tienen reemplazo
    return "translate(lower(%s), '%s', '%s')" % (
        compiler.process(element.clauses, **kw), _CON_ACENTO + _ACENTOS_SUELTOS, _SIN_ACENTO
    )


@compiles(_sin_acentos, "sqlite")
def _sin_acentos_sqlite(element, compiler, **kw):
    # SQLite (pruebas) no tiene translate()
    sql = "lower(%s)" % compiler.process(element.clauses, **kw)
    for origen, destino in zip(_CON_ACENTO, _SIN_ACENTO):
        sql = f"replace({sql}, '{origen}', '{destino}')"
    for origen in _ACENTOS_SUELTOS:
        sql = f"replace({sql}, '{origen}', '')"
    return sql


def condicion_busqueda_paciente(q: str):
    """Condición para buscar pacientes por nombre completo (en cualquier orden) o DNI.

    Cada palabra tiene que aparecer en el nombre, el apellido o el DNI, sin
    distinguir mayúsculas ni acentos. Devuelve None si no hay nada que buscar.
    """
    palabras = q.replace(",", " ").lower().translate(_TABLA_ACENTOS).split()
    if not palabras:
        return None

    nombre = _sin_acentos(Paciente.nombre)
    apellido = _sin_acentos(Paciente.apellido)
    dni = _sin_acentos(Paciente.dni)
    condicion = and_(*[
        or_(
            nombre.contains(palabra, autoescape=True),
            apellido.contains(palabra, autoescape=True),
            dni.contains(palabra, autoescape=True),
        )
        for palabra in palabras
    ])

    # Dos letras: también buscar por iniciales (ej: "JP" = Juan Pérez)
    if len(palabras) == 1 and len(palabras[0]) == 2 and palabras[0].isalpha():
        inicial_nombre, inicial_apellido = palabras[0]
        condicion = or_(
            condicion,
            and_(nombre.startswith(inicial_nombre), apellido.startswith(inicial_apellido)),
        )
    return condicion


def _aplicar_filtros(query, filtros: Optional[Dict[str, any]]):
    if filtros:
        if "q" in filtros and filtros["q"]:
            condicion = condicion_busqueda_paciente(filtros["q"])
            if condicion is not None:
                query = query.where(condicion)
        if "activo" in filtros:
            query = query.where(Paciente.activo == filtros["activo"])
    return query


def list_pacientes(
    db: Session,
    usuario_id: int,
    *,
    limit: int = 50,
    offset: int = 0,
    order_by: Optional[str] = None,
    filtros: Optional[Dict[str, any]] = None,
) -> List[Paciente]:
    query = _aplicar_filtros(
        select(Paciente).where(Paciente.usuario_id == usuario_id), filtros
    )

    # Whitelist order_by
    allowed_orders = {
        "id": Paciente.id,
        "nombre": Paciente.nombre,
        "apellido": Paciente.apellido,
        "fecha_registro": Paciente.fecha_registro,
    }
    if order_by and order_by in allowed_orders:
        query = query.order_by(allowed_orders[order_by])
    else:
        query = query.order_by(Paciente.id.desc())

    query = query.limit(limit).offset(offset)
    return db.execute(query).scalars().all()


def count_pacientes(
    db: Session, usuario_id: int, filtros: Optional[Dict[str, any]] = None
) -> int:
    query = _aplicar_filtros(
        select(func.count(Paciente.id)).where(Paciente.usuario_id == usuario_id), filtros
    )
    return db.execute(query).scalar_one()


def get_paciente(db: Session, paciente_id: int, usuario_id: int) -> Optional[Paciente]:
    query = select(Paciente).where(
        Paciente.id == paciente_id, Paciente.usuario_id == usuario_id
    )
    return db.execute(query).scalar_one_or_none()


def create_paciente(db: Session, dto: PacienteCreate, usuario_id: int) -> Paciente:
    try:
        paciente = Paciente(**dto.model_dump(), usuario_id=usuario_id)
        db.add(paciente)
        db.commit()
        db.refresh(paciente)
        return paciente
    except IntegrityError as e:
        db.rollback()
        error_msg = str(e.orig)
        if 'dni' in error_msg.lower() and 'unique' in error_msg.lower():
            raise HTTPException(
                status_code=400,
                detail=f"Ya existe un paciente con DNI {dto.dni}. Los DNI deben ser únicos."
            )
        raise HTTPException(status_code=400, detail="No se pudo crear el paciente. Revisá los datos ingresados.")


def update_paciente(
    db: Session, paciente_id: int, dto: PacienteUpdate, usuario_id: int
) -> Optional[Paciente]:
    paciente = get_paciente(db, paciente_id, usuario_id)
    if not paciente:
        return None

    update_data = dto.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(paciente, field, value)

    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        error_msg = str(e.orig).lower()
        if "dni" in error_msg and "unique" in error_msg:
            raise HTTPException(
                status_code=409,
                detail=f"Ya tenés otro paciente con el DNI {update_data.get('dni')}. "
                "Revisá el número o fusioná los dos registros.",
            )
        raise HTTPException(
            status_code=400,
            detail="No se pudo guardar el paciente. Revisá los datos ingresados.",
        )
    db.refresh(paciente)
    return paciente


def delete_paciente(db: Session, paciente_id: int, usuario_id: int) -> bool:
    paciente = get_paciente(db, paciente_id, usuario_id)
    if not paciente:
        return False

    con_historial = HTTPException(
        status_code=409,
        detail="Este paciente tiene pagos o presupuestos registrados y no se puede eliminar. "
        "Podés marcarlo como inactivo.",
    )
    # Un pago en $0 sin prestación es solo la marca que quedó de una prestación
    # ya eliminada (ver services/saldos.py): no es historial.
    es_marca_suelta = and_(Pago.monto == 0, Pago.consulta_id.is_(None))
    tiene_pagos = db.execute(
        select(Pago.id).where(Pago.paciente_id == paciente.id, not_(es_marca_suelta)).limit(1)
    ).first()
    tiene_presupuestos = db.execute(
        select(Presupuesto.id).where(Presupuesto.paciente_id == paciente.id).limit(1)
    ).first()
    if tiene_pagos or tiene_presupuestos:
        raise con_historial

    try:
        db.execute(delete(Pago).where(Pago.paciente_id == paciente.id, es_marca_suelta))
        db.delete(paciente)
        db.commit()
    except IntegrityError:
        # Se registró un pago o presupuesto mientras se eliminaba
        db.rollback()
        raise con_historial
    return True
