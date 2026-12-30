#!/usr/bin/env bash
# ============================================================
#  Carga o reemplaza una variable secreta en el .env del servidor.
#
#  El valor se escribe a mano, no se muestra en pantalla, no queda en el
#  historial de la terminal ni en ningún archivo de esta máquina, y viaja
#  por la conexión SSH (no como argumento de un comando).
#
#  Uso:
#    bash deploy/cargar_variable_servidor.sh SMTP_PASSWORD
#    bash deploy/cargar_variable_servidor.sh TWILIO_AUTH_TOKEN
#
#  Después hay que recrear el backend para que la tome:
#    bash deploy/safe_deploy.sh --skip-build
# ============================================================
set -euo pipefail

VARIABLE="${1:-}"
if [[ ! "$VARIABLE" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    echo "Uso: bash deploy/cargar_variable_servidor.sh NOMBRE_DE_VARIABLE   (por ejemplo SMTP_PASSWORD)" >&2
    exit 1
fi

DEPLOY_ENV="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy.env"
if [ -f "$DEPLOY_ENV" ]; then . "$DEPLOY_ENV"; fi
for var in VPS_USER VPS_IP VPS_PORT; do
    if [ -z "${!var:-}" ]; then
        echo "Falta $var. Creá deploy/deploy.env copiando deploy/deploy.env.example y completalo." >&2
        exit 1
    fi
done

con_acceso() {
    if [ -n "${VPS_PASSWORD:-}" ]; then
        SSHPASS="$VPS_PASSWORD" sshpass -e "$@"
    else
        "$@"
    fi
}
PROJECT_DIR="/root/dentiproject"
SSH_OPTS="-p $VPS_PORT -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"

read -r -s -p "Valor de $VARIABLE (no se ve mientras lo escribís o pegás): " VALOR
echo
if [ -z "$VALOR" ]; then echo "No escribiste nada. No se cambió nada." >&2; exit 1; fi
read -r -s -p "Repetilo para confirmar: " VALOR2
echo
if [ "$VALOR" != "$VALOR2" ]; then echo "Los dos valores no coinciden. No se cambió nada." >&2; exit 1; fi
unset VALOR2

# Corre en el servidor. Recibe el valor por la entrada estándar.
REMOTO=$(cat <<'EOF'
set -u
umask 077
cd "$PROJECT_DIR" || { echo "No existe $PROJECT_DIR en el servidor."; exit 1; }
VALOR=$(cat)
[ -n "$VALOR" ] || { echo "No llegó ningún valor. No se cambió nada."; exit 1; }
COPIA=".env.antes_${VARIABLE}_$(date +%Y%m%d_%H%M%S)"
cp -p .env "$COPIA"
# Entre comillas simples docker compose toma el valor literal; solo hay que escapar la comilla simple.
ESCAPADO=$(printf '%s' "$VALOR" | sed "s/'/\\\\'/g")
{ grep -v "^${VARIABLE}=" "$COPIA" || true; printf "%s='%s'\n" "$VARIABLE" "$ESCAPADO"; } > .env.nuevo
mv .env.nuevo .env
chmod 600 .env "$COPIA"

# Comprobar que docker compose lee exactamente lo que se escribió (sin mostrarlo).
LEIDO=$(docker compose config --format json 2>/dev/null | VARIABLE="$VARIABLE" python3 -c '
import json, os, sys
try:
    entorno = json.load(sys.stdin)["services"]["backend"]["environment"]
except Exception:
    sys.exit(3)
nombre = os.environ["VARIABLE"]
if nombre not in entorno:
    sys.exit(4)
sys.stdout.write(str(entorno[nombre]).replace("$$", "$"))
')
ESTADO=$?
if [ $ESTADO -eq 4 ]; then
    echo "Guardado en el .env del servidor. (docker-compose.yml no le pasa $VARIABLE al backend, así que no pude comprobar la lectura.)"
elif [ $ESTADO -ne 0 ]; then
    cp -p "$COPIA" .env
    echo "No pude validar la configuración con docker compose. Dejé el .env como estaba."
    exit 1
elif [ "$LEIDO" != "$VALOR" ]; then
    cp -p "$COPIA" .env
    echo "Ese valor tiene una combinación de símbolos que docker compose no lee igual (por ejemplo una barra invertida al final)."
    echo "Dejé el .env como estaba. No se cambió nada."
    exit 1
else
    echo "Guardado y comprobado: docker compose lee el valor tal como lo escribiste."
fi
echo "Copia del .env anterior: $PROJECT_DIR/$COPIA"
EOF
)

printf '%s' "$VALOR" | con_acceso ssh $SSH_OPTS "${VPS_USER}@${VPS_IP}" \
    "PROJECT_DIR=$(printf '%q' "$PROJECT_DIR") VARIABLE=$(printf '%q' "$VARIABLE") bash -c $(printf '%q' "$REMOTO")"
unset VALOR

echo
echo "Falta recrear el backend para que tome el cambio:"
echo "  bash deploy/safe_deploy.sh --skip-build"
