from __future__ import annotations

import secrets
import string
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Usuario
from app.core.security import get_password_hash
from app.services.user_service import UserService

VIGENCIA_CODIGO = timedelta(minutes=15)
ESPERA_ENTRE_CODIGOS = timedelta(seconds=60)
MAX_INTENTOS = 5


class PasswordResetService:
    """Servicio para gestión de reset de contraseñas"""
    
    @staticmethod
    def generate_reset_code() -> str:
        """Generar código de 6 dígitos para reset"""
        return ''.join(secrets.choice(string.digits) for _ in range(6))
    
    @staticmethod
    def _get_user_for_update(db: Session, email: str) -> Optional[Usuario]:
        """
        Buscar la cuenta y bloquear su fila hasta el commit, para que pedidos en paralelo
        no salteen el contador de intentos ni la espera entre códigos.
        """
        user = UserService.get_by_email(db, email)
        if not user:
            return None
        return (
            db.query(Usuario)
            .filter(Usuario.id == user.id)
            .populate_existing()
            .with_for_update()
            .first()
        )
    
    @staticmethod
    def _clear_reset_code(user: Usuario) -> None:
        user.reset_password_token = None
        user.reset_password_expires = None
        user.reset_password_attempts = 0
    
    @staticmethod
    def create_reset_token(db: Session, email: str) -> Optional[str]:
        """
        Crear token de reset para un usuario.
        Returns: código de reset, o None si el usuario no existe o si ya se le
        generó un código hace menos de un minuto.
        """
        user = PasswordResetService._get_user_for_update(db, email)
        
        if not user:
            return None
        
        ahora = datetime.utcnow()
        if user.reset_password_expires:
            emitido = user.reset_password_expires - VIGENCIA_CODIGO
            if ahora - emitido < ESPERA_ENTRE_CODIGOS:
                db.rollback()
                return None
        
        reset_code = PasswordResetService.generate_reset_code()
        
        user.reset_password_token = reset_code
        user.reset_password_expires = ahora + VIGENCIA_CODIGO
        user.reset_password_attempts = 0
        
        db.commit()
        
        return reset_code
    
    @staticmethod
    def _check_code(user: Usuario, code: str) -> bool:
        """Comparar el código contra el de la cuenta (con la fila bloqueada) y contar el intento fallido"""
        if not user.reset_password_token or not user.reset_password_expires:
            return False
        
        if user.reset_password_expires < datetime.utcnow():
            return False
        
        if secrets.compare_digest(user.reset_password_token.encode(), code.encode()):
            return True
        
        user.reset_password_attempts = (user.reset_password_attempts or 0) + 1
        if user.reset_password_attempts >= MAX_INTENTOS:
            # Se conserva el vencimiento: de ahí sale la espera para pedir otro código
            user.reset_password_token = None
        return False
    
    @staticmethod
    def verify_reset_code(db: Session, email: str, code: str) -> bool:
        """Verificar si un código de reset es válido. Un código incorrecto cuenta como intento."""
        user = PasswordResetService._get_user_for_update(db, email)
        valido = bool(user) and PasswordResetService._check_code(user, code)
        db.commit()
        return valido
    
    @staticmethod
    def reset_password_with_code(db: Session, email: str, code: str, new_password: str) -> bool:
        """
        Resetear contraseña usando código de verificación.
        Returns: True si exitoso, False si el código es inválido.
        """
        user = PasswordResetService._get_user_for_update(db, email)
        if not user or not PasswordResetService._check_code(user, code):
            db.commit()  # Guarda el intento fallido
            return False
        
        user.password_hash = get_password_hash(new_password)
        # El código llegó al correo de la cuenta: queda probado que es suyo
        user.email_verificado = True
        PasswordResetService._clear_reset_code(user)
        
        db.commit()
        
        return True
    
    @staticmethod
    def admin_reset_password(db: Session, user_id: int, new_password: str) -> bool:
        """
        Admin puede resetear la contraseña de cualquier usuario directamente.
        Returns: True si exitoso, False si el usuario no existe.
        """
        user = db.query(Usuario).filter(Usuario.id == user_id).first()
        
        if not user:
            return False
        
        user.password_hash = get_password_hash(new_password)
        PasswordResetService._clear_reset_code(user)
        
        db.commit()
        
        return True
