"""Infraestructura compartida por los importadores.

La regla de oro: nada falla en silencio. Toda fila descartada, todo apodo que
no resuelve y todo horario que no se entiende queda registrado como incidencia
y aparece en el informe de importación.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from openpyxl.worksheet.worksheet import Worksheet

from ..core.texto import normalizar_encabezado


@dataclass
class Incidencia:
    nivel: str  # info | aviso | error
    tipo: str
    hoja: str | None = None
    fila: int | None = None
    detalle: str | None = None


@dataclass
class Informe:
    """Resultado de una importación, para mostrar y para guardar."""

    archivo: str
    sha256: str | None = None
    incidencias: list[Incidencia] = field(default_factory=list)
    conteos: dict[str, int] = field(default_factory=dict)
    detalle_hojas: dict[str, dict[str, Any]] = field(default_factory=dict)

    def anotar(self, nivel: str, tipo: str, **kw: Any) -> None:
        self.incidencias.append(Incidencia(nivel=nivel, tipo=tipo, **kw))

    def sumar(self, clave: str, cuanto: int = 1) -> None:
        self.conteos[clave] = self.conteos.get(clave, 0) + cuanto

    @property
    def errores(self) -> list[Incidencia]:
        return [i for i in self.incidencias if i.nivel == "error"]

    @property
    def avisos(self) -> list[Incidencia]:
        return [i for i in self.incidencias if i.nivel == "aviso"]

    def guardar(self, con: sqlite3.Connection) -> int:
        cur = con.execute(
            "INSERT INTO importacion (archivo, sha256, resumen) VALUES (?,?,?)",
            (
                self.archivo,
                self.sha256,
                json.dumps(
                    {"conteos": self.conteos, "hojas": self.detalle_hojas},
                    ensure_ascii=False,
                ),
            ),
        )
        imp_id = int(cur.lastrowid)
        con.executemany(
            "INSERT INTO incidencia (importacion_id, nivel, tipo, hoja, fila, detalle)"
            " VALUES (?,?,?,?,?,?)",
            [(imp_id, i.nivel, i.tipo, i.hoja, i.fila, i.detalle) for i in self.incidencias],
        )
        return imp_id


def sha256_de(ruta: Path) -> str:
    h = hashlib.sha256()
    with ruta.open("rb") as fh:
        for bloque in iter(lambda: fh.read(65536), b""):
            h.update(bloque)
    return h.hexdigest()


def fila_de_encabezado(ws: Worksheet, pistas: set[str], hasta: int = 4) -> int | None:
    """Encuentra la fila del encabezado.

    No es la misma en todas las hojas: en CPC está en la 1, y en el resto la
    fila 1 tiene celdas combinadas ('AULAS', 'Semana 1'...) y los nombres de
    columna están en la 2. En vez de hardcodear por hoja, se busca la primera
    fila que contenga alguna de las columnas conocidas.
    """
    for fila in range(1, min(hasta, ws.max_row) + 1):
        encabezados = {
            normalizar_encabezado(ws.cell(row=fila, column=c).value)
            for c in range(1, min(ws.max_column, 40) + 1)
        }
        if pistas & (encabezados - {None}):
            return fila
    return None


def mapa_de_columnas(ws: Worksheet, fila: int) -> dict[str, int]:
    """Nombre normalizado de columna -> número de columna (1-based).

    Si un nombre se repite (los bloques 'Semana 1..4' repiten
    'Compañero asignado'), gana el primero; para los repetidos usá
    `columnas_repetidas`.
    """
    mapa: dict[str, int] = {}
    for c in range(1, ws.max_column + 1):
        nombre = normalizar_encabezado(ws.cell(row=fila, column=c).value)
        if nombre and nombre not in mapa:
            mapa[nombre] = c
    return mapa


def columnas_repetidas(ws: Worksheet, fila: int, nombre: str) -> list[int]:
    """Todas las columnas que se llaman igual, en orden.

    Sirve para los cuatro bloques 'Semana 1' a 'Semana 4'.
    """
    return [
        c
        for c in range(1, ws.max_column + 1)
        if normalizar_encabezado(ws.cell(row=fila, column=c).value) == nombre
    ]


def fila_vacia(ws: Worksheet, fila: int, hasta_col: int) -> bool:
    """True si la fila no tiene nada útil.

    Los max_row de estas planillas están inflados: CPO dice 3.001 filas y
    tiene 696 con datos. `False` cuenta como vacío porque las columnas
    'Realizado' vienen con FALSE en filas que por lo demás están vacías.
    """
    for c in range(1, hasta_col + 1):
        v = ws.cell(row=fila, column=c).value
        if v is None or v is False:
            continue
        if isinstance(v, str) and not v.strip():
            continue
        return False
    return True
