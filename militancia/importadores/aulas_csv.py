"""Tabla aula -> piso -> referencia, en datos/aulas.csv.

Las planillas no dicen en qué piso está cada aula, y sin eso no se puede armar
el recorrido ni escribir un mensaje decente.

El archivo se genera solo aplicando la regla de config/franjas.toml (cubre 106
de las 107 aulas en uso) y queda editable a mano. Lo que edites gana: al
regenerar, las filas marcadas como 'csv' no se pisan.
"""

from __future__ import annotations

import csv
import sqlite3
from pathlib import Path

from ..core import config
from ..core.texto import limpio

CABECERA = ["aula", "piso", "referencia"]


def exportar(con: sqlite3.Connection, ruta: Path | None = None) -> tuple[Path, int]:
    """Vuelca las aulas conocidas al CSV para que se puedan editar."""
    ruta = ruta or config.RUTA_AULAS_CSV
    ruta.parent.mkdir(parents=True, exist_ok=True)
    filas = con.execute(
        "SELECT codigo, piso, referencia FROM aula ORDER BY"
        " CAST(CASE WHEN codigo GLOB '[0-9]*' THEN codigo ELSE '999999' END AS INTEGER), codigo"
    ).fetchall()
    with ruta.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(CABECERA)
        for f in filas:
            w.writerow([f["codigo"], f["piso"] or "", f["referencia"] or ""])
    return ruta, len(filas)


def importar(con: sqlite3.Connection, ruta: Path | None = None) -> dict[str, int]:
    """Lee el CSV editado a mano y pisa lo que haya derivado la regla."""
    ruta = ruta or config.RUTA_AULAS_CSV
    if not ruta.exists():
        return {"leidas": 0, "actualizadas": 0}
    leidas = actualizadas = 0
    with ruta.open(newline="", encoding="utf-8") as fh:
        for fila in csv.DictReader(fh):
            codigo = limpio(fila.get("aula"))
            if not codigo:
                continue
            leidas += 1
            piso = limpio(fila.get("piso"))
            referencia = limpio(fila.get("referencia"))
            if not piso and not referencia:
                continue
            con.execute(
                "INSERT INTO aula (codigo, piso, referencia, origen) VALUES (?,?,?,'csv')"
                " ON CONFLICT(codigo) DO UPDATE SET"
                "   piso = COALESCE(excluded.piso, aula.piso),"
                "   referencia = COALESCE(excluded.referencia, aula.referencia),"
                "   origen = 'csv'",
                (codigo, piso, referencia),
            )
            actualizadas += 1
    return {"leidas": leidas, "actualizadas": actualizadas}
