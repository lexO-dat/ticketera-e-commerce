#!/usr/bin/env bash
# Demo completa de Ticketera en un solo comando: levanta el stack con Docker Compose y abre el
# navegador (Playwright) para recorrer los escenarios (registro, sobreventa, fila virtual y
# validación en puerta), con subtítulos en cada ventana.
#
#   scripts/demo.sh                     # todo; espera [Enter] para empezar y [Enter] pausa/reanuda
#   scripts/demo.sh --present           # modo presentador: se detiene en cada punto del guion
#                                       # (tools/demo/guion.pdf) y sigue con [Enter]
#   scripts/demo.sh --only fila,puerta  # solo algunas escenas (--list las muestra)
#   scripts/demo.sh --no-up             # usa el stack que ya está arriba
#
# Opciones propias de este script (el resto se pasa a tools/demo, ver tools/demo/README.md):
#   --no-up     no levanta el stack     --no-build  levanta sin reconstruir imágenes
#   --reset     borra los datos antes   --down      baja el stack al terminar
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

COMPOSE=(docker compose -f infra/docker-compose.yml)
UP=1
BUILD=1
RESET=0
DOWN=0
DEMO_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --no-up) UP=0 ;;
    --no-build) BUILD=0 ;;
    --reset) RESET=1 ;;
    --down) DOWN=1 ;;
    -h | --help)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
      exit 0
      ;;
    *) DEMO_ARGS+=("$arg") ;;
  esac
done

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() {
  printf '\033[31m%s\033[0m\n' "$*" >&2
  exit 1
}

bold "1/4 · Requisitos"
command -v docker >/dev/null || fail "Falta Docker (con Compose): https://docs.docker.com/get-docker/"
docker compose version >/dev/null 2>&1 || fail "Falta Docker Compose v2 (docker compose)."
docker info >/dev/null 2>&1 || fail "Docker no está corriendo: inicia Docker Desktop o el servicio docker."
command -v node >/dev/null || fail "Falta Node.js 22.18 o superior: https://nodejs.org/"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' ||
  fail "Se necesita Node.js 22.18 o superior (tienes $(node -v))."
echo "Docker $(docker version --format '{{.Server.Version}}') · Node $(node -v)"

bold "2/4 · Dependencias y navegador"
if [ ! -d node_modules/playwright ] || [ ! -d node_modules/tsx ]; then
  npm install --no-audit --no-fund
fi
# Descarga Chromium para Playwright si falta (no hace nada si ya está).
npm run --silent browsers --workspace @tools/demo

bold "3/4 · Stack (web, servicios, Postgres, Redis, RabbitMQ, Mailpit, Nginx)"
if [ "$RESET" = 1 ]; then
  "${COMPOSE[@]}" down -v
  # Las cuentas de prueba guardadas apuntan a usuarios que ya no existen tras borrar los datos.
  rm -rf tools/demo/.data tools/failover-test/.data tools/queue-simulator/.data
fi
if [ "$UP" = 1 ]; then
  if [ "$BUILD" = 1 ]; then
    # De a un servicio: así hay un solo `npm ci` descargando a la vez (con muchas imágenes en
    # paralelo, la red se satura y npm corta por timeout). Las imágenes comparten un caché de npm
    # (BuildKit), así que desde el segundo servicio casi todo sale del caché. Si la red corta una
    # descarga, se reintenta ese servicio.
    services=$("${COMPOSE[@]}" config --format json |
      node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s).services;console.log(Object.keys(c).filter(k=>c[k].build).join("\n"))})')
    total=$(printf '%s\n' "$services" | wc -l | tr -d ' ')
    index=0
    for service in $services; do
      index=$((index + 1))
      for attempt in 1 2 3; do
        printf '\033[2m[%s/%s] %s\033[0m\n' "$index" "$total" "$service"
        if "${COMPOSE[@]}" build "$service"; then
          break
        fi
        [ "$attempt" = 3 ] && fail "No se pudo construir $service tras 3 intentos (¿conexión a registry.npmjs.org?)."
        printf '\033[33mFalló el build de %s (intento %s de 3); se reintenta en 10 s…\033[0m\n' "$service" "$attempt"
        sleep 10
      done
    done
  fi
  "${COMPOSE[@]}" up -d --wait
else
  echo "Se usa el stack que ya está arriba."
fi
echo "Web: https://localhost:8443 · Correos: http://localhost:8025 · RabbitMQ: http://localhost:15672"

bold "4/4 · Demo en el navegador"
status=0
npm run --silent demo --workspace @tools/demo -- ${DEMO_ARGS[@]+"${DEMO_ARGS[@]}"} || status=$?

if [ "$DOWN" = 1 ]; then
  bold "Bajando el stack"
  "${COMPOSE[@]}" down
fi
exit "$status"
