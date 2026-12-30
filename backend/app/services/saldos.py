from __future__ import annotations

from collections import defaultdict
from typing import Dict, Iterable, List, Optional, Tuple

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Consulta, Pago


# Una prestación sin ninguna fila en `pagos` es anterior al registro de pagos (o
# importada) y se toma como cobrada. Una con filas que suman $0 se debe entera.
# Por eso una prestación que lleva pagos siempre conserva al menos una fila,
# aunque sea de $0: create_consulta la crea y delete_pago la repone.


def marcar_sin_pagos(db: Session, consulta: Consulta) -> None:
    """Deja asentado que la prestación lleva pagos aunque hoy no tenga ninguno."""
    db.add(Pago(
        usuario_id=consulta.usuario_id,
        paciente_id=consulta.paciente_id,
        consulta_id=consulta.id,
        presupuesto_id=consulta.presupuesto_id,
        monto=0,
        medio_pago=consulta.medio_pago.value if hasattr(consulta.medio_pago, "value") else consulta.medio_pago,
        fecha=consulta.fecha_consulta,
        notas="Sin pagos registrados",
    ))


def sum_pagos_por_consulta(db: Session, usuario_id: int, consulta_ids: Optional[Iterable[int]] = None) -> Dict[int, float]:
    query = (
        select(Pago.consulta_id, func.coalesce(func.sum(Pago.monto), 0))
        .where(Pago.usuario_id == usuario_id, Pago.consulta_id.is_not(None))
        .group_by(Pago.consulta_id)
    )
    if consulta_ids is not None:
        ids = list(consulta_ids)
        if not ids:
            return {}
        query = query.where(Pago.consulta_id.in_(ids))
    rows = db.execute(query).all()
    return {int(consulta_id): float(total) for consulta_id, total in rows if consulta_id is not None}


def compute_consulta_saldo(consulta: Consulta, pagos_sum: Optional[float], has_pagos: bool) -> Tuple[float, float]:
    total = float(consulta.monto_ars or 0)
    if not has_pagos:
        return total, 0.0
    abonado = float(pagos_sum or 0)
    saldo = max(0.0, round(total - abonado, 2))
    return abonado, saldo


def attach_saldos(consultas: List[Consulta], pagos_map: Dict[int, float]) -> List[Consulta]:
    for consulta in consultas:
        has_pagos = consulta.id in pagos_map
        abonado, saldo = compute_consulta_saldo(
            consulta, pagos_map.get(consulta.id), has_pagos
        )
        consulta.monto_abonado = abonado
        consulta.saldo = saldo
    return consultas


def deuda_por_consultas(consultas: List[Consulta], pagos_map: Dict[int, float]) -> List[dict]:
    items = []
    for consulta in consultas:
        has_pagos = consulta.id in pagos_map
        abonado, saldo = compute_consulta_saldo(
            consulta, pagos_map.get(consulta.id), has_pagos
        )
        if saldo <= 0:
            continue
        paciente = consulta.paciente
        nombre = f"{paciente.nombre} {paciente.apellido}".strip() if paciente else "Paciente"
        tratamiento = (
            consulta.prestacion_usuario.nombre_personalizado
            if consulta.prestacion_usuario and consulta.prestacion_usuario.nombre_personalizado
            else "Tratamiento"
        )
        items.append({
            "consulta_id": consulta.id,
            "paciente_id": consulta.paciente_id,
            "paciente_nombre": nombre,
            "tratamiento": tratamiento,
            "fecha_consulta": consulta.fecha_consulta,
            "monto_total": float(consulta.monto_ars or 0),
            "monto_abonado": abonado,
            "saldo": saldo,
        })
    return items


def agrupar_deuda_por_paciente(items: List[dict]) -> List[dict]:
    grouped: Dict[int, dict] = defaultdict(lambda: {
        "paciente_id": 0,
        "paciente_nombre": "",
        "saldo": 0.0,
        "tratamientos_con_deuda": 0,
    })
    for item in items:
        row = grouped[item["paciente_id"]]
        row["paciente_id"] = item["paciente_id"]
        row["paciente_nombre"] = item["paciente_nombre"]
        row["saldo"] = round(row["saldo"] + item["saldo"], 2)
        row["tratamientos_con_deuda"] += 1
    return sorted(grouped.values(), key=lambda x: x["saldo"], reverse=True)
