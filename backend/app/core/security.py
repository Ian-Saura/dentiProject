import threading
import time
from collections import deque
from datetime import datetime, timedelta
from typing import Any, Deque, Dict, Union

import bcrypt
import jwt

from app.core.config import get_settings

settings = get_settings()

# bcrypt solo usa los primeros 72 bytes; las versiones nuevas dan error si hay más.
BCRYPT_MAX_BYTES = 72


def create_access_token(
    subject: Union[str, Any], expires_delta: timedelta = None
) -> str:
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(
            minutes=settings.access_token_expire_minutes
        )
    to_encode = {"exp": expire, "sub": str(subject)}
    encoded_jwt = jwt.encode(to_encode, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return encoded_jwt


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain password against a bcrypt hash"""
    return bcrypt.checkpw(
        # Las versiones viejas de bcrypt cortaban solas en 72 bytes: se mantiene para esas claves
        plain_password.encode('utf-8')[:BCRYPT_MAX_BYTES],
        hashed_password.encode('utf-8')
    )


def get_password_hash(password: str) -> str:
    """Generate a bcrypt hash for a password"""
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password.encode('utf-8'), salt).decode('utf-8')


class LimitadorIntentos:
    """
    Límite de intentos fallidos por clave en una ventana de tiempo.

    Vive en memoria: alcanza porque la app corre en un solo proceso de uvicorn. Con varios
    procesos cada uno contaría por separado y habría que llevarlo a la base o a Redis.
    """

    def __init__(self, max_intentos: int, ventana_segundos: int, max_claves: int = 10000):
        self.max_intentos = max_intentos
        self.ventana_segundos = ventana_segundos
        self.max_claves = max_claves
        self._intentos: Dict[str, Deque[float]] = {}
        self._lock = threading.Lock()

    def registrar_intento(self, clave: str) -> bool:
        """
        Anota un intento y devuelve False si ya se llegó al límite.

        Se anota antes de verificar la contraseña (y se borra con `limpiar` si era correcta)
        para que muchos pedidos en paralelo no pasen todos antes de que se cuente el primero.
        """
        ahora = time.monotonic()
        with self._lock:
            if clave not in self._intentos and len(self._intentos) >= self.max_claves:
                self._descartar_vencidos(ahora)
            intentos = self._intentos.setdefault(clave, deque())
            while intentos and ahora - intentos[0] >= self.ventana_segundos:
                intentos.popleft()
            if len(intentos) >= self.max_intentos:
                return False
            intentos.append(ahora)
            return True

    def limpiar(self, clave: str) -> None:
        with self._lock:
            self._intentos.pop(clave, None)

    def reiniciar(self) -> None:
        with self._lock:
            self._intentos.clear()

    def _descartar_vencidos(self, ahora: float) -> None:
        for clave in [
            c for c, intentos in self._intentos.items()
            if not intentos or ahora - intentos[-1] >= self.ventana_segundos
        ]:
            del self._intentos[clave]


# 10 inicios de sesión fallidos en 15 minutos por IP y usuario
login_limiter = LimitadorIntentos(max_intentos=10, ventana_segundos=15 * 60)
