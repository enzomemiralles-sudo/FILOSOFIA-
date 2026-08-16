"""Carga de configuración.

Toda regla que la orga pueda querer cambiar vive en config/*.toml, nunca en el
código. Este módulo es el único lugar que sabe leer esos archivos.
"""

from __future__ import annotations

import tomllib
from datetime import date, time
from functools import lru_cache
from pathlib import Path
from typing import Any

RAIZ = Path(__file__).resolve().parent.parent.parent
DIR_CONFIG = RAIZ / "config"
DIR_DATOS = RAIZ / "datos"

RUTA_DB = DIR_DATOS / "militancia.db"
RUTA_AULAS_CSV = DIR_DATOS / "aulas.csv"


def _leer_toml(nombre: str) -> dict[str, Any]:
    ruta = DIR_CONFIG / nombre
    if not ruta.exists():
        raise FileNotFoundError(
            f"Falta el archivo de configuración {ruta}. "
            f"Mirá el README para saber qué va adentro."
        )
    with ruta.open("rb") as fh:
        return tomllib.load(fh)


@lru_cache(maxsize=None)
def criterios() -> dict[str, Any]:
    return _leer_toml("criterios.toml")


@lru_cache(maxsize=None)
def franjas() -> dict[str, Any]:
    return _leer_toml("franjas.toml")


def recargar() -> None:
    """Olvida la config cacheada. Se usa desde la interfaz tras editar un TOML."""
    criterios.cache_clear()
    franjas.cache_clear()


# --- Accesos con nombre, para no repetir strings por todo el código ---


def codigos_prioritarios() -> set[str]:
    return {str(c) for c in criterios()["prioridad"]["codigos_materia"]}


def etiquetas_prioritarias() -> dict[str, str]:
    return {str(k): v for k, v in criterios()["prioridad"].get("etiquetas", {}).items()}


def modalidades_que_se_recorren() -> set[str]:
    return set(criterios()["modalidad"]["se_recorren"])


def max_aulas_por_franja() -> int:
    return int(criterios()["limites"]["max_aulas_por_franja"])


def exigir_mismo_piso() -> bool:
    return bool(criterios()["limites"]["exigir_mismo_piso"])


def orden_de_reparto() -> list[str]:
    return list(criterios()["reparto"]["orden"])


def responsables_de_turno() -> list[dict[str, str]]:
    return list(criterios()["responsables"]["turnos"])


def inicio_bloque() -> date:
    return date.fromisoformat(criterios()["semana"]["inicio_bloque"])


def cantidad_semanas() -> int:
    return int(criterios()["semana"]["cantidad_semanas"])


def franjas_referencia() -> list[time]:
    return [_a_hora(f) for f in franjas()["franjas"]["referencia"]]


def dias_que_se_cubren() -> list[str]:
    return list(franjas()["franjas"]["dias"])


def cubrir_fuera_de_franja() -> bool:
    return bool(franjas()["franjas"]["cubrir_fuera_de_franja"])


def paso_grilla_minutos() -> int:
    return int(franjas()["grilla"]["paso_minutos"])


def rangos_de_piso() -> list[tuple[int, int, str]]:
    return [(int(a), int(b), str(p)) for a, b, p in franjas()["pisos"]["rangos"]]


def _a_hora(txt: str) -> time:
    h, m = txt.split(":")
    return time(int(h), int(m))
