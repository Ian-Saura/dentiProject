from __future__ import annotations

from typing import Dict, List, Optional
from datetime import date, time, datetime, timedelta

from sqlalchemy import select, func
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.exc import IntegrityError
from fastapi import HTTPException

from app.models import Turno, ConfiguracionTurnos
from app.models.turnos import EstadoTurno
from app.schemas.turnos import (
    TurnoCreate,
    TurnoUpdate,
    TurnoCreatePublic,
    ConfiguracionTurnosCreate,
    ConfiguracionTurnosUpdate,
)


# ==================== Turnos ====================

def list_turnos(
    db: Session,
    usuario_id: int,
    *,
    limit: int = 100,
    offset: int = 0,
    fecha_desde: Optional[date] = None,
    fecha_hasta: Optional[date] = None,
    estado: Optional[str] = None,
    paciente_id: Optional[int] = None,
) -> List[Turno]:
    """Lista turnos del profesional con filtros opcionales"""
    query = select(Turno).where(Turno.usuario_id == usuario_id).options(joinedload(Turno.paciente))

    if fecha_desde:
        query = query.where(Turno.fecha >= fecha_desde)
    if fecha_hasta:
        query = query.where(Turno.fecha <= fecha_hasta)
    if estado:
        query = query.where(Turno.estado == estado)
    if paciente_id:
        query = query.where(Turno.paciente_id == paciente_id)

    query = query.order_by(Turno.fecha, Turno.hora_inicio, Turno.id)
    query = query.limit(limit).offset(offset)
    
    return db.execute(query).scalars().all()


def count_turnos(
    db: Session,
    usuario_id: int,
    *,
    fecha_desde: Optional[date] = None,
    fecha_hasta: Optional[date] = None,
    estado: Optional[str] = None,
    paciente_id: Optional[int] = None,
) -> int:
    """Cuenta turnos del profesional con filtros opcionales"""
    query = select(func.count(Turno.id)).where(Turno.usuario_id == usuario_id)

    if fecha_desde:
        query = query.where(Turno.fecha >= fecha_desde)
    if fecha_hasta:
        query = query.where(Turno.fecha <= fecha_hasta)
    if estado:
        query = query.where(Turno.estado == estado)
    if paciente_id:
        query = query.where(Turno.paciente_id == paciente_id)

    return db.execute(query).scalar() or 0


def get_turno(db: Session, turno_id: int, usuario_id: int) -> Optional[Turno]:
    """Obtiene un turno específico del profesional"""
    query = select(Turno).where(
        Turno.id == turno_id,
        Turno.usuario_id == usuario_id
    )
    return db.execute(query).scalar_one_or_none()


def get_turno_by_token(db: Session, token: str) -> Optional[Turno]:
    """Obtiene un turno por su token de reserva (para acceso público)"""
    query = select(Turno).where(Turno.token_reserva == token)
    return db.execute(query).scalar_one_or_none()


def paciente_es_del_usuario(db: Session, paciente_id: int, usuario_id: int) -> bool:
    """Indica si el paciente existe y pertenece al profesional"""
    from app.models import Paciente

    query = select(Paciente.id).where(Paciente.id == paciente_id, Paciente.usuario_id == usuario_id)
    return db.execute(query).scalar_one_or_none() is not None


def create_turno(db: Session, dto: TurnoCreate, usuario_id: int) -> Turno:
    """Crea un nuevo turno desde el panel del profesional"""
    # Calcular hora_fin
    hora_inicio_dt = datetime.combine(date.today(), dto.hora_inicio)
    hora_fin_dt = hora_inicio_dt + timedelta(minutes=dto.duracion_minutos)
    hora_fin = hora_fin_dt.time()

    turno_data = dto.model_dump()
    turno_data['hora_fin'] = hora_fin
    turno_data['usuario_id'] = usuario_id
    
    # Remover dni_paciente ya que no es columna de la tabla (solo se usa para buscar/crear paciente)
    turno_data.pop('dni_paciente', None)
    
    # Si tiene paciente_id, marcarlo como reservado
    if dto.paciente_id:
        turno_data['estado'] = 'reservado'
    
    turno = Turno(**turno_data)
    db.add(turno)
    db.commit()
    db.refresh(turno)
    return turno


def create_turno_publico(db: Session, dto: TurnoCreatePublic, usuario_id: int, token: str) -> Turno:
    """Crea una reserva de turno desde el formulario público"""
    from app.models import Paciente
    
    # Calcular hora_fin
    hora_inicio_dt = datetime.combine(date.today(), dto.hora_inicio)
    hora_fin_dt = hora_inicio_dt + timedelta(minutes=dto.duracion_minutos)
    hora_fin = hora_fin_dt.time()

    # Buscar o crear paciente por DNI
    paciente_id = None
    if dto.dni_paciente:
        # Buscar paciente existente
        query = select(Paciente).where(
            Paciente.dni == dto.dni_paciente,
            Paciente.usuario_id == usuario_id
        )
        paciente_existente = db.execute(query).scalar_one_or_none()
        
        if paciente_existente:
            # El formulario es anónimo: se vincula el turno pero no se toca la ficha.
            # Los datos de contacto que escribió quedan en las columnas del turno.
            paciente_id = paciente_existente.id
        else:
            # Crear nuevo paciente
            nuevo_paciente = Paciente(
                usuario_id=usuario_id,
                nombre=dto.nombre_paciente,
                apellido=dto.apellido_paciente,
                dni=dto.dni_paciente,
                telefono=dto.telefono_paciente or '',
                email=dto.email_paciente,
                activo=True,
                fecha_registro=datetime.now()
            )
            db.add(nuevo_paciente)
            db.flush()  # Flush para obtener el ID
            paciente_id = nuevo_paciente.id

    turno = Turno(
        usuario_id=usuario_id,
        paciente_id=paciente_id,
        fecha=dto.fecha,
        hora_inicio=dto.hora_inicio,
        hora_fin=hora_fin,
        duracion_minutos=dto.duracion_minutos,
        estado='reservado',
        nombre_paciente=dto.nombre_paciente,
        apellido_paciente=dto.apellido_paciente,
        telefono_paciente=dto.telefono_paciente,
        email_paciente=dto.email_paciente,
        motivo_consulta=dto.motivo_consulta,
        token_reserva=token,
        creado_por_publico=True,
    )
    
    db.add(turno)
    db.commit()
    db.refresh(turno)
    return turno


def update_turno(
    db: Session, turno_id: int, dto: TurnoUpdate, usuario_id: int
) -> Optional[Turno]:
    """Actualiza un turno existente"""
    turno = get_turno(db, turno_id, usuario_id)
    if not turno:
        return None

    update_data = dto.model_dump(exclude_unset=True)

    # No es columna del turno: sale del paciente vinculado
    update_data.pop('dni_paciente', None)

    # Columnas obligatorias: un null se toma como "sin cambios"
    for campo in ('fecha', 'hora_inicio', 'duracion_minutos', 'estado', 'confirmado_por_paciente'):
        if campo in update_data and update_data[campo] is None:
            del update_data[campo]

    # Un turno que cambia de día u hora necesita un recordatorio nuevo
    if (
        update_data.get('fecha', turno.fecha) != turno.fecha
        or update_data.get('hora_inicio', turno.hora_inicio) != turno.hora_inicio
    ):
        turno.recordatorio_enviado = False
    
    # Si se actualiza la hora o duración, recalcular hora_fin
    if 'hora_inicio' in update_data or 'duracion_minutos' in update_data:
        hora_inicio = update_data.get('hora_inicio', turno.hora_inicio)
        duracion = update_data.get('duracion_minutos', turno.duracion_minutos)
        
        hora_inicio_dt = datetime.combine(date.today(), hora_inicio)
        hora_fin_dt = hora_inicio_dt + timedelta(minutes=duracion)
        update_data['hora_fin'] = hora_fin_dt.time()
    
    for field, value in update_data.items():
        setattr(turno, field, value)

    db.commit()
    db.refresh(turno)
    return turno


def delete_turno(db: Session, turno_id: int, usuario_id: int) -> bool:
    """Elimina un turno"""
    turno = get_turno(db, turno_id, usuario_id)
    if not turno:
        return False

    db.delete(turno)
    db.commit()
    return True


def cancelar_turno(db: Session, turno_id: int, usuario_id: int, motivo: Optional[str] = None) -> Optional[Turno]:
    """Cancela un turno"""
    turno = get_turno(db, turno_id, usuario_id)
    if not turno:
        return None
    
    turno.estado = 'cancelado'
    if motivo:
        if turno.observaciones:
            turno.observaciones += f"\n\nMotivo cancelación: {motivo}"
        else:
            turno.observaciones = f"Motivo cancelación: {motivo}"
    
    db.commit()
    db.refresh(turno)
    return turno


def confirmar_turno_paciente(db: Session, token: str) -> Optional[Turno]:
    """Confirma un turno por parte del paciente usando el token"""
    turno = get_turno_by_token(db, token)
    if not turno:
        return None

    if turno.estado != EstadoTurno.reservado:
        # Un turno cancelado ya liberó su horario: confirmarlo podría pisar a otro paciente
        if turno.estado == EstadoTurno.confirmado:
            detalle = "Este turno ya está confirmado."
        elif turno.estado == EstadoTurno.cancelado:
            detalle = "Este turno fue cancelado y no se puede confirmar. Reservá uno nuevo."
        else:
            detalle = "Este turno ya no se puede confirmar."
        raise HTTPException(status_code=400, detail=detalle)
    
    turno.confirmado_por_paciente = True
    turno.estado = 'confirmado'
    
    db.commit()
    db.refresh(turno)
    return turno


# Estados que ocupan un lugar en la agenda
ESTADOS_QUE_OCUPAN = (EstadoTurno.disponible, EstadoTurno.reservado, EstadoTurno.confirmado)

# Identifica los bloqueos de agenda entre los advisory locks de la base
_CLAVE_BLOQUEO_AGENDA = 7201


def bloquear_agenda(db: Session, usuario_id: int) -> None:
    """
    Hace esperar a otras altas o cambios de turnos del mismo profesional hasta el commit
    o rollback de esta transacción, para que dos reservas simultáneas no tomen el mismo
    horario. Hay que llamarla antes de verificar disponibilidad y no hacer commit en el medio.
    """
    if db.get_bind().dialect.name != "postgresql":
        return
    db.execute(select(func.pg_advisory_xact_lock(_CLAVE_BLOQUEO_AGENDA, usuario_id)))


class TurnosOcupados:
    """Horarios tomados de un rango de fechas. Se leen con una sola consulta, la primera vez que hacen falta."""

    def __init__(self, db: Session, usuario_id: int, fecha_desde: date, fecha_hasta: date):
        self._db = db
        self._usuario_id = usuario_id
        # Un día antes: un turno largo puede terminar pasada la medianoche
        self._fecha_desde = fecha_desde - timedelta(days=1)
        self._fecha_hasta = fecha_hasta
        self._por_fecha: Optional[Dict[date, list]] = None

    def _cargar(self) -> Dict[date, list]:
        if self._por_fecha is None:
            query = select(Turno.id, Turno.fecha, Turno.hora_inicio, Turno.duracion_minutos).where(
                Turno.usuario_id == self._usuario_id,
                Turno.fecha >= self._fecha_desde,
                Turno.fecha <= self._fecha_hasta,
                Turno.estado.in_(ESTADOS_QUE_OCUPAN),
            )
            self._por_fecha = {}
            for turno_id, fecha, hora_inicio, duracion in self._db.execute(query):
                inicio = datetime.combine(fecha, hora_inicio)
                fin = inicio + timedelta(minutes=duracion)
                self._por_fecha.setdefault(fecha, []).append((turno_id, inicio, fin))
        return self._por_fecha

    def hay_conflicto(self, inicio: datetime, fin: datetime, excluir_turno_id: Optional[int] = None) -> bool:
        """Indica si algún turno se superpone con el intervalo [inicio, fin)"""
        por_fecha = self._cargar()
        dia = inicio.date() - timedelta(days=1)
        while dia <= fin.date():
            for turno_id, turno_inicio, turno_fin in por_fecha.get(dia, ()):
                if turno_id != excluir_turno_id and turno_inicio < fin and inicio < turno_fin:
                    return True
            dia += timedelta(days=1)
        return False


def check_disponibilidad(
    db: Session,
    usuario_id: int,
    fecha: date,
    hora_inicio: time,
    duracion_minutos: int,
    excluir_turno_id: Optional[int] = None,
    ocupados: Optional[TurnosOcupados] = None,
) -> bool:
    """
    Verifica si un slot está disponible (no hay otro turno en ese horario).
    Para revisar muchos slots, pasar `ocupados` ya armado para todo el rango.
    """
    inicio = datetime.combine(fecha, hora_inicio)
    fin = inicio + timedelta(minutes=duracion_minutos)
    if ocupados is None:
        ocupados = TurnosOcupados(db, usuario_id, fecha, fin.date())
    return not ocupados.hay_conflicto(inicio, fin, excluir_turno_id)


# ==================== Configuración de Turnos ====================

def get_configuracion_turnos(db: Session, usuario_id: int) -> Optional[ConfiguracionTurnos]:
    """Obtiene la configuración de turnos del profesional"""
    query = select(ConfiguracionTurnos).where(
        ConfiguracionTurnos.usuario_id == usuario_id
    )
    return db.execute(query).scalar_one_or_none()


def create_configuracion_turnos(
    db: Session, dto: ConfiguracionTurnosCreate, usuario_id: int
) -> ConfiguracionTurnos:
    """Crea la configuración de turnos del profesional"""
    config = ConfiguracionTurnos(**dto.model_dump(), usuario_id=usuario_id)
    db.add(config)
    db.commit()
    db.refresh(config)
    return config


def update_configuracion_turnos(
    db: Session, dto: ConfiguracionTurnosUpdate, usuario_id: int
) -> Optional[ConfiguracionTurnos]:
    """Actualiza la configuración de turnos del profesional"""
    config = get_configuracion_turnos(db, usuario_id)
    if not config:
        return None

    update_data = dto.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(config, field, value)

    db.commit()
    db.refresh(config)
    return config


def get_or_create_configuracion_turnos(
    db: Session, usuario_id: int
) -> ConfiguracionTurnos:
    """Obtiene o crea la configuración de turnos con valores por defecto"""
    config = get_configuracion_turnos(db, usuario_id)
    if not config:
        # Crear con valores por defecto
        default_config = ConfiguracionTurnosCreate(
            activo=False,  # Desactivado por defecto hasta que configure
            duraciones_permitidas=[30, 60],  # 30 min, 60 min, y custom en el frontend
            dias_anticipacion_min=0,  # Permite reservas el mismo día
            dias_anticipacion_max=90,
            horarios_atencion={},
            dias_bloqueados=[],
            intervalo_descanso_minutos=0,
            permitir_superposicion=False,
        )
        config = create_configuracion_turnos(db, default_config, usuario_id)
    
    return config
