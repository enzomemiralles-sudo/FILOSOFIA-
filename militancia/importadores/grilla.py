"""Importador de la hoja `Grilla NEXO + JUP` (presencia semanal).

Dos trampas serias:

1. **Los bloques de día NO tienen las mismas columnas.** Lunes y Martes traen
   7 columnas (sin OBSERVACIONES); Miércoles y Jueves traen 8 (con
   OBSERVACIONES); Viernes trae 5 (sin REFUERZOS ni CURSAN). Un importador con
   offsets fijos leería REFUERZOS de la columna equivocada el miércoles y se
   inventaría datos el viernes. Acá cada columna se ubica por su nombre dentro
   del bloque de su día.

2. **Los apodos de la grilla no coinciden con la hoja `Apodos`.** La grilla
   escribe 'Fran' y en el padrón hay 'Fran A' y 'Fran B': imposible saber cuál
   es. Todo apodo que no resuelve de forma única va a `token_pendiente` para
   que lo resuelva una persona. Nunca se adivina.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import time
from pathlib import Path

import openpyxl

from ..core.texto import apretado, canon, hora_a_texto, limpio, partir_nombres, sin_parentesis
from .comun import Informe, sha256_de

HOJA_GRILLA = "Grilla NEXO + JUP"

DIAS = {"LUNES", "MARTES", "MIERCOLES", "MIÉRCOLES", "JUEVES", "VIERNES"}
# Columnas con nombres de compañeros. Las de conteo (Cant Nexo, TOTAL) y
# OBSERVACIONES no se importan: son cálculo o texto libre.
CAMPOS = {"NEXO": "presente", "JUP": "presente", "REFUERZOS": "presente", "CURSAN": "cursa"}
ORGA_DE_CAMPO = {"NEXO": "NEXO", "JUP": "JUP", "REFUERZOS": "REFUERZO", "CURSAN": None}


class Resolutor:
    """Apodo de grilla -> persona. Marca lo que no resuelve solo."""

    def __init__(self, con: sqlite3.Connection):
        self.con = con
        self.exacto: dict[str, set[int]] = {}
        self.apretados: dict[str, set[int]] = {}
        self.por_pila: dict[str, set[int]] = {}
        for f in con.execute(
            "SELECT a.apodo_canon, a.apodo_apretado, a.persona_id FROM apodo a"
        ):
            self.exacto.setdefault(f["apodo_canon"], set()).add(f["persona_id"])
            self.apretados.setdefault(f["apodo_apretado"], set()).add(f["persona_id"])
        for f in con.execute("SELECT id, nombre_completo FROM persona"):
            pila = canon(f["nombre_completo"]).split()[0] if f["nombre_completo"] else ""
            if pila:
                self.por_pila.setdefault(pila, set()).add(f["id"])
        # 'Fran' debe poder llegar a 'Fran A' y 'Fran B' para detectar ambigüedad.
        self.por_prefijo: dict[str, set[int]] = {}
        for apodo_canon, ids in self.exacto.items():
            primera = apodo_canon.split()[0] if apodo_canon else ""
            if primera:
                self.por_prefijo.setdefault(primera, set()).update(ids)

    def resolver(self, token: str) -> tuple[str, set[int]]:
        """Devuelve (estado, personas). Estado: unico | ambiguo | desconocido."""
        limpio_tok = sin_parentesis(token)
        for clave, tabla in (
            (canon(limpio_tok), self.exacto),
            (apretado(limpio_tok), self.apretados),
            (canon(limpio_tok), self.por_prefijo),
            (canon(limpio_tok), self.por_pila),
        ):
            ids = tabla.get(clave)
            if not ids:
                continue
            return ("unico" if len(ids) == 1 else "ambiguo", ids)
        return ("desconocido", set())


def _bloques_por_dia(ws) -> dict[str, dict[str, int]]:
    """Ubica, para cada día, en qué columna está cada campo.

    Se lee el nombre del día de la fila 1 y los nombres de campo de la fila 2,
    delimitando cada bloque por dónde arranca el día siguiente.
    """
    fila_dias = [limpio(ws.cell(row=1, column=c).value) for c in range(1, ws.max_column + 1)]
    inicios = [
        (c + 1, v.strip().upper())
        for c, v in enumerate(fila_dias)
        if v and v.strip().upper() in DIAS
    ]
    bloques: dict[str, dict[str, int]] = {}
    for i, (col_ini, dia) in enumerate(inicios):
        col_fin = inicios[i + 1][0] - 1 if i + 1 < len(inicios) else ws.max_column
        campos: dict[str, int] = {}
        for c in range(col_ini, col_fin + 1):
            nombre = limpio(ws.cell(row=2, column=c).value)
            if nombre and nombre.strip().upper() in CAMPOS:
                campos[nombre.strip().upper()] = c
        bloques[canon(dia).capitalize()] = campos
    return bloques


def _franjas(ws) -> dict[int, str]:
    """Fila -> franja horaria. La columna A trae `time`, y al final 'CIERRA'."""
    filas: dict[int, str] = {}
    for fila in range(3, ws.max_row + 1):
        v = ws.cell(row=fila, column=1).value
        if isinstance(v, time):
            filas[fila] = hora_a_texto(v)
    return filas


def importar(ruta: Path, con: sqlite3.Connection) -> Informe:
    informe = Informe(archivo=f"{ruta.name} (grilla)", sha256=sha256_de(ruta))
    wb = openpyxl.load_workbook(ruta, data_only=True)

    if HOJA_GRILLA not in wb.sheetnames:
        informe.anotar("error", "hoja_ausente", hoja=HOJA_GRILLA)
        return informe
    ws = wb[HOJA_GRILLA]

    con.execute("DELETE FROM presencia")
    # Los apodos que ya marcaste "ignorar" no vuelven a preguntarse. Los
    # resueltos tampoco reaparecen: al resolverlos quedó cargado el apodo en el
    # padrón, así que ahora resuelven solos.
    ignorados = {
        f["token"]
        for f in con.execute("SELECT token FROM token_pendiente WHERE estado = 'ignorado'")
    }
    con.execute("DELETE FROM token_pendiente WHERE estado <> 'ignorado'")

    bloques = _bloques_por_dia(ws)
    franjas = _franjas(ws)
    informe.conteos["franjas_en_grilla"] = len(franjas)

    for dia, campos in bloques.items():
        faltantes = sorted(set(CAMPOS) - set(campos))
        informe.detalle_hojas[dia] = {"columnas": sorted(campos), "faltan": faltantes}
        if faltantes:
            informe.anotar(
                "info",
                "bloque_incompleto",
                hoja=HOJA_GRILLA,
                detalle=f"{dia} no tiene {faltantes} — así viene la planilla, no es un error.",
            )

    resolutor = Resolutor(con)
    pendientes: dict[str, dict] = {}

    for dia, campos in bloques.items():
        for campo, columna in campos.items():
            estado = CAMPOS[campo]
            orga = ORGA_DE_CAMPO[campo]
            for fila, franja in franjas.items():
                for token in partir_nombres(ws.cell(row=fila, column=columna).value):
                    informe.sumar("menciones_totales")
                    tipo, personas = resolutor.resolver(token)
                    if tipo == "unico":
                        (persona_id,) = tuple(personas)
                        con.execute(
                            "INSERT INTO presencia (dia, franja, persona_id, orga, estado)"
                            " VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
                            (dia, franja, persona_id, orga, estado),
                        )
                        informe.sumar("menciones_resueltas")
                        if orga:
                            con.execute(
                                "INSERT INTO pertenencia (persona_id, orga) VALUES (?,?)"
                                " ON CONFLICT DO NOTHING",
                                (persona_id, orga),
                            )
                        continue

                    if token in ignorados:
                        informe.sumar("menciones_ignoradas")
                        continue

                    informe.sumar(f"menciones_{tipo}s")
                    reg = pendientes.setdefault(
                        token,
                        {
                            "tipo": "ambiguo" if tipo == "ambiguo" else "desconocido",
                            "ocurrencias": 0,
                            "contexto": set(),
                            "candidatos": sorted(personas),
                        },
                    )
                    reg["ocurrencias"] += 1
                    reg["contexto"].add(f"{dia}/{campo}")

    for token, reg in pendientes.items():
        nombres = [
            r["nombre_completo"]
            for r in con.execute(
                "SELECT nombre_completo FROM persona WHERE id IN (%s)"
                % ",".join("?" * len(reg["candidatos"])),
                reg["candidatos"],
            )
        ] if reg["candidatos"] else []
        con.execute(
            "INSERT INTO token_pendiente (token, token_canon, tipo, ocurrencias, contexto,"
            " candidatos) VALUES (?,?,?,?,?,?)"
            " ON CONFLICT(token) DO UPDATE SET ocurrencias = excluded.ocurrencias",
            (
                token,
                canon(token),
                reg["tipo"],
                reg["ocurrencias"],
                ", ".join(sorted(reg["contexto"])[:6]),
                json.dumps(
                    [{"id": i, "nombre": n} for i, n in zip(reg["candidatos"], nombres)],
                    ensure_ascii=False,
                ),
            ),
        )

    informe.conteos["apodos_a_resolver"] = len(pendientes)
    wb.close()
    return informe
