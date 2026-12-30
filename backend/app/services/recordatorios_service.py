"""
Recordatorios Service
Manages appointment reminders via WhatsApp, SMS, and Email
"""
from typing import List, Dict, Optional
from datetime import datetime, timedelta
from sqlalchemy.orm import Session
from sqlalchemy import and_
from loguru import logger

from app.core.tiempo import ahora_argentina, hoy_argentina
from app.models.turnos import Turno, EstadoTurno
from app.models.pacientes import Paciente
from app.services.mensajes_paciente import nombre_profesional
from app.services.twilio_service import twilio_service


class RecordatoriosService:
    """Service for managing appointment reminders"""

    @staticmethod
    def _omitido(motivo: str) -> Dict:
        """Resultado de un mensaje que no correspondía enviar: ni enviado ni fallido."""
        return {"success": False, "skipped": True, "message": motivo, "error": motivo}

    @staticmethod
    def datos_aviso_turno(turno: Turno) -> Optional[Dict]:
        """
        Datos sueltos para avisar al paciente, o None si no hay teléfono.
        No dependen de la sesión de base: se pueden usar después de responder el pedido.
        """
        paciente = turno.paciente_propio
        telefono = turno.telefono_paciente or (paciente.telefono if paciente else None)
        if not telefono or telefono.strip() == "":
            return None
        return {
            "to_phone": telefono,
            "patient_name": turno.nombre_paciente or (paciente.nombre if paciente else "paciente"),
            "appointment_date": datetime.combine(turno.fecha, turno.hora_inicio),
            "doctor_name": nombre_profesional(turno.usuario),
        }

    @staticmethod
    def avisar_confirmacion(turno_id: int, datos: Dict) -> None:
        """Avisa que se agendó el turno. Corre después de responder: los errores solo se registran."""
        try:
            result = twilio_service.send_appointment_confirmation(**datos, use_whatsapp=True)
            if not result.get("success"):
                logger.warning(f"Turno {turno_id}: no se envió la confirmación: {result.get('error')}")
        except Exception as e:
            logger.exception(f"Turno {turno_id}: error al enviar la confirmación: {e}")

    @staticmethod
    def avisar_cancelacion(turno_id: int, datos: Dict, motivo: Optional[str] = None) -> None:
        """Avisa que se canceló el turno. Corre después de responder: los errores solo se registran."""
        try:
            result = twilio_service.send_appointment_cancellation(**datos, motivo=motivo, use_whatsapp=True)
            if not result.get("success"):
                logger.warning(f"Turno {turno_id}: no se envió el aviso de cancelación: {result.get('error')}")
        except Exception as e:
            logger.exception(f"Turno {turno_id}: error al enviar el aviso de cancelación: {e}")
    
    @staticmethod
    def get_turnos_para_recordar(
        db: Session,
        usuario_id: int,
        dias_anticipacion: int = 1
    ) -> List[Turno]:
        """
        Get appointments that need reminders
        
        Args:
            db: Database session
            usuario_id: Doctor's user ID
            dias_anticipacion: Days in advance to send reminder (default: 1 day)
        
        Returns:
            List of appointments that need reminders
        """
        # Calculate target date
        target_date = hoy_argentina() + timedelta(days=dias_anticipacion)
        
        # Query turnos that:
        # 1. Are for the specified doctor
        # 2. Are on the target date
        # 3. Are reservado or confirmado
        # 4. Haven't had reminder sent yet
        # 5. Fueron creados hace más de 1 hora (para evitar recordatorios inmediatos)
        one_hour_ago = datetime.utcnow() - timedelta(hours=1)
        
        turnos = db.query(Turno).filter(
            and_(
                Turno.usuario_id == usuario_id,
                Turno.fecha == target_date,
                Turno.estado.in_([EstadoTurno.reservado, EstadoTurno.confirmado]),
                Turno.recordatorio_enviado == False,
                Turno.fecha_creacion < one_hour_ago  # Creado hace más de 1 hora
            )
        ).all()
        
        return turnos
    
    @staticmethod
    def enviar_recordatorio_turno(
        db: Session,
        turno: Turno,
        metodo: str = "whatsapp",
        doctor_name: Optional[str] = None,
        location: Optional[str] = None
    ) -> Dict:
        """
        Send reminder for a single appointment
        
        Args:
            db: Database session
            turno: Turno object
            metodo: "whatsapp", "sms", or "auto" (auto tries WhatsApp first, then SMS)
            doctor_name: Doctor's name (optional, will use usuario.nombre if not provided)
            location: Clinic location (optional)
        
        Returns:
            Dict with success status and details
        """
        # Verificar que el turno esté en el futuro (al menos 2 horas)
        now = ahora_argentina()
        turno_datetime = datetime.combine(turno.fecha, turno.hora_inicio)
        
        horas_hasta_turno = (turno_datetime - now).total_seconds() / 3600
        
        if horas_hasta_turno < 2:
            logger.info(f"Turno {turno.id}: Muy próximo o ya pasó, no se envía recordatorio")
            return RecordatoriosService._omitido("El turno ya pasó o empieza en menos de 2 horas")
        
        # Get patient phone
        telefono = None
        nombre_paciente = ""
        
        paciente = turno.paciente_propio
        if paciente and (paciente.telefono or "").strip():
            # Patient is registered
            telefono = paciente.telefono
            nombre_paciente = paciente.nombre
        else:
            # Sin paciente registrado, o la ficha no tiene teléfono: se usa el que quedó en el turno
            telefono = turno.telefono_paciente
            nombre_paciente = turno.nombre_paciente or "paciente"
        
        # Si no hay teléfono, no enviar mensaje (no es error, simplemente skip)
        if not telefono or telefono.strip() == "":
            logger.info(f"Turno {turno.id}: Sin teléfono, no se envía recordatorio")
            return RecordatoriosService._omitido("El paciente no tiene teléfono cargado")
        
        # Get doctor name
        if not doctor_name:
            doctor_name = nombre_profesional(turno.usuario)
        
        # Combine date and time
        appointment_datetime = datetime.combine(
            turno.fecha,
            turno.hora_inicio
        )
        
        # Send reminder based on method
        result = None
        
        if metodo == "whatsapp":
            result = twilio_service.send_appointment_reminder_whatsapp(
                to_phone=telefono,
                patient_name=nombre_paciente,
                appointment_date=appointment_datetime,
                doctor_name=doctor_name,
                location=location
            )
        elif metodo == "sms":
            result = twilio_service.send_appointment_reminder_sms(
                to_phone=telefono,
                patient_name=nombre_paciente,
                appointment_date=appointment_datetime,
                doctor_name=doctor_name
            )
        elif metodo == "auto":
            # Try WhatsApp first
            result = twilio_service.send_appointment_reminder_whatsapp(
                to_phone=telefono,
                patient_name=nombre_paciente,
                appointment_date=appointment_datetime,
                doctor_name=doctor_name,
                location=location
            )
            
            # If WhatsApp fails, try SMS
            if not result.get("success"):
                logger.warning(f"WhatsApp failed for turno {turno.id}, trying SMS")
                result = twilio_service.send_appointment_reminder_sms(
                    to_phone=telefono,
                    patient_name=nombre_paciente,
                    appointment_date=appointment_datetime,
                    doctor_name=doctor_name
                )
        else:
            return {
                "success": False,
                "error": f"Método no válido: {metodo}"
            }
        
        # Mark as sent if successful
        if result.get("success"):
            turno.recordatorio_enviado = True
            db.commit()
            logger.info(f"Recordatorio enviado para turno {turno.id} ({metodo})")
        
        return result
    
    @staticmethod
    def enviar_recordatorios_automaticos(
        db: Session,
        usuario_id: int,
        dias_anticipacion: int = 1,
        metodo: str = "auto"
    ) -> Dict:
        """
        Send automatic reminders for all upcoming appointments
        
        Args:
            db: Database session
            usuario_id: Doctor's user ID
            dias_anticipacion: Days in advance
            metodo: "whatsapp", "sms", or "auto"
        
        Returns:
            Dict with summary of sent reminders
        """
        turnos = RecordatoriosService.get_turnos_para_recordar(
            db=db,
            usuario_id=usuario_id,
            dias_anticipacion=dias_anticipacion
        )
        
        if not turnos:
            return {
                "success": True,
                "total": 0,
                "enviados": 0,
                "fallidos": 0,
                "omitidos": 0,
                "message": "No hay turnos para enviar recordatorios"
            }
        
        enviados = 0
        fallidos = 0
        omitidos = 0
        errores = []
        
        for turno in turnos:
            result = RecordatoriosService.enviar_recordatorio_turno(
                db=db,
                turno=turno,
                metodo=metodo
            )
            
            if result.get("skipped"):
                omitidos += 1
            elif result.get("success"):
                enviados += 1
            else:
                fallidos += 1
                errores.append({
                    "turno_id": turno.id,
                    "paciente": turno.nombre_paciente or (turno.paciente_propio.nombre if turno.paciente_propio else ""),
                    "error": result.get("error", "Unknown error")
                })
        
        logger.info(f"Recordatorios automáticos: {enviados} enviados, {fallidos} fallidos, {omitidos} omitidos")
        
        return {
            "success": True,
            "total": len(turnos),
            "enviados": enviados,
            "fallidos": fallidos,
            "omitidos": omitidos,
            "errores": errores if errores else None
        }
    
    @staticmethod
    def enviar_confirmacion_turno(
        db: Session,
        turno: Turno,
        metodo: str = "whatsapp",
        use_template: bool = False  # Desactivar templates por ahora
    ) -> Dict:
        """
        Send confirmation after appointment booking
        
        Args:
            db: Database session
            turno: Turno object
            metodo: "whatsapp" or "sms"
        
        Returns:
            Dict with success status
        """
        # Si no hay teléfono, no enviar (no es error)
        datos = RecordatoriosService.datos_aviso_turno(turno)
        if not datos:
            logger.info(f"Turno {turno.id}: Sin teléfono, no se envía confirmación")
            return RecordatoriosService._omitido("El paciente no tiene teléfono cargado")
        
        # Send confirmation
        use_whatsapp = metodo == "whatsapp"
        result = twilio_service.send_appointment_confirmation(
            **datos,
            use_whatsapp=use_whatsapp
        )
        
        return result
    
    @staticmethod
    def enviar_cancelacion_turno(
        db: Session,
        turno: Turno,
        motivo: Optional[str] = None,
        metodo: str = "whatsapp",
        doctor_name: Optional[str] = None,
    ) -> Dict:
        """
        Send cancellation notification to patient
        
        Args:
            db: Database session
            turno: Turno object
            motivo: Optional cancellation reason
            metodo: "whatsapp", "sms", or "auto"
            doctor_name: Optional doctor name override
        
        Returns:
            Dict with success status
        """
        # Si no hay teléfono, no enviar (no es error)
        datos = RecordatoriosService.datos_aviso_turno(turno)
        if not datos:
            logger.info(f"Turno {turno.id}: Sin teléfono, no se envía notificación de cancelación")
            return RecordatoriosService._omitido("El paciente no tiene teléfono cargado")
        
        if doctor_name:
            datos["doctor_name"] = doctor_name
        
        # Send cancellation notification
        use_whatsapp = metodo in ["whatsapp", "auto"]
        result = twilio_service.send_appointment_cancellation(
            **datos,
            motivo=motivo,
            use_whatsapp=use_whatsapp
        )
        
        if result.get("success"):
            logger.info(f"Notificación de cancelación enviada para turno {turno.id}")
        else:
            logger.warning(f"Error enviando notificación de cancelación para turno {turno.id}: {result.get('error')}")
        
        return result


recordatorios_service = RecordatoriosService()

