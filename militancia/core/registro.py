"""Registro de módulos.

Un módulo es una carpeta en militancia/modulos/ con un archivo `rutas.py` que
expone `router` (un APIRouter de FastAPI) y, opcionalmente, `MENU`.

Para agregar un módulo no hay que tocar la app: alcanza con crear la carpeta.
Está explicado en el README.
"""

from __future__ import annotations

import importlib
import pkgutil
from dataclasses import dataclass
from pathlib import Path

DIR_MODULOS = Path(__file__).resolve().parent.parent / "modulos"


@dataclass
class ModuloRegistrado:
    nombre: str
    router: object
    titulo: str
    ruta: str
    orden: int = 100


def descubrir() -> list[ModuloRegistrado]:
    encontrados: list[ModuloRegistrado] = []
    for info in pkgutil.iter_modules([str(DIR_MODULOS)]):
        if not info.ispkg:
            continue
        try:
            mod = importlib.import_module(f"militancia.modulos.{info.name}.rutas")
        except ModuleNotFoundError:
            continue
        router = getattr(mod, "router", None)
        if router is None:
            continue
        menu = getattr(mod, "MENU", {})
        encontrados.append(
            ModuloRegistrado(
                nombre=info.name,
                router=router,
                titulo=menu.get("titulo", info.name.capitalize()),
                ruta=menu.get("ruta", f"/{info.name}"),
                orden=int(menu.get("orden", 100)),
            )
        )
    return sorted(encontrados, key=lambda m: m.orden)
