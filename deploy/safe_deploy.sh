#!/bin/bash

# ============================================================
#  SAFE DEPLOY - Blue-green deployment with auto-rollback
#
#  Builds new images while old ones serve traffic, health-checks
#  before swapping, and rolls back automatically on failure.
#
#  Usage:
#    ./safe_deploy.sh              # full deploy (build + swap)
#    ./safe_deploy.sh --skip-build # swap only (config changes)
# ============================================================

# Datos del VPS: salen de deploy/deploy.env (ignorado por git) o, si no existe, del entorno.
DEPLOY_ENV="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy.env"
if [ -f "$DEPLOY_ENV" ]; then . "$DEPLOY_ENV"; fi
for var in VPS_USER VPS_IP VPS_PORT; do
    if [ -z "${!var}" ]; then
        echo "Falta $var. Creá deploy/deploy.env copiando deploy/deploy.env.example y completalo." >&2
        exit 1
    fi
done

# Sin VPS_PASSWORD se usan claves SSH (recomendado). Con contraseña, sshpass -e la lee del
# entorno para que no quede a la vista en la lista de procesos.
con_acceso() {
    if [ -n "$VPS_PASSWORD" ]; then
        SSHPASS="$VPS_PASSWORD" sshpass -e "$@"
    else
        "$@"
    fi
}
PROJECT_DIR="/root/dentiproject"
HEALTH_TIMEOUT=60
# Keepalives avoid NAT/firewall drops during long docker builds
SSH_COMMON="-o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o TCPKeepAlive=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=20"
SSH_OPTS="-p $VPS_PORT $SSH_COMMON"
# scp usa -P para el puerto (con -p lo tomaba como un archivo más y no copiaba nada)
SCP_OPTS="-P $VPS_PORT $SSH_COMMON"

SKIP_BUILD=false
if [[ "$1" == "--skip-build" ]]; then
    SKIP_BUILD=true
fi

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

step() { echo -e "\n${CYAN}[$1/6]${NC} ${YELLOW}$2${NC}"; }
ok()   { echo -e "  ${GREEN}OK${NC} $1"; }
fail() { echo -e "  ${RED}FAIL${NC} $1"; }
info() { echo -e "  $1"; }

remote() {
    con_acceso ssh $SSH_OPTS ${VPS_USER}@${VPS_IP} "$@"
}

remote_rsync() {
    con_acceso rsync -az --delete \
        -e "ssh $SSH_OPTS" "$@"
}

DEPLOY_START=$(date +%s)

echo -e "${YELLOW}================================================================${NC}"
echo -e "${YELLOW}  SAFE DEPLOY - Blue-green with auto-rollback${NC}"
echo -e "${YELLOW}================================================================${NC}"
echo ""
echo "  Target:     ${VPS_USER}@${VPS_IP}:${VPS_PORT}"
echo "  Project:    ${PROJECT_DIR}"
echo "  Skip build: ${SKIP_BUILD}"
echo "  Started:    $(date '+%Y-%m-%d %H:%M:%S')"

# ------------------------------------------------------------------
# Phase 0: el .env del servidor tiene que estar listo ANTES de copiar nada.
# docker-compose.yml exige estas variables; si faltan y recién se detecta después de copiar,
# el servidor queda con el código nuevo en disco y los contenedores viejos corriendo.
# Solo mira que existan y no estén vacías: no muestra ni copia sus valores.
# ------------------------------------------------------------------
FALTANTES=$(remote "cd ${PROJECT_DIR} || exit 9; for v in POSTGRES_PASSWORD JWT_SECRET_KEY; do grep -Eq \"^\$v=.+\" .env 2>/dev/null || printf '%s ' \$v; done")
if [ $? -ne 0 ]; then fail "No pude entrar al servidor o no existe ${PROJECT_DIR}. No se copió nada."; exit 1; fi
if [ -n "$FALTANTES" ]; then
    fail "En ${PROJECT_DIR}/.env del servidor faltan: ${FALTANTES}"
    fail "Deploy cancelado. No se copió nada y los servicios en marcha no se tocaron (ver .env.example)."
    exit 1
fi

# ------------------------------------------------------------------
# Phase 1: Upload code to server
# ------------------------------------------------------------------
step 1 "Uploading code to server"

info "Syncing backend..."
remote_rsync \
    --exclude='__pycache__' --exclude='*.pyc' --exclude='.venv' --exclude='uploads' \
    "$(pwd)/backend/" "${VPS_USER}@${VPS_IP}:${PROJECT_DIR}/backend/"
if [ $? -ne 0 ]; then fail "Backend sync failed"; exit 1; fi
ok "Backend synced"

info "Syncing frontend..."
remote_rsync \
    --exclude='node_modules' --exclude='dist' --exclude='.vite' \
    "$(pwd)/frontend/" "${VPS_USER}@${VPS_IP}:${PROJECT_DIR}/frontend/"
if [ $? -ne 0 ]; then fail "Frontend sync failed"; exit 1; fi
ok "Frontend synced"

info "Syncing config files (not override)..."
# Copia de lo que había en el servidor, por si tenía cambios hechos a mano
remote "cd ${PROJECT_DIR} && mkdir -p config_anterior && for f in docker-compose.yml Dockerfile.backend nginx.conf; do if [ -f \$f ]; then cp -p \$f config_anterior/\$f.\$(date +%Y%m%d%H%M%S) || exit 1; fi; done"
if [ $? -ne 0 ]; then fail "Config backup failed"; exit 1; fi
for f in docker-compose.yml Dockerfile.backend nginx.conf; do
    if [ -f "$(pwd)/$f" ]; then
        con_acceso scp $SCP_OPTS "$(pwd)/$f" "${VPS_USER}@${VPS_IP}:${PROJECT_DIR}/$f"
        if [ $? -ne 0 ]; then fail "Config sync failed: $f"; exit 1; fi
    fi
done
ok "Config files synced"

# ------------------------------------------------------------------
# Phases 2-6 run on the server in a single SSH session
# ------------------------------------------------------------------
step 2 "Running deployment on server"

con_acceso ssh $SSH_OPTS ${VPS_USER}@${VPS_IP} "export SKIP_BUILD=${SKIP_BUILD}; bash -s" << 'REMOTESCRIPT'

PROJECT_DIR="/root/dentiproject"
HEALTH_TIMEOUT=60

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

step() { echo -e "\n${CYAN}[$1/6]${NC} ${YELLOW}$2${NC}"; }
ok()   { echo -e "  ${GREEN}OK${NC} $1"; }
fail() { echo -e "  ${RED}FAIL${NC} $1"; }
info() { echo -e "  $1"; }

cd "$PROJECT_DIR" || { fail "Cannot cd to $PROJECT_DIR"; exit 1; }

# Validar la configuración antes de tocar nada. El </dev/null evita que docker consuma
# este mismo script, que llega por la entrada estándar.
if ! docker compose config -q < /dev/null; then
    fail "Configuración de compose inválida: revisá las variables de $PROJECT_DIR/.env (ver .env.example)"
    fail "Deploy cancelado. Los servicios en marcha no se tocaron."
    exit 1
fi
if [ -n "$(docker compose ps -q --status running nginx 2>/dev/null < /dev/null)" ]; then
    if ! docker compose exec -T nginx nginx -t < /dev/null; then
        fail "nginx.conf inválido. Deploy cancelado. Los servicios en marcha no se tocaron."
        exit 1
    fi
fi

# -------------------------------------------------------
# Phase 2: Backup - tag current images as :rollback
# -------------------------------------------------------
step 2 "Backing up current images"

BACKEND_IMG=$(docker compose images backend -q 2>/dev/null | head -1)
FRONTEND_IMG=$(docker compose images frontend -q 2>/dev/null | head -1)

HAVE_ROLLBACK=false
if [ -n "$BACKEND_IMG" ]; then
    docker tag "$BACKEND_IMG" dentiproject-backend:rollback 2>/dev/null
    ok "Backend image tagged as :rollback ($BACKEND_IMG)"
    HAVE_ROLLBACK=true
else
    info "No existing backend image found (first deploy?)"
fi

if [ -n "$FRONTEND_IMG" ]; then
    docker tag "$FRONTEND_IMG" dentiproject-frontend:rollback 2>/dev/null
    ok "Frontend image tagged as :rollback ($FRONTEND_IMG)"
    HAVE_ROLLBACK=true
else
    info "No existing frontend image found (first deploy?)"
fi

# -------------------------------------------------------
# Phase 3: Build new images (old ones still serving)
# -------------------------------------------------------
step 3 "Building new images"

if [ "$SKIP_BUILD" = "true" ]; then
    info "Skipping build (--skip-build flag)"
else
    info "Building backend and frontend (this may take a few minutes)..."
    info "Old containers are still serving traffic."
    info "Build log streams live so the SSH session stays alive."

    if ! docker compose build backend frontend; then
        fail "Build failed! No changes were made to running services."
        echo ""
        fail "Aborting deploy. Production is untouched."
        exit 1
    fi
    ok "Images built successfully"
fi

# -------------------------------------------------------
# Phase 4: Swap - stop old, start new
# -------------------------------------------------------
step 4 "Swapping to new containers"

info "Recreating backend and frontend containers..."
docker compose up -d --no-deps --force-recreate backend frontend 2>&1
SWAP_EXIT=$?

if [ $SWAP_EXIT -ne 0 ]; then
    fail "Failed to start new containers"
    if [ "$HAVE_ROLLBACK" = "true" ]; then
        info "Attempting rollback..."
        docker tag dentiproject-backend:rollback dentiproject-backend:latest 2>/dev/null
        docker tag dentiproject-frontend:rollback dentiproject-frontend:latest 2>/dev/null
        docker compose up -d --no-deps --force-recreate backend frontend 2>&1
        fail "Rolled back to previous version"
    fi
    exit 1
fi
ok "New containers started"

info "Restarting nginx..."
docker compose restart nginx 2>&1
ok "Nginx restarted"

# -------------------------------------------------------
# Phase 5: Health checks
# -------------------------------------------------------
step 5 "Running health checks"

HEALTHY=false
ELAPSED=0
INTERVAL=5

while [ $ELAPSED -lt $HEALTH_TIMEOUT ]; do
    BACKEND_STATUS=$(docker compose ps backend --format '{{.Status}}' 2>/dev/null)

    if echo "$BACKEND_STATUS" | grep -q "(healthy)"; then
        ok "Backend is healthy (${ELAPSED}s)"
        HEALTHY=true
        break
    fi

    if echo "$BACKEND_STATUS" | grep -qi "restarting"; then
        fail "Backend is crash-looping"
        break
    fi

    info "Waiting for backend health... (${ELAPSED}s / ${HEALTH_TIMEOUT}s)"
    sleep $INTERVAL
    ELAPSED=$((ELAPSED + INTERVAL))
done

if [ "$HEALTHY" = "false" ]; then
    fail "Backend did not become healthy within ${HEALTH_TIMEOUT}s"
    echo ""
    info "Last 20 lines of backend logs:"
    docker compose logs backend --tail 20 2>&1
fi

# HTTP verification
HTTP_OK=false
if [ "$HEALTHY" = "true" ]; then
    info "Verifying HTTP endpoints..."

    BACKEND_HTTP=$(curl -sf -o /dev/null -w '%{http_code}' http://localhost:8000/v1/health 2>/dev/null)
    if [ "$BACKEND_HTTP" = "200" ]; then
        ok "Backend HTTP health: 200"
    else
        fail "Backend HTTP returned: $BACKEND_HTTP"
        HEALTHY=false
    fi

    FRONTEND_HTTP=$(curl -sf -o /dev/null -w '%{http_code}' http://localhost:3000 2>/dev/null)
    if [ "$FRONTEND_HTTP" = "200" ]; then
        ok "Frontend HTTP: 200"
    else
        fail "Frontend HTTP returned: $FRONTEND_HTTP"
        HEALTHY=false
    fi

    NGINX_HTTP=$(curl -sk -o /dev/null -w '%{http_code}' https://localhost/v1/health 2>/dev/null)
    if [ "$NGINX_HTTP" = "200" ]; then
        ok "Nginx proxy (HTTPS): 200"
        HTTP_OK=true
    else
        NGINX_REDIRECT=$(curl -s -o /dev/null -w '%{http_code}' http://localhost/ 2>/dev/null)
        if [ "$NGINX_REDIRECT" = "301" ]; then
            ok "Nginx proxy: HTTP->HTTPS redirect working (301)"
            HTTP_OK=true
        else
            fail "Nginx returned: HTTP=$NGINX_REDIRECT, HTTPS=$NGINX_HTTP"
            HEALTHY=false
        fi
    fi
fi

# -------------------------------------------------------
# Phase 6: Cleanup or Rollback
# -------------------------------------------------------
if [ "$HEALTHY" = "true" ]; then
    step 6 "Deploy successful - cleaning up"

    docker rmi dentiproject-backend:rollback 2>/dev/null
    docker rmi dentiproject-frontend:rollback 2>/dev/null
    ok "Rollback images removed"

    docker image prune -f > /dev/null 2>&1
    ok "Dangling images cleaned"

    echo ""
    echo -e "${GREEN}================================================================${NC}"
    echo -e "${GREEN}  DEPLOY SUCCESSFUL${NC}"
    echo -e "${GREEN}================================================================${NC}"
    docker compose ps
    exit 0
else
    step 6 "Deploy FAILED - rolling back"

    if [ "$HAVE_ROLLBACK" = "true" ]; then
        info "Restoring previous images..."
        docker tag dentiproject-backend:rollback dentiproject-backend:latest 2>/dev/null
        docker tag dentiproject-frontend:rollback dentiproject-frontend:latest 2>/dev/null

        info "Restarting with old images..."
        docker compose up -d --no-deps --force-recreate backend frontend 2>&1
        docker compose restart nginx 2>&1

        info "Waiting for rollback health check..."
        sleep 15

        ROLLBACK_STATUS=$(docker compose ps backend --format '{{.Status}}' 2>/dev/null)
        if echo "$ROLLBACK_STATUS" | grep -q "(healthy)"; then
            ok "Rollback successful - previous version restored"
        else
            fail "Rollback also unhealthy! Manual intervention needed."
            docker compose logs backend --tail 30 2>&1
        fi

        docker rmi dentiproject-backend:rollback 2>/dev/null
        docker rmi dentiproject-frontend:rollback 2>/dev/null
    else
        fail "No rollback images available. Manual intervention needed."
    fi

    echo ""
    echo -e "${RED}================================================================${NC}"
    echo -e "${RED}  DEPLOY FAILED - ROLLED BACK TO PREVIOUS VERSION${NC}"
    echo -e "${RED}================================================================${NC}"
    docker compose ps
    exit 1
fi

REMOTESCRIPT

REMOTE_STATUS=$?

DEPLOY_END=$(date +%s)
DEPLOY_DURATION=$((DEPLOY_END - DEPLOY_START))

echo ""
echo -e "  Total time: ${DEPLOY_DURATION}s"

exit $REMOTE_STATUS
