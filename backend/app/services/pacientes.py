from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.repositories import (
    count_pacientes,
    create_paciente,
    delete_paciente,
    get_paciente,
    list_pacientes,
    update_paciente,
)
from app.schemas import PacienteCreate, PacienteOut, PacienteUpdate
from app.models import Paciente

# Largo de las columnas de texto médico en models/pacientes.py
MAX_TEXTO_MEDICO = 1000


def _es_dni_temporal(dni: str | None) -> bool:
    # "CSV-": importación; "TEMP-": migración que hizo obligatorio el DNI
    return not dni or dni.startswith(("CSV", "TEMP-"))


def _unir_textos(principal: str | None, duplicado: str | None) -> str | None:
    """Junta dos textos médicos sin repetir los renglones iguales."""
    # Se comparan renglones enteros: "Penicilina" está contenido en "Sin alergia
    # a la penicilina" y no por eso se puede descartar.
    renglones = [r.strip().lower() for r in (principal or "").splitlines()]
    nuevos = [
        r.strip() for r in (duplicado or "").splitlines()
        if r.strip() and r.strip().lower() not in renglones
    ]
    if not nuevos:
        return principal
    return "\n".join([principal.strip(), *nuevos] if (principal or "").strip() else nuevos)


class PacientesService:
    @staticmethod
    def list_pacientes(
        db: Session,
        usuario_id: int,
        limit: int = 50,
        offset: int = 0,
        order_by: str = None,
        filtros: dict = None,
    ) -> tuple[list[PacienteOut], int]:
        pacientes = list_pacientes(
            db, usuario_id, limit=limit, offset=offset, order_by=order_by, filtros=filtros
        )
        total = count_pacientes(db, usuario_id, filtros=filtros)
        return [PacienteOut.model_validate(paciente) for paciente in pacientes], total

    @staticmethod
    def get_paciente(db: Session, paciente_id: int, usuario_id: int) -> PacienteOut | None:
        paciente = get_paciente(db, paciente_id, usuario_id)
        if not paciente:
            return None
        return PacienteOut.model_validate(paciente)

    @staticmethod
    def create_paciente(db: Session, dto: PacienteCreate, usuario_id: int) -> PacienteOut:
        paciente = create_paciente(db, dto, usuario_id)
        return PacienteOut.model_validate(paciente)

    @staticmethod
    def update_paciente(
        db: Session, paciente_id: int, dto: PacienteUpdate, usuario_id: int
    ) -> PacienteOut | None:
        paciente = update_paciente(db, paciente_id, dto, usuario_id)
        if not paciente:
            return None
        return PacienteOut.model_validate(paciente)

    @staticmethod
    def delete_paciente(db: Session, paciente_id: int, usuario_id: int) -> bool:
        return delete_paciente(db, paciente_id, usuario_id)
    
    @staticmethod
    def find_or_create_paciente(
        db: Session, 
        nombre: str, 
        apellido: str, 
        dni: str, 
        usuario_id: int
    ) -> Paciente:
        """
        Find existing patient by DNI or create new one.
        DNI is now MANDATORY and used as the unique identifier.
        
        Args:
            db: Database session
            nombre: Patient first name
            apellido: Patient last name
            dni: Patient DNI (REQUIRED)
            usuario_id: User ID
            
        Returns:
            Paciente: Existing or newly created patient
        
        Raises:
            ValueError: If DNI is not provided or invalid
        """
        # Clean inputs
        nombre = nombre.strip()
        apellido = apellido.strip()
        dni_clean = dni.strip()
        
        if not dni_clean or len(dni_clean) < 7:
            raise ValueError("DNI es obligatorio y debe tener al menos 7 caracteres")
        
        # Find by DNI (unique identifier)
        existing = db.query(Paciente).filter(
            Paciente.usuario_id == usuario_id,
            func.lower(func.trim(Paciente.dni)) == dni_clean.lower()
        ).first()
        
        if existing:
            # Update name if it changed
            if existing.nombre != nombre or existing.apellido != apellido:
                existing.nombre = nombre
                existing.apellido = apellido
                db.commit()
            return existing
        
        # Create new patient with DNI
        paciente_dto = PacienteCreate(
            nombre=nombre,
            apellido=apellido,
            dni=dni_clean
        )
        
        return create_paciente(db, paciente_dto, usuario_id)
    
    @staticmethod
    def merge_pacientes(
        db: Session,
        paciente_principal_id: int,
        paciente_duplicado_id: int,
        usuario_id: int
    ) -> PacienteOut | None:
        """
        Merge duplicate patient into principal patient.
        Moves consultas, presupuestos, pagos and turnos from duplicate to principal,
        completes the principal's data and deletes duplicate.
        
        Args:
            db: Database session
            paciente_principal_id: ID of patient to keep
            paciente_duplicado_id: ID of patient to merge and delete
            usuario_id: User ID (for security)
            
        Returns:
            PacienteOut: Updated principal patient or None if error
        """
        from app.models import Consulta, Pago, Presupuesto
        from app.models.turnos import Turno

        if paciente_principal_id == paciente_duplicado_id:
            raise HTTPException(status_code=400, detail="No podés fusionar un paciente consigo mismo")

        # Verify both patients belong to user
        pacientes = {
            p.id: p
            for p in db.query(Paciente).filter(
                Paciente.id.in_([paciente_principal_id, paciente_duplicado_id]),
                Paciente.usuario_id == usuario_id
            ).order_by(Paciente.id).with_for_update()
        }
        principal = pacientes.get(paciente_principal_id)
        duplicado = pacientes.get(paciente_duplicado_id)

        if not principal or not duplicado:
            return None

        # Datos que gana el principal: se conserva lo suyo y se completa lo vacío
        cambios = {}
        for campo in (
            "telefono", "email", "fecha_nacimiento", "direccion", "obra_social",
            "numero_afiliado", "contacto_emergencia",
        ):
            if not getattr(principal, campo) and getattr(duplicado, campo):
                cambios[campo] = getattr(duplicado, campo)

        # Datos médicos: si los dos tienen algo distinto se guardan ambos
        for campo, nombre_campo in (
            ("alergias", "las alergias"),
            ("medicamentos_actuales", "los medicamentos actuales"),
            ("observaciones_medicas", "las observaciones médicas"),
        ):
            texto = _unir_textos(getattr(principal, campo), getattr(duplicado, campo))
            if texto == getattr(principal, campo):
                continue
            if len(texto) > MAX_TEXTO_MEDICO:
                raise HTTPException(
                    status_code=409,
                    detail=f"Al juntar {nombre_campo} de los dos pacientes se superan los "
                    f"{MAX_TEXTO_MEDICO} caracteres. Acortá el texto en uno de los dos y volvé a probar.",
                )
            cambios[campo] = texto

        previos = list(principal.tratamientos_previos or [])
        nuevos = [t for t in (duplicado.tratamientos_previos or []) if t not in previos]
        if nuevos:
            cambios["tratamientos_previos"] = previos + nuevos

        if _es_dni_temporal(principal.dni) and not _es_dni_temporal(duplicado.dni):
            cambios["dni"] = duplicado.dni

        # Move all consultas, presupuestos, pagos and turnos from duplicate to principal
        for modelo in (Consulta, Presupuesto, Pago, Turno):
            db.query(modelo).filter(
                modelo.paciente_id == paciente_duplicado_id
            ).update({"paciente_id": paciente_principal_id})

        # Primero se elimina el duplicado: en un mismo flush SQLAlchemy haría antes
        # el UPDATE y el DNI copiado chocaría con el del duplicado.
        db.expire(duplicado)
        db.delete(duplicado)
        db.flush()

        for campo, valor in cambios.items():
            setattr(principal, campo, valor)
        db.commit()
        db.refresh(principal)
        
        return PacienteOut.model_validate(principal)
