from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.tiempo import hoy_argentina
from app.models import Consulta, Pago, Prestacion, PrestacionUsuario, Presupuesto
from app.models.consultas import MedioPago
from app.models.presupuestos import EstadoPresupuesto
from app.repositories.presupuestos import (
    count_presupuestos,
    create_presupuesto,
    delete_presupuesto,
    get_presupuesto,
    list_presupuestos,
    list_sugerencias,
    update_presupuesto,
)
from app.schemas import (
    ConsultaOut,
    PresupuestoAceptar,
    PresupuestoCreate,
    PresupuestoOut,
    PresupuestoSugerencia,
    PresupuestoUpdate,
)
from app.services.presupuesto_pdf import build_presupuesto_pdf
from app.services.saldos import attach_saldos, sum_pagos_por_consulta


def _total(presupuesto) -> float:
    return round(sum(float(item.subtotal or 0) for item in (presupuesto.items or [])), 2)


def _to_out(presupuesto) -> PresupuestoOut:
    out = PresupuestoOut.model_validate(presupuesto)
    out.total = _total(presupuesto)
    return out


def _resolve_base_prestacion(db: Session, titulo: str) -> Prestacion:
    prestacion = db.execute(
        select(Prestacion).where(Prestacion.nombre.ilike(titulo.strip())).order_by(Prestacion.id)
    ).scalars().first()
    if prestacion:
        return prestacion
    prestacion = db.execute(
        select(Prestacion).where(Prestacion.nombre.ilike("%consulta%")).order_by(Prestacion.id)
    ).scalars().first()
    if prestacion:
        return prestacion
    prestacion = db.execute(select(Prestacion).order_by(Prestacion.id)).scalars().first()
    if not prestacion:
        raise ValueError("No hay prestaciones en el catálogo para generar el tratamiento")
    return prestacion


class PresupuestosService:
    @staticmethod
    def list_presupuestos(
        db: Session,
        usuario_id: int,
        limit: int = 50,
        offset: int = 0,
        paciente_id: int | None = None,
    ) -> tuple[list[PresupuestoOut], int]:
        items = list_presupuestos(
            db, usuario_id, limit=limit, offset=offset, paciente_id=paciente_id
        )
        total = count_presupuestos(db, usuario_id, paciente_id=paciente_id)
        return [_to_out(item) for item in items], total

    @staticmethod
    def get_presupuesto(db: Session, presupuesto_id: int, usuario_id: int) -> PresupuestoOut | None:
        presupuesto = get_presupuesto(db, presupuesto_id, usuario_id)
        if not presupuesto:
            return None
        return _to_out(presupuesto)

    @staticmethod
    def create_presupuesto(db: Session, dto: PresupuestoCreate, usuario_id: int) -> PresupuestoOut:
        return _to_out(create_presupuesto(db, dto, usuario_id))

    @staticmethod
    def update_presupuesto(
        db: Session, presupuesto_id: int, dto: PresupuestoUpdate, usuario_id: int
    ) -> PresupuestoOut | None:
        presupuesto = update_presupuesto(db, presupuesto_id, dto, usuario_id)
        if not presupuesto:
            return None
        return _to_out(presupuesto)

    @staticmethod
    def delete_presupuesto(db: Session, presupuesto_id: int, usuario_id: int) -> bool:
        return delete_presupuesto(db, presupuesto_id, usuario_id)

    @staticmethod
    def sugerencias(db: Session, usuario_id: int, q: str | None = None) -> list[PresupuestoSugerencia]:
        return [PresupuestoSugerencia(**row) for row in list_sugerencias(db, usuario_id, q=q)]

    @staticmethod
    def aceptar(
        db: Session, presupuesto_id: int, dto: PresupuestoAceptar, usuario_id: int
    ) -> ConsultaOut:
        presupuesto = get_presupuesto(db, presupuesto_id, usuario_id)
        if not presupuesto:
            raise ValueError("Presupuesto no encontrado")
        # Bloquea la fila hasta el commit: con un doble clic el segundo pedido
        # espera y encuentra el presupuesto ya aceptado. Va después de
        # get_presupuesto porque ese puede hacer commit y soltar el bloqueo.
        # SQLite ignora el FOR UPDATE.
        presupuesto = db.execute(
            select(Presupuesto)
            .where(Presupuesto.id == presupuesto_id, Presupuesto.usuario_id == usuario_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).scalar_one_or_none()
        if not presupuesto:
            raise ValueError("Presupuesto no encontrado")
        if presupuesto.estado == EstadoPresupuesto.aceptado.value:
            raise HTTPException(status_code=409, detail="El presupuesto ya fue aceptado")
        if presupuesto.estado == EstadoPresupuesto.rechazado.value:
            raise ValueError("No se puede aceptar un presupuesto rechazado")

        total = _total(presupuesto)
        if total <= 0:
            raise ValueError("El presupuesto no tiene un total válido")
        # Pagos del presupuesto que no están en ninguna prestación (por ejemplo, si
        # se eliminó la que se había creado antes): pasan a la prestación nueva.
        pagos_sueltos = (
            Pago.presupuesto_id == presupuesto.id,
            Pago.usuario_id == usuario_id,
            Pago.consulta_id.is_(None),
        )
        ya_abonado = float(
            db.execute(select(func.coalesce(func.sum(Pago.monto), 0)).where(*pagos_sueltos)).scalar_one()
        )
        if dto.monto_abonado + ya_abonado > total + 0.009:
            if ya_abonado > 0:
                raise ValueError(
                    f"Este presupuesto ya tiene pagos por ${ya_abonado:,.2f}: "
                    "con la seña se supera el total"
                )
            raise ValueError("La seña no puede superar el total del presupuesto")

        base = _resolve_base_prestacion(db, presupuesto.titulo)
        prestacion_usuario = PrestacionUsuario(
            usuario_id=usuario_id,
            prestacion_id=base.id,
            nombre_personalizado=presupuesto.titulo,
            margen_ganancia_porcentaje=50,
        )
        db.add(prestacion_usuario)
        db.flush()

        medio = MedioPago(dto.medio_pago)
        consulta = Consulta(
            paciente_id=presupuesto.paciente_id,
            prestacion_usuario_id=prestacion_usuario.id,
            usuario_id=usuario_id,
            fecha_consulta=dto.fecha_consulta or hoy_argentina(),
            monto_ars=total,
            medio_pago=medio,
            presupuesto_id=presupuesto.id,
            observaciones=f"Generado desde presupuesto #{presupuesto.id}",
        )
        db.add(consulta)
        db.flush()

        db.execute(update(Pago).where(*pagos_sueltos).values(consulta_id=consulta.id))
        db.add(Pago(
            usuario_id=usuario_id,
            paciente_id=presupuesto.paciente_id,
            consulta_id=consulta.id,
            presupuesto_id=presupuesto.id,
            monto=dto.monto_abonado,
            medio_pago=dto.medio_pago,
            fecha=dto.fecha_consulta or hoy_argentina(),
            notas="Seña / pago inicial al aceptar presupuesto",
        ))

        presupuesto.estado = EstadoPresupuesto.aceptado.value
        presupuesto.consulta_id = consulta.id
        db.commit()

        from app.repositories.consultas import get_consulta
        loaded = get_consulta(db, consulta.id, usuario_id)
        attach_saldos([loaded], sum_pagos_por_consulta(db, usuario_id, [consulta.id]))
        return ConsultaOut.model_validate(loaded)

    @staticmethod
    def pdf_bytes(db: Session, presupuesto_id: int, usuario_id: int) -> tuple[bytes, str]:
        presupuesto = get_presupuesto(db, presupuesto_id, usuario_id)
        if not presupuesto:
            raise ValueError("Presupuesto no encontrado")
        from app.models import Usuario
        usuario = db.get(Usuario, usuario_id)
        pdf = build_presupuesto_pdf(presupuesto, usuario, _total(presupuesto))
        filename = f"presupuesto-{presupuesto.id}-{presupuesto.titulo[:40].strip()}.pdf"
        return pdf, filename
