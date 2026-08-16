"""Importador de AULAS_SEGUNDO_CUATRI_.xlsx.

Trampas que resuelve, en orden de importancia:

1. La columna `Aula` no es un dato: es un VLOOKUP contra la hoja `AULAS` por
   número de comisión, y el archivo tiene guardado un resultado viejo. 460
   filas dicen `#N/A` pero sí resuelven (459 son de CPO, o sea el 66% de la
   hoja más grande). El importador rehace la búsqueda en vez de creerle al
   valor cacheado.
2. La fila del encabezado cambia entre hojas (1 en CPC, 2 en el resto).
3. Los nombres de columna cambian: `Materia` vs `Actividad`, `Día` vs
   `Dia realizado`.
4. `Horario` usa separadores distintos según la hoja: "-" (U+002D) en CPC y
   TRADU, "‐" (U+2010) en CPO. Y PROFESORADO usa otro formato entero
   ("Lunes de 13:00 a 14:30").
5. Los `max_row` están inflados con filas vacías.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import openpyxl

from ..core import config
from ..core.texto import (
    codigo_materia,
    hora_a_texto,
    limpio,
    normalizar_aula,
    parsear_horario,
    piso_de_aula,
)
from .comun import Informe, fila_de_encabezado, fila_vacia, mapa_de_columnas, sha256_de

# Hojas con oferta de comisiones. `AULAS` es la tabla de búsqueda y `Hoja 2`
# son notas sueltas ("AULAS EXTRA" pegado como texto), no filas importables.
HOJAS_OFERTA = ["CPC", "CPO", "TRADU", "PROFESORADO", "CALIGRAFO"]
HOJA_BUSQUEDA = "AULAS"

PISTAS_ENCABEZADO = {"comision", "horario", "materia"}


def _clave(valor: object) -> str | None:
    """Normaliza el número de comisión para poder cruzarlo."""
    if valor is None:
        return None
    if isinstance(valor, float) and valor.is_integer():
        return str(int(valor))
    txt = limpio(valor)
    return txt.upper() if txt else None


def _tabla_de_busqueda(wb: openpyxl.Workbook, informe: Informe) -> dict[str, str]:
    """Reconstruye el VLOOKUP: comisión -> aula, desde la hoja `AULAS`."""
    if HOJA_BUSQUEDA not in wb.sheetnames:
        informe.anotar(
            "error",
            "falta_hoja_busqueda",
            hoja=HOJA_BUSQUEDA,
            detalle="Sin esta hoja no se puede recuperar el aula de las comisiones con #N/A.",
        )
        return {}
    ws = wb[HOJA_BUSQUEDA]
    tabla: dict[str, str] = {}
    for fila in range(2, ws.max_row + 1):
        comision = _clave(ws.cell(row=fila, column=1).value)
        aula = normalizar_aula(ws.cell(row=fila, column=2).value)
        if not comision or not aula:
            continue
        if comision in tabla and tabla[comision] != aula:
            informe.anotar(
                "aviso",
                "comision_duplicada_en_busqueda",
                hoja=HOJA_BUSQUEDA,
                fila=fila,
                detalle=f"Comisión {comision}: {tabla[comision]} vs {aula}. Queda la última.",
            )
        tabla[comision] = aula
    informe.conteos["aulas_en_tabla_de_busqueda"] = len(tabla)
    return tabla


def _nombre_real(wb: openpyxl.Workbook, buscado: str) -> str | None:
    """Encuentra la hoja aunque el nombre tenga espacios de más ('TRADU ')."""
    for nombre in wb.sheetnames:
        if nombre.strip().upper() == buscado.strip().upper():
            return nombre
    return None


def importar(ruta: Path, con: sqlite3.Connection) -> Informe:
    informe = Informe(archivo=ruta.name, sha256=sha256_de(ruta))
    wb = openpyxl.load_workbook(ruta, data_only=True, read_only=False)

    tabla = _tabla_de_busqueda(wb, informe)
    rangos = config.rangos_de_piso()
    prioritarios = config.codigos_prioritarios()
    modalidades = config.modalidades_que_se_recorren()
    franjas_ref = {hora_a_texto(f) for f in config.franjas_referencia()}
    dias_ok = set(config.dias_que_se_cubren())

    con.execute("DELETE FROM tramo")
    con.execute("DELETE FROM comision")

    aulas_vistas: dict[str, str | None] = {}

    for buscado in HOJAS_OFERTA:
        hoja = _nombre_real(wb, buscado)
        if hoja is None:
            informe.anotar("aviso", "hoja_ausente", hoja=buscado)
            continue
        if wb[hoja].sheet_state != "visible":
            informe.anotar("info", "hoja_oculta_salteada", hoja=hoja)
            continue

        ws = wb[hoja]
        fila_hdr = fila_de_encabezado(ws, PISTAS_ENCABEZADO)
        if fila_hdr is None:
            informe.anotar(
                "error", "sin_encabezado", hoja=hoja, detalle="No encontré la fila de encabezado."
            )
            continue
        cols = mapa_de_columnas(ws, fila_hdr)
        faltan = {"comision", "horario", "aula"} - cols.keys()
        if faltan:
            informe.anotar(
                "error",
                "faltan_columnas",
                hoja=hoja,
                detalle=f"Faltan {sorted(faltan)}. Encontré {sorted(cols)}.",
            )
            continue

        stats = {
            "filas_utiles": 0,
            "aula_de_planilla": 0,
            "aula_recalculada": 0,
            "sin_aula": 0,
            "se_recorren": 0,
            "prioritarias": 0,
            "tramos": 0,
        }

        for fila in range(fila_hdr + 1, ws.max_row + 1):
            if fila_vacia(ws, fila, ws.max_column):
                continue
            stats["filas_utiles"] += 1

            def celda(nombre: str):
                c = cols.get(nombre)
                return ws.cell(row=fila, column=c).value if c else None

            comision = _clave(celda("comision"))
            materia = limpio(celda("materia"))
            modalidad = limpio(celda("modalidad"))
            docente = limpio(celda("docente"))
            periodo = limpio(celda("periodo_lectivo"))
            horario_txt = limpio(celda("horario"))

            # --- Aula: valor literal, si no recálculo, si no ninguna ---
            cacheado = normalizar_aula(celda("aula"))
            if cacheado:
                aula, origen_aula = cacheado, "planilla"
                stats["aula_de_planilla"] += 1
            elif comision and comision in tabla:
                aula, origen_aula = tabla[comision], "recalculado"
                stats["aula_recalculada"] += 1
            else:
                aula, origen_aula = None, "ninguna"
                stats["sin_aula"] += 1

            # El aula se da de alta apenas aparece, porque la comisión la
            # referencia por clave foránea.
            if aula and aula not in aulas_vistas:
                piso = piso_de_aula(aula, rangos)
                aulas_vistas[aula] = piso
                con.execute(
                    "INSERT INTO aula (codigo, piso, origen) VALUES (?,?,'regla')"
                    " ON CONFLICT(codigo) DO UPDATE SET piso = COALESCE(aula.piso, excluded.piso)",
                    (aula, piso),
                )
                if piso is None:
                    informe.anotar(
                        "aviso",
                        "aula_sin_piso",
                        hoja=hoja,
                        fila=fila,
                        detalle=(
                            f"El aula {aula!r} no matchea ninguna regla de piso; "
                            f"cargala a mano en datos/aulas.csv."
                        ),
                    )

            codigo = codigo_materia(materia)
            es_prioritaria = bool(codigo and codigo in prioritarios)
            se_recorre = bool(modalidad and modalidad in modalidades)
            if se_recorre:
                stats["se_recorren"] += 1
            if es_prioritaria:
                stats["prioritarias"] += 1

            if modalidad and modalidad not in modalidades:
                informe.anotar(
                    "info",
                    "modalidad_fuera_de_alcance",
                    hoja=hoja,
                    fila=fila,
                    detalle=f"{modalidad} — comisión {comision}, no se recorre.",
                )
            if se_recorre and not aula:
                informe.anotar(
                    "aviso",
                    "comision_sin_aula",
                    hoja=hoja,
                    fila=fila,
                    detalle=f"Comisión {comision} ({materia}) es presencial y no tiene aula.",
                )

            cur = con.execute(
                "INSERT INTO comision (hoja, fila_origen, periodo_lectivo, codigo_materia,"
                " materia, comision, modalidad, docente, aula_codigo, aula_origen,"
                " horario_texto, prioritaria, se_recorre)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    hoja.strip(),
                    fila,
                    periodo,
                    codigo,
                    materia,
                    comision,
                    modalidad,
                    docente,
                    aula,
                    origen_aula,
                    horario_txt,
                    int(es_prioritaria),
                    int(se_recorre),
                ),
            )
            comision_id = int(cur.lastrowid)

            tramos, sobrantes = parsear_horario(horario_txt)
            for sobra in sobrantes:
                informe.anotar(
                    "aviso",
                    "horario_no_entendido",
                    hoja=hoja,
                    fila=fila,
                    detalle=f"No pude parsear {sobra!r} de {horario_txt!r}.",
                )
            for dia, inicio, fin in tramos:
                en_franja = hora_a_texto(inicio) in franjas_ref and dia in dias_ok
                con.execute(
                    "INSERT INTO tramo (comision_id, dia, hora_inicio, hora_fin, en_franja)"
                    " VALUES (?,?,?,?,?)",
                    (comision_id, dia, hora_a_texto(inicio), hora_a_texto(fin), int(en_franja)),
                )
                stats["tramos"] += 1

        informe.detalle_hojas[hoja.strip()] = stats
        for k, v in stats.items():
            informe.sumar(k, v)

    informe.conteos["aulas_distintas"] = len(aulas_vistas)
    informe.conteos["aulas_sin_piso"] = sum(1 for p in aulas_vistas.values() if p is None)
    wb.close()
    return informe
