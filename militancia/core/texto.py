"""Normalización de texto sucio de Excel.

Acá viven todas las trampas de las planillas. Si algo parsea mal, se arregla
en este módulo y no en cada importador.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import time

# Excel mezcla varios caracteres que se ven como un guión pero no lo son.
# CPC y TRADU usan "-" (U+002D); CPO usa "‐" (U+2010). Un split ingenuo por
# "-" deja las 696 filas de CPO sin partir.
GUIONES = "-‐‑‒–—−"
RE_GUION = re.compile(f"[{re.escape(GUIONES)}]")

DIAS_CANON = {
    "lun": "Lunes",
    "lunes": "Lunes",
    "mar": "Martes",
    "martes": "Martes",
    "mie": "Miercoles",
    "mier": "Miercoles",
    "miercoles": "Miercoles",
    "jue": "Jueves",
    "jueves": "Jueves",
    "vie": "Viernes",
    "viernes": "Viernes",
    "sab": "Sabado",
    "sabado": "Sabado",
    "dom": "Domingo",
    "domingo": "Domingo",
}

ORDEN_DIAS = ["Lunes", "Martes", "Miercoles", "Jueves", "Viernes", "Sabado", "Domingo"]


def limpio(valor: object) -> str | None:
    """Texto sin espacios de más. None si no queda nada."""
    if valor is None:
        return None
    txt = re.sub(r"\s+", " ", str(valor)).strip()
    return txt or None


def canon(valor: object) -> str:
    """Minúsculas, sin acentos, sin espacios de más. Para comparar."""
    txt = re.sub(r"\s+", " ", str(valor or "")).strip().lower()
    return "".join(c for c in unicodedata.normalize("NFD", txt) if unicodedata.category(c) != "Mn")


def apretado(valor: object) -> str:
    """canon() y además sin espacios ni puntos: hace que 'Eze C' == 'EzeC' == 'Ezec'."""
    return re.sub(r"[\s.]", "", canon(valor))


def sin_parentesis(valor: object) -> str:
    """Saca las anotaciones al margen: 'Zoe (virtual)' -> 'Zoe'."""
    return re.sub(r"\s*\([^)]*\)", "", str(valor or "")).strip()


def normalizar_encabezado(valor: object) -> str | None:
    """Unifica los nombres de columna que cambian entre hojas.

    'Materia ' / 'Actividad' -> 'materia'
    'Día' / 'Dia realizado' / 'Día realizado' -> 'dia_realizado'
    """
    txt = canon(limpio(valor) or "")
    if not txt:
        return None
    equivalencias = {
        "materia": "materia",
        "actividad": "materia",
        "periodo lectivo": "periodo_lectivo",
        "comision": "comision",
        "modalidad": "modalidad",
        "docente": "docente",
        "horario": "horario",
        "aula": "aula",
        "companero asignado": "companero_asignado",
        "realizado": "realizado",
        "dia": "dia_realizado",
        "dia realizado": "dia_realizado",
    }
    return equivalencias.get(txt, txt.replace(" ", "_"))


def partir_nombres(celda: object) -> list[str]:
    """Parte una celda de grilla en apodos sueltos.

    Las celdas vienen como 'Mica, Fran, Ivo' y a veces con saltos de línea,
    barras o ' y '. Descarta los rellenos ('-', '.').
    """
    if celda is None:
        return []
    partes = re.split(r"[,/;\n]| y (?=[A-ZÁÉÍÓÚ])", str(celda))
    return [p.strip() for p in partes if p and p.strip() and p.strip() not in {"-", ".", "--"}]


# --------------------------------------------------------------------------
# Horarios de comisiones (columna "Horario" de la planilla de aulas)
# --------------------------------------------------------------------------

RE_TRAMO = re.compile(
    r"^(?P<dia>[a-zá-ú]+)\.?\s*(?:de\s+)?"
    r"(?P<h1>\d{1,2})[:.](?P<m1>\d{2})\s*(?:a|hasta|\-)\s*"
    r"(?P<h2>\d{1,2})[:.](?P<m2>\d{2})$",
    re.IGNORECASE,
)


def parsear_horario(texto: object) -> tuple[list[tuple[str, time, time]], list[str]]:
    """Convierte la celda 'Horario' en tramos (día, inicio, fin).

    'Lun 07:00 a 08:30 - Mie 07:00 a 08:30'  -> dos tramos
    'Lunes de 13:00 a 14:30'                 -> un tramo (formato de PROFESORADO)

    Devuelve (tramos, sobrantes). Lo que no se pudo parsear va en `sobrantes`
    para que quede registrado en el informe de importación en vez de perderse.
    """
    txt = limpio(texto)
    if not txt:
        return [], []

    # Se parte por guión sólo cuando lo que sigue arranca con letra (un día).
    # Así no se rompen los horarios que usan guión como separador de rango.
    piezas = re.split(rf"\s*{RE_GUION.pattern}\s*(?=[A-Za-zÁ-Úá-ú])", txt)

    tramos: list[tuple[str, time, time]] = []
    sobrantes: list[str] = []
    for pieza in piezas:
        pieza = pieza.strip()
        if not pieza:
            continue
        m = RE_TRAMO.match(canon(pieza))
        if not m:
            sobrantes.append(pieza)
            continue
        dia = DIAS_CANON.get(m.group("dia")[:9]) or DIAS_CANON.get(m.group("dia")[:3])
        if not dia:
            sobrantes.append(pieza)
            continue
        try:
            inicio = time(int(m.group("h1")), int(m.group("m1")))
            fin = time(int(m.group("h2")), int(m.group("m2")))
        except ValueError:
            sobrantes.append(pieza)
            continue
        tramos.append((dia, inicio, fin))
    return tramos, sobrantes


# --------------------------------------------------------------------------
# Horarios de disponibilidad (hoja "Nuevos Horarios - 2026")
# --------------------------------------------------------------------------

RE_RANGO = re.compile(
    r"(?P<h1>\d{1,2})(?:[:.](?P<m1>\d{2}))?\s*(?:hs?|horas?)?\s*"
    r"(?:a|\-|hasta)\s*"
    r"(?P<h2>\d{1,2})(?:[:.](?P<m2>\d{2}))?\s*(?:hs?|horas?)?",
    re.IGNORECASE,
)


def parsear_disponibilidad(texto: object) -> tuple[list[tuple[time, time]], str | None]:
    """Parsea la disponibilidad de un compañero para un día.

    Hay 83 formatos distintos en la planilla: '9 hs - 14 hs', '17hs a 21:30hs',
    '15:30 a 17 y 18:30 a 20' (dos rangos en una celda), '-' (no disponible).

    Devuelve (rangos, problema). `problema` describe lo que no se entendió.
    """
    if texto is None:
        return [], None
    if not isinstance(texto, str):
        # Excel convirtió algo tipo "24/7" en una fecha y se perdió el original.
        return [], f"Excel lo guardó como {type(texto).__name__}: {texto!r}"

    txt = limpio(texto)
    if not txt or txt in {"-", "--", "."}:
        return [], None

    rangos: list[tuple[time, time]] = []
    for m in RE_RANGO.finditer(txt):
        try:
            inicio = time(int(m.group("h1")), int(m.group("m1") or 0))
            fin = time(int(m.group("h2")), int(m.group("m2") or 0))
        except ValueError:
            continue
        rangos.append((inicio, fin))

    if not rangos:
        return [], f"no se entendió el horario: {txt!r}"
    return rangos, None


# --------------------------------------------------------------------------
# Aulas, pisos y códigos de materia
# --------------------------------------------------------------------------


def normalizar_aula(valor: object) -> str | None:
    """'120.0' -> '120'; '134b' -> '134b'; '#N/A' y '-' -> None."""
    if valor is None:
        return None
    if isinstance(valor, float) and valor.is_integer():
        return str(int(valor))
    if isinstance(valor, int):
        return str(valor)
    txt = limpio(valor)
    if not txt or txt in {"#N/A", "-", "--", "0"}:
        return None
    return txt


def piso_de_aula(codigo: str | None, rangos: list[tuple[int, int, str]]) -> str | None:
    """Deriva el piso del número de aula según los rangos de config.

    Cubre 106 de las 107 aulas en uso. 'TRADU' no matchea y se completa a mano.
    """
    if not codigo:
        return None
    m = re.match(r"^(\d+)", str(codigo))
    if not m:
        return None
    numero = int(m.group(1))
    for desde, hasta, etiqueta in rangos:
        if desde <= numero <= hasta:
            return etiqueta
    return None


RE_CODIGO = re.compile(rf"^\s*([A-Z0-9]{{2,4}})\s*(?:\([A-Z]+\))?\s*{RE_GUION.pattern}")


def codigo_materia(texto: object) -> str | None:
    """Saca el código del nombre de la materia.

    '131 - TEORÍA GENERAL DEL DERECHO'          -> '131'
    '78X (PRI) ‐ ACCIDENTES DE TRÁNSITO'        -> '78X'
    'Teorico de Epistemologia y Metodologia'    -> None (no tiene código)
    """
    txt = limpio(texto)
    if not txt:
        return None
    m = RE_CODIGO.match(txt.upper())
    return m.group(1) if m else None


def hora_a_texto(t: time) -> str:
    return f"{t.hour:02d}:{t.minute:02d}"


def texto_a_hora(txt: str) -> time:
    h, m = str(txt).split(":")[:2]
    return time(int(h), int(m))
