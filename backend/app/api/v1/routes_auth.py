from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response, status, Request
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from app.core.security import create_access_token, login_limiter, verify_password
from app.db.session import get_db
from app.deps.auth import get_current_user
from app.models import Usuario
from app.schemas.auth import (
    Token,
    LoginResponse,
    UserRegister,
    UserResponse,
    UserUpdate,
    GoogleAuthRequest,
    OnboardingComplete,
    ChangePassword,
    ForgotPasswordRequest,
    ResetPasswordRequest,
)
from app.services.user_service import GoogleEmailSinVerificar, UserService
from app.services.google_auth import GoogleAuthService
from app.services.auditoria import AuditoriaService
from app.services.password_reset import PasswordResetService
from app.services import correos
from app.utils.descargas import cabecera_descarga
from loguru import logger

router = APIRouter(prefix="/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    """
    IP del cliente detrás de nginx. X-Real-IP la pone nginx; en X-Forwarded-For solo es
    confiable el último valor, porque los anteriores los puede inventar el cliente.
    """
    real_ip = request.headers.get("X-Real-IP", "").strip()
    if real_ip:
        return real_ip
    forwarded = request.headers.get("X-Forwarded-For", "").split(",")[-1].strip()
    if forwarded:
        return forwarded
    return request.client.host if request.client else "unknown"


def _login_key(request: Request, identifier: str) -> str:
    return f"{_client_ip(request)}|{identifier.strip().lower()[:150]}"


# ============================================================================
# LOCAL AUTH (Username/Password)
# ============================================================================

@router.post("/login", response_model=LoginResponse)
def login(
    request: Request,
    db: Session = Depends(get_db),
    form_data: OAuth2PasswordRequestForm = Depends(),
):
    """Login con username/email y password"""
    login_key = _login_key(request, form_data.username)
    if not login_limiter.registrar_intento(login_key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos fallidos. Esperá 15 minutos y probá de nuevo.",
        )
    
    # Allow login with either username or email
    user = UserService.get_by_login(db, form_data.username)
    
    if not user or not user.password_hash:
        # Log failed login
        AuditoriaService.log_action(
            db=db,
            usuario_id=None,
            accion="login",
            entidad_tipo="usuario",
            descripcion=f"Login fallido: usuario '{form_data.username}' no encontrado",
            ip_address=request.client.host if request.client else None,
            exitoso=False,
            error_mensaje="Usuario no encontrado"
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="El email o la contraseña no son correctos.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not verify_password(form_data.password, user.password_hash):
        # Log failed login
        AuditoriaService.log_action(
            db=db,
            usuario_id=user.id,
            accion="login",
            entidad_tipo="usuario",
            descripcion=f"Login fallido: contraseña incorrecta para '{form_data.username}'",
            ip_address=request.client.host if request.client else None,
            exitoso=False,
            error_mensaje="Contraseña incorrecta"
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="El email o la contraseña no son correctos.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    login_limiter.limpiar(login_key)

    # Actualizar último acceso
    UserService.update_ultimo_acceso(db, user.id)
    
    # Log successful login
    AuditoriaService.log_action(
        db=db,
        usuario_id=user.id,
        accion="login",
        entidad_tipo="usuario",
        descripcion=f"Login exitoso: {form_data.username}",
        ip_address=request.client.host if request.client else None,
        exitoso=True
    )

    access_token = create_access_token(subject=user.username)
    
    return LoginResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserService.to_response(user),
        requires_onboarding=not user.onboarding_completado
    )


@router.post("/register", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def register(
    request: Request,
    user_data: UserRegister,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Registrar nuevo usuario"""
    # Verificar que no exista el username
    if user_data.username and UserService.get_by_username(db, user_data.username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ese nombre de usuario ya está en uso."
        )
    
    # Verificar que no exista el email
    if UserService.get_by_email(db, user_data.email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ya hay una cuenta con ese email. Probá iniciar sesión."
        )
    
    try:
        # Crear usuario
        user = UserService.create_user(db, user_data)
        
        # Log registro
        AuditoriaService.log_action(
            db=db,
            usuario_id=user.id,
            accion="registro",
            entidad_tipo="usuario",
            descripcion=f"Nuevo registro: {user.username}",
            ip_address=request.client.host if request.client else None,
            metadata={"email": user.email, "especialidad": user.especialidad},
            exitoso=True
        )

        # Correo de bienvenida (en segundo plano: no demora ni rompe el registro)
        background_tasks.add_task(
            correos.enviar_bienvenida,
            nombre=user.nombre,
            email=user.email,
            username=user.username,
            fecha_fin_prueba=user.fecha_vencimiento,
        )
        
        # Crear token
        access_token = create_access_token(subject=user.username)
        
        return LoginResponse(
            access_token=access_token,
            token_type="bearer",
            user=UserService.to_response(user),
            requires_onboarding=True  # Siempre true para nuevos usuarios
        )
        
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pudimos crear la cuenta: ya hay una con ese email."
        )


# ============================================================================
# GOOGLE OAUTH
# ============================================================================

@router.get("/google")
def google_login():
    """Iniciar flujo de Google OAuth"""
    authorization_url = GoogleAuthService.get_authorization_url()
    return {"authorization_url": authorization_url}


@router.post("/google/token", response_model=LoginResponse)
def google_auth(
    request: Request,
    auth_request: GoogleAuthRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Autenticación con Google (token exchange)"""
    # Verificar token de Google (prioritize credential field)
    token = auth_request.credential or auth_request.token
    if not token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No recibimos los datos de Google. Probá de nuevo."
        )
    
    google_info = GoogleAuthService.verify_token(token)
    
    if not google_info:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No pudimos validar tu cuenta de Google. Probá de nuevo."
        )
    
    # Crear o actualizar usuario
    try:
        user, is_new = UserService.create_or_update_from_google(db, google_info)
    except GoogleEmailSinVerificar:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ya hay una cuenta con ese email y Google no confirmó que sea tuyo. Ingresá con tu contraseña."
        )
    
    # Log acción
    accion = "registro" if is_new else "login"
    AuditoriaService.log_action(
        db=db,
        usuario_id=user.id,
        accion=accion,
        entidad_tipo="usuario",
        descripcion=f"Google OAuth: {user.email}",
        ip_address=request.client.host if request.client else None,
        metadata={"provider": "google", "is_new_user": is_new},
        exitoso=True
    )

    if is_new:
        background_tasks.add_task(
            correos.enviar_bienvenida,
            nombre=user.nombre,
            email=user.email,
            username=user.username,
            fecha_fin_prueba=user.fecha_vencimiento,
            con_google=True,
        )
    
    # Crear token
    access_token = create_access_token(subject=user.username)
    
    return LoginResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserService.to_response(user),
        requires_onboarding=not user.onboarding_completado
    )


# ============================================================================
# USER PROFILE
# ============================================================================

@router.get("/me", response_model=UserResponse)
def get_current_user_info(
    current_user: Usuario = Depends(get_current_user),
):
    """Obtener información del usuario actual"""
    return UserService.to_response(current_user)


@router.patch("/me", response_model=UserResponse)
def update_profile(
    user_data: UserUpdate,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Actualizar perfil del usuario"""
    user = UserService.update_user(db, current_user.id, user_data)
    
    # Log actualización
    AuditoriaService.log_action(
        db=db,
        usuario_id=current_user.id,
        accion="actualizar",
        entidad_tipo="usuario",
        entidad_id=current_user.id,
        descripcion="Actualización de perfil",
        exitoso=True
    )
    
    return UserService.to_response(user)


@router.post("/me/change-password")
def change_password(
    password_data: ChangePassword,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Cambiar contraseña del usuario"""
    if not current_user.password_hash:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tu cuenta entra con Google y todavía no tiene contraseña. Para crear una, usá \"¿La olvidaste?\" en la pantalla de ingreso."
        )
    
    success = UserService.change_password(
        db,
        current_user.id,
        password_data.current_password,
        password_data.new_password
    )
    
    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La contraseña actual no es correcta."
        )
    
    # Log cambio de contraseña
    AuditoriaService.log_action(
        db=db,
        usuario_id=current_user.id,
        accion="cambio_password",
        entidad_tipo="usuario",
        entidad_id=current_user.id,
        descripcion="Cambio de contraseña exitoso",
        exitoso=True
    )
    
    return {"message": "Password changed successfully"}


# ============================================================================
# PASSWORD RESET
# ============================================================================

@router.post("/forgot-password")
def forgot_password(
    request_data: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Solicitar reset de contraseña. Genera un código de 6 dígitos.
    Por seguridad, siempre retorna éxito aunque el email no exista.
    """
    reset_code = PasswordResetService.create_reset_token(db, request_data.email)
    
    if reset_code:
        user = UserService.get_by_email(db, request_data.email)
        background_tasks.add_task(
            correos.enviar_codigo_reset,
            nombre=user.nombre if user else "",
            email=user.email if user else request_data.email,
            codigo=reset_code,
        )
        logger.info("Password reset code generated")
    
    return {
        "message": "Si el email existe, recibirás un código de verificación"
    }


@router.post("/reset-password")
def reset_password(
    request: Request,
    reset_data: ResetPasswordRequest,
    db: Session = Depends(get_db),
):
    """Resetear contraseña usando código de verificación"""
    success = PasswordResetService.reset_password_with_code(
        db,
        reset_data.email,
        reset_data.reset_code,
        reset_data.new_password
    )
    
    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Código inválido o expirado"
        )
    
    # Log reset de contraseña
    user = UserService.get_by_email(db, reset_data.email)
    
    if user:
        # Si se había bloqueado por intentos fallidos, ya puede entrar con la contraseña nueva
        for identifier in (user.email, user.username):
            login_limiter.limpiar(_login_key(request, identifier))
        
        AuditoriaService.log_action(
            db=db,
            usuario_id=user.id,
            accion="cambio_password",
            entidad_tipo="usuario",
            entidad_id=user.id,
            descripcion="Reset de contraseña con código",
            exitoso=True
        )
    
    return {"message": "Contraseña restablecida exitosamente"}


# ============================================================================
# ONBOARDING
# ============================================================================

@router.post("/onboarding/complete", response_model=UserResponse)
def complete_onboarding(
    onboarding_data: OnboardingComplete,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Completar proceso de onboarding"""
    user = UserService.complete_onboarding(
        db,
        current_user.id,
        onboarding_data.especialidad,
        onboarding_data.telefono
    )
    
    # Log onboarding completado
    AuditoriaService.log_action(
        db=db,
        usuario_id=current_user.id,
        accion="configurar",
        entidad_tipo="usuario",
        entidad_id=current_user.id,
        descripcion="Onboarding completado",
        metadata=onboarding_data.configuracion_inicial,
        exitoso=True
    )
    
    return UserService.to_response(user)
@router.get("/me/plan-status")
def get_my_plan_status(
    current_user: Usuario = Depends(get_current_user)
):
    """
    Obtener el estado del plan del usuario actual
    """
    from app.services.plan_service import PlanService
    return PlanService.get_plan_status(current_user)


@router.get("/me/recibos")
def get_my_recibos(
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Comprobantes de pago de la suscripción del usuario actual"""
    from app.services.recibos import RecibosService

    return [
        {
            "id": recibo.id,
            "numero": recibo.numero,
            "fecha": recibo.fecha.isoformat(),
            "concepto": recibo.concepto,
            "periodo_desde": recibo.periodo_desde.isoformat(),
            "periodo_hasta": recibo.periodo_hasta.isoformat(),
            "monto": float(recibo.monto),
            "moneda": recibo.moneda,
            "medio_pago": recibo.medio_pago,
        }
        for recibo in RecibosService.listar(db, current_user.id)
    ]


@router.get("/me/recibos/{recibo_id}/pdf")
def download_my_recibo(
    recibo_id: int,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Descargar un comprobante de pago en PDF"""
    from app.services.recibos import RecibosService

    recibo = RecibosService.obtener(db, recibo_id, current_user.id)
    if not recibo:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comprobante no encontrado")

    return Response(
        content=RecibosService.pdf(recibo, current_user),
        media_type="application/pdf",
        headers=cabecera_descarga(f"Comprobante-Manny-{recibo.numero}.pdf"),
    )



