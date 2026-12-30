# 🚀 Guía de Despliegue DentiProject

Esta guía te ayudará a desplegar tu aplicación DentiProject en el servidor VPS de forma segura.

## 📋 Prerrequisitos

- Acceso al servidor VPS (datos proporcionados por Dattaweb)
- Git instalado en tu máquina local
- SSH instalado

## 🔐 Configuración Segura

### Paso 1: Configuración Inicial del Servidor

Este script configurará Docker, firewall, seguridad y acceso SSH con claves:

```bash
cd deploy
chmod +x setup_server.sh
./setup_server.sh
```

**Importante:** Durante la ejecución, se te pedirá la contraseña del servidor varias veces. Esto es normal y es la última vez que necesitarás la contraseña root directamente.

El script realizará:
1. ✅ Actualización del sistema
2. ✅ Instalación de Docker y Docker Compose
3. ✅ Configuración del firewall (UFW)
4. ✅ Instalación de fail2ban (protección contra ataques)
5. ✅ Creación de usuario para la aplicación
6. ✅ Configuración de acceso SSH con claves (sin contraseña)

### Paso 2: Desplegar la Aplicación

Una vez completada la configuración inicial:

```bash
chmod +x deploy_app.sh
./deploy_app.sh
```

Este script:
1. 📝 Configurará las variables de entorno (base de datos, JWT, etc.)
2. 📦 Copiará los archivos al servidor
3. 🌐 Configurará Nginx como reverse proxy
4. 🐳 Construirá y levantará los contenedores Docker
5. ✅ Verificará que todo esté funcionando

## 🔑 Acceso SSH Simplificado

Después de ejecutar `setup_server.sh`, podrás conectarte al servidor simplemente con:

```bash
ssh dentiproject
```

**Sin necesidad de recordar:**
- ❌ La contraseña
- ❌ El puerto personalizado (5661)
- ❌ La IP del servidor

## 🌐 Acceso a la Aplicación

Una vez desplegada, tu aplicación estará disponible en:

- **Frontend:** http://66.97.44.23
- **API Backend:** http://66.97.44.23/api
- **Documentación API:** http://66.97.44.23/docs

## 🗄️ Base de Datos

La aplicación usa **PostgreSQL 16** por su:
- ✅ Mayor robustez para datos médicos
- ✅ Mejor manejo de transacciones
- ✅ Soporte para tipos de datos avanzados (JSON, Arrays, ENUM)
- ✅ Mejor integridad referencial

## 📊 Comandos Útiles

### Ver logs en tiempo real
```bash
ssh dentiproject
cd /opt/dentiproject
sudo -u dentiapp docker compose logs -f
```

### Ver estado de contenedores
```bash
ssh dentiproject 'cd /opt/dentiproject && sudo -u dentiapp docker compose ps'
```

### Reiniciar la aplicación
```bash
ssh dentiproject 'cd /opt/dentiproject && sudo -u dentiapp docker compose restart'
```

### Actualizar la aplicación
```bash
# En tu máquina local
cd deploy
./deploy_app.sh
```

### Detener la aplicación
```bash
ssh dentiproject 'cd /opt/dentiproject && sudo -u dentiapp docker compose down'
```

### Iniciar la aplicación
```bash
ssh dentiproject 'cd /opt/dentiproject && sudo -u dentiapp docker compose up -d'
```

## 🔒 Configuración SSL/HTTPS (Opcional pero Recomendado)

Para habilitar HTTPS con certificado gratuito de Let's Encrypt:

```bash
ssh dentiproject

# Reemplaza tu-dominio.com con tu dominio real
certbot --nginx -d tu-dominio.com -d www.tu-dominio.com

# Seguir las instrucciones en pantalla
```

Certbot configurará automáticamente:
- ✅ Certificado SSL
- ✅ Renovación automática
- ✅ Redirección HTTP → HTTPS

## 🛡️ Seguridad

El servidor está configurado con:

- ✅ **UFW Firewall** - Solo puertos 80, 443 y 5661 (SSH) abiertos
- ✅ **Fail2ban** - Protección contra ataques de fuerza bruta
- ✅ **SSH con claves** - Sin contraseñas
- ✅ **Docker** - Aplicación aislada en contenedores
- ✅ **Usuario separado** - La app no corre como root

### Puertos internos

El backend (8000), el frontend (3000) y PostgreSQL (5432) solo se pueden abrir desde el propio servidor; desde afuera se entra por Nginx (80/443). Para conectar un cliente de base de datos desde tu máquina hace falta un túnel SSH:

```bash
ssh -p PUERTO -L 5433:127.0.0.1:5432 usuario@IP_DEL_SERVIDOR
# y conectar el cliente a localhost, puerto 5433
```

## 🔁 Rotación de secretos

La contraseña root del VPS, la clave JWT y la contraseña de PostgreSQL estuvieron escritas en archivos de este repositorio, que es público. **Siguen en el historial de git aunque ya no estén en los archivos, así que hay que considerarlas comprometidas y cambiarlas.** Lo mismo vale para todo lo que haya estado en el `.env` de la raíz o en `backend/env.docker` cuando se versionaban: token de Twilio y secreto de Google OAuth (se regeneran en la consola de cada servicio).

Dónde va cada valor (ninguno de estos archivos se sube a git):

| Valor | Archivo |
|---|---|
| Acceso SSH al VPS | `deploy/deploy.env` en tu máquina (copiar `deploy.env.example`) |
| `POSTGRES_PASSWORD`, `JWT_SECRET_KEY`, Twilio, SMTP | `.env` junto a `docker-compose.yml` en el servidor (`/root/dentiproject/.env`; ver `.env.example`) |
| Google OAuth | `backend/env.docker` en tu máquina (se copia dentro de la imagen) |

En `backend/env.docker` ya no hacen falta `DATABASE_URL`, `SYNC_DATABASE_URL` ni `JWT_SECRET_KEY`: los define compose.

### 1. Acceso SSH (primero, es lo más urgente)

```bash
# En tu máquina: crear una clave e instalarla en el servidor
ssh-keygen -t ed25519 -f ~/.ssh/manny_vps
ssh-copy-id -i ~/.ssh/manny_vps.pub -p PUERTO root@IP_DEL_SERVIDOR
ssh-add ~/.ssh/manny_vps
ssh -p PUERTO root@IP_DEL_SERVIDOR     # tiene que entrar sin pedir la contraseña del servidor

# En el servidor: cambiar la contraseña de root
passwd
```

Con la clave funcionando, dejar `VPS_PASSWORD` vacía en `deploy/deploy.env`. Conviene además desactivar el ingreso con contraseña (`PasswordAuthentication no` en `/etc/ssh/sshd_config` y `systemctl reload ssh`), sin cerrar la sesión abierta hasta comprobar que se puede entrar desde otra.

### 2. Clave JWT

```bash
openssl rand -hex 32
```

Poner el resultado en `JWT_SECRET_KEY` del `.env` del servidor y ejecutar `docker compose up -d backend`. **Desconecta a todos los usuarios**: tienen que volver a iniciar sesión.

### 3. Contraseña de PostgreSQL

Cambiar `POSTGRES_PASSWORD` **no** cambia la contraseña de una base que ya existe: la variable solo se usa al crear el volumen por primera vez. Hay que cambiarla también dentro de Postgres, y hacer los dos pasos seguidos porque entre uno y otro el backend no puede abrir conexiones nuevas:

```bash
cd /root/dentiproject
docker compose exec -T db pg_dump -U denti_user consultorio_db | gzip > /root/backup_antes_de_rotar.sql.gz
openssl rand -hex 32     # solo letras y números: la contraseña va dentro de una URL

# a) Dentro de Postgres (pide la contraseña nueva sin mostrarla)
docker compose exec db psql -U denti_user -d consultorio_db -c '\password denti_user'
# b) Poner la misma contraseña en POSTGRES_PASSWORD del .env y recrear los contenedores
docker compose up -d db backend
docker compose ps
```

### 4. Usuario admin de la app

`recreate_admin.sh` también tenía una contraseña escrita. Si el usuario `admin` la sigue usando, ejecutar `./recreate_admin.sh`, que ahora la pide por teclado.

## 🐛 Solución de Problemas

### Los contenedores no inician

```bash
ssh dentiproject
cd /opt/dentiproject
sudo -u dentiapp docker compose logs
```

### Error de conexión a la base de datos

Verificar que el archivo `.env` esté correctamente configurado:

```bash
ssh dentiproject
cat /opt/dentiproject/.env
```

### Reiniciar todos los servicios

```bash
ssh dentiproject
cd /opt/dentiproject
sudo -u dentiapp docker compose down
sudo -u dentiapp docker compose up -d --build
```

### Ver uso de recursos

```bash
ssh dentiproject
htop
# o
docker stats
```

## 📁 Estructura en el Servidor

```
/opt/dentiproject/
├── backend/
├── frontend/
├── docker-compose.yml
├── Dockerfile.backend
├── nginx.conf
└── .env
```

## 🔄 Flujo de Actualización

1. Hacer cambios en tu código local
2. Commit y push a tu repositorio
3. Ejecutar `./deploy_app.sh` desde el directorio `deploy/`
4. El script automáticamente:
   - Copia los archivos nuevos
   - Reconstruye los contenedores
   - Reinicia la aplicación

## 📞 Información del Servidor

- **Host:** vps-5365949-x.dattaweb.com
- **IP:** 66.97.44.23
- **Puerto SSH:** 5661
- **Alias SSH:** dentiproject

## ⚠️ Notas Importantes

1. **Backup:** Configura backups automáticos de la base de datos
2. **Monitoring:** Considera instalar herramientas de monitoreo
3. **Logs:** Los logs de Docker se rotan automáticamente
4. **Updates:** Actualiza el sistema regularmente con `apt update && apt upgrade`

## 📚 Recursos Adicionales

- [Documentación Docker](https://docs.docker.com/)
- [Documentación Nginx](https://nginx.org/en/docs/)
- [Documentación UFW](https://help.ubuntu.com/community/UFW)
- [Certbot](https://certbot.eff.org/)

