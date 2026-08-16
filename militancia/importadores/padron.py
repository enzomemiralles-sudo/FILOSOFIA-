"""Importador del padrón: hojas `Apodos`, `Nuevos Horarios - 2026` y `Vacaciones`.

El padrón no existe en ninguna planilla: hay que armarlo cruzando las tres.
`Apodos` tiene 93 personas, `Nuevos Horarios` 94, y no son la misma lista.
Además hay nombres casi iguales que son la misma persona escrita distinto
('Iara Vallejo' / 'Iara Vallejos', 'Tiziana Sena' / 'Tiziana Senna').

Criterio: se unifica sólo cuando la coincidencia es segura (mismo nombre
ignorando acentos y espacios). Los parecidos se registran como aviso para que
los revise una persona. No se fusiona por las dudas.
"""

from __future__ import annotations

import sqlite3
from difflib import SequenceMatcher
from pathlib import Path

import openpyxl

from ..core.texto import apretado, canon, hora_a_texto, limpio, parsear_disponibilidad
from .comun import Informe, sha256_de

HOJA_APODOS = "Apodos"
HOJA_HORARIOS = "Nuevos Horarios - 2026"
HOJA_VACACIONES = "Vacaciones"

UMBRAL_PARECIDO = 0.88


class Padron:
    """Alta y búsqueda de personas, unificando por nombre."""

    def __init__(self, con: sqlite3.Connection, informe: Informe):
        self.con = con
        self.informe = informe
        self._por_canon: dict[str, int] = {}
        self._por_apretado: dict[str, int] = {}
        for fila in con.execute("SELECT id, nombre_completo, nombre_canon FROM persona"):
            self._por_canon[fila["nombre_canon"]] = fila["id"]
            self._por_apretado[apretado(fila["nombre_completo"])] = fila["id"]

    def alta_o_busca(self, nombre: str, fuente: str) -> int:
        clave, clave_ap = canon(nombre), apretado(nombre)
        if clave in self._por_canon:
            return self._por_canon[clave]
        if clave_ap in self._por_apretado:
            return self._por_apretado[clave_ap]

        for existente, pid in list(self._por_canon.items()):
            if SequenceMatcher(None, clave, existente).ratio() >= UMBRAL_PARECIDO:
                self.informe.anotar(
                    "aviso",
                    "posible_duplicado",
                    hoja=fuente,
                    detalle=(
                        f"{nombre!r} se parece mucho a una persona ya cargada. "
                        f"Los dejo separados: revisalo en el padrón."
                    ),
                )
                break

        cur = self.con.execute(
            "INSERT INTO persona (nombre_completo, nombre_canon) VALUES (?,?)", (nombre, clave)
        )
        pid = int(cur.lastrowid)
        self._por_canon[clave] = pid
        self._por_apretado[clave_ap] = pid
        return pid

    def agregar_apodo(self, persona_id: int, apodo: str, fuente: str, principal: bool = False):
        self.con.execute(
            "INSERT INTO apodo (persona_id, apodo, apodo_canon, apodo_apretado, principal, fuente)"
            " VALUES (?,?,?,?,?,?) ON CONFLICT(persona_id, apodo_canon) DO NOTHING",
            (persona_id, apodo, canon(apodo), apretado(apodo), int(principal), fuente),
        )


def _importar_apodos(wb, padron: Padron, informe: Informe) -> None:
    if HOJA_APODOS not in wb.sheetnames:
        informe.anotar("error", "hoja_ausente", hoja=HOJA_APODOS)
        return
    ws = wb[HOJA_APODOS]
    for fila in range(2, ws.max_row + 1):
        nombre = limpio(ws.cell(row=fila, column=1).value)
        apodo = limpio(ws.cell(row=fila, column=2).value)
        if not nombre and not apodo:
            continue
        if not nombre:
            informe.anotar(
                "aviso", "apodo_sin_nombre", hoja=HOJA_APODOS, fila=fila, detalle=f"{apodo!r}"
            )
            continue
        pid = padron.alta_o_busca(nombre, HOJA_APODOS)
        informe.sumar("personas_en_apodos")
        if apodo:
            padron.agregar_apodo(pid, apodo, HOJA_APODOS, principal=True)
            informe.sumar("apodos_cargados")
        else:
            informe.anotar(
                "aviso", "persona_sin_apodo", hoja=HOJA_APODOS, fila=fila, detalle=nombre
            )


def _importar_horarios(wb, padron: Padron, informe: Informe) -> None:
    """Personas, área y disponibilidad real (trabajo y cursada por día)."""
    if HOJA_HORARIOS not in wb.sheetnames:
        informe.anotar("error", "hoja_ausente", hoja=HOJA_HORARIOS)
        return
    ws = wb[HOJA_HORARIOS]

    # La fila 3 tiene los días, dos veces: una para Trabajo y otra para Cursada.
    # Se leen de la planilla en vez de hardcodearlos por si cambia el orden.
    bloques: list[tuple[str, dict[int, str]]] = []
    actual: dict[int, str] = {}
    tipo_actual = "trabajo"
    for c in range(1, ws.max_column + 1):
        cabecera = canon(limpio(ws.cell(row=2, column=c).value) or "")
        if cabecera.startswith("trabajo"):
            if actual:
                bloques.append((tipo_actual, actual))
            actual, tipo_actual = {}, "trabajo"
        elif cabecera.startswith("cursada"):
            if actual:
                bloques.append((tipo_actual, actual))
            actual, tipo_actual = {}, "cursada"
        dia = limpio(ws.cell(row=3, column=c).value)
        if dia and canon(dia) in {
            "lunes",
            "martes",
            "miercoles",
            "jueves",
            "viernes",
        }:
            actual[c] = canon(dia).capitalize()
    if actual:
        bloques.append((tipo_actual, actual))

    if not bloques:
        informe.anotar(
            "error",
            "sin_bloques_de_dias",
            hoja=HOJA_HORARIOS,
            detalle="No encontré las columnas de días.",
        )
        return

    area = None
    for fila in range(4, ws.max_row + 1):
        # La columna de área viene combinada verticalmente: se arrastra.
        etiqueta = limpio(ws.cell(row=fila, column=2).value)
        if etiqueta:
            area = etiqueta
        nombre = limpio(ws.cell(row=fila, column=3).value)
        if not nombre:
            continue
        pid = padron.alta_o_busca(nombre, HOJA_HORARIOS)
        informe.sumar("personas_en_horarios")
        if area:
            padron.con.execute(
                "UPDATE persona SET area = COALESCE(area, ?) WHERE id = ?", (area, pid)
            )

        for tipo, columnas in bloques:
            for c, dia in columnas.items():
                bruto = ws.cell(row=fila, column=c).value
                rangos, problema = parsear_disponibilidad(bruto)
                if problema:
                    informe.anotar(
                        "aviso",
                        "disponibilidad_no_entendida",
                        hoja=HOJA_HORARIOS,
                        fila=fila,
                        detalle=f"{nombre} — {dia} ({tipo}): {problema}",
                    )
                    continue
                for inicio, fin in rangos:
                    padron.con.execute(
                        "INSERT INTO disponibilidad"
                        " (persona_id, dia, tipo, hora_inicio, hora_fin, texto_original)"
                        " VALUES (?,?,?,?,?,?)",
                        (pid, dia, tipo, hora_a_texto(inicio), hora_a_texto(fin), limpio(bruto)),
                    )
                    informe.sumar(f"franjas_de_{tipo}")


def _importar_vacaciones(wb, padron: Padron, informe: Informe) -> None:
    if HOJA_VACACIONES not in wb.sheetnames:
        informe.anotar("aviso", "hoja_ausente", hoja=HOJA_VACACIONES)
        return
    ws = wb[HOJA_VACACIONES]
    for fila in range(2, ws.max_row + 1):
        nombre = limpio(ws.cell(row=fila, column=1).value)
        if not nombre:
            continue
        texto = limpio(ws.cell(row=fila, column=2).value)
        intensivo = limpio(ws.cell(row=fila, column=3).value)
        if not texto and not intensivo:
            continue
        pid = padron.alta_o_busca(nombre, HOJA_VACACIONES)
        padron.con.execute(
            "INSERT INTO vacaciones (persona_id, texto_original, intensivo) VALUES (?,?,?)",
            (pid, texto, intensivo),
        )
        informe.sumar("filas_de_vacaciones")


def importar(ruta: Path, con: sqlite3.Connection) -> Informe:
    informe = Informe(archivo=f"{ruta.name} (padrón)", sha256=sha256_de(ruta))
    wb = openpyxl.load_workbook(ruta, data_only=True)

    con.execute("DELETE FROM disponibilidad")
    con.execute("DELETE FROM vacaciones")

    padron = Padron(con, informe)
    _importar_apodos(wb, padron, informe)
    _importar_horarios(wb, padron, informe)
    _importar_vacaciones(wb, padron, informe)

    informe.conteos["personas_totales"] = con.execute(
        "SELECT COUNT(*) AS n FROM persona"
    ).fetchone()["n"]
    wb.close()
    return informe
