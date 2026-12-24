from __future__ import annotations

from sqlalchemy.orm import Session

from app.repositories.pagos import (
    create_pago,
    delete_pago,
    list_consultas_con_paciente,
    list_pagos,
)
from app.schemas import DeudaPaciente, DeudaResumen, DeudaTratamiento, PagoCreate, PagoOut
from app.services.saldos import agrupar_deuda_por_paciente, deuda_por_consultas, sum_pagos_por_consulta


class PagosService:
    @staticmethod
    def list_pagos(
        db: Session,
        usuario_id: int,
        paciente_id: int | None = None,
        consulta_id: int | None = None,
        presupuesto_id: int | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[PagoOut]:
        pagos = list_pagos(
            db,
            usuario_id,
            paciente_id=paciente_id,
            consulta_id=consulta_id,
            presupuesto_id=presupuesto_id,
            limit=limit,
            offset=offset,
        )
        return [PagoOut.model_validate(p) for p in pagos if float(p.monto or 0) > 0]

    @staticmethod
    def create_pago(db: Session, dto: PagoCreate, usuario_id: int) -> PagoOut:
        return PagoOut.model_validate(create_pago(db, dto, usuario_id))

    @staticmethod
    def delete_pago(db: Session, pago_id: int, usuario_id: int) -> bool:
        return delete_pago(db, pago_id, usuario_id)

    @staticmethod
    def resumen(db: Session, usuario_id: int, paciente_id: int | None = None) -> DeudaResumen:
        consultas = list_consultas_con_paciente(db, usuario_id, paciente_id=paciente_id)
        pagos_map = sum_pagos_por_consulta(db, usuario_id, [c.id for c in consultas])
        tratamientos = deuda_por_consultas(consultas, pagos_map)
        por_paciente = agrupar_deuda_por_paciente(tratamientos)
        return DeudaResumen(
            total_por_cobrar=round(sum(t["saldo"] for t in tratamientos), 2),
            pacientes_con_deuda=len(por_paciente),
            tratamientos_con_deuda=len(tratamientos),
            por_tratamiento=[DeudaTratamiento(**t) for t in tratamientos],
            por_paciente=[DeudaPaciente(**p) for p in por_paciente],
        )
