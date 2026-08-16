#!/usr/bin/env bash
# Levanta el sistema con un solo comando.
#
#   ./levantar.sh              -> importa si hace falta y abre el navegador
#   ./levantar.sh --importar   -> fuerza reimportar las planillas
#   ./levantar.sh --sin-abrir  -> no abre el navegador
set -euo pipefail

cd "$(dirname "$0")"

VENV=".venv"
PUERTO="${PUERTO:-8000}"
FORZAR_IMPORT=0
ABRIR=1

for arg in "$@"; do
  case "$arg" in
    --importar)  FORZAR_IMPORT=1 ;;
    --sin-abrir) ABRIR=0 ;;
    *) echo "Opción desconocida: $arg"; exit 1 ;;
  esac
done

if [ ! -d "$VENV" ]; then
  echo "→ Creando entorno virtual…"
  python3 -m venv "$VENV"
fi

# shellcheck disable=SC1091
source "$VENV/bin/activate"

if [ ! -f "$VENV/.instalado" ] || [ requirements.txt -nt "$VENV/.instalado" ]; then
  echo "→ Instalando dependencias…"
  pip install --quiet --upgrade pip
  pip install --quiet -r requirements.txt
  touch "$VENV/.instalado"
fi

if [ ! -f datos/militancia.db ] || [ "$FORZAR_IMPORT" = "1" ]; then
  echo "→ Importando planillas…"
  python -m militancia importar || {
    echo
    echo "La importación falló. Revisá que las dos planillas estén en datos/."
    exit 1
  }
fi

URL="http://127.0.0.1:${PUERTO}"
if [ "$ABRIR" = "1" ]; then
  ( sleep 1.5
    if   command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"
    elif command -v open     >/dev/null 2>&1; then open "$URL"
    fi ) >/dev/null 2>&1 &
fi

echo
echo "→ Andando en $URL   (Ctrl+C para cortar)"
echo
exec python -m militancia servir --puerto "$PUERTO"
