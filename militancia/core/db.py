"""Acceso a SQLite y migraciones.

Todo vive en un solo archivo (datos/militancia.db) para que respaldar sea
copiar un archivo, como pediste.

Para agregar una tabla desde un módulo nuevo: sumá un script al final de
MIGRACIONES. Nunca edites una migración ya aplicada.
"""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from . import config

MIGRACIONES: list[tuple[str, str]] = [
    (
        "0001_nucleo",
        """
        -- ---------------- Padrón ----------------
        CREATE TABLE persona (
            id              INTEGER PRIMARY KEY,
            nombre_completo TEXT    NOT NULL,
            nombre_canon    TEXT    NOT NULL UNIQUE,
            -- Opcional y hoy vacío a propósito: los teléfonos los tiene cada
            -- liberado en su celular, así que la base no los guarda.
            telefono        TEXT,
            area            TEXT,
            rol             TEXT,
            activo          INTEGER NOT NULL DEFAULT 1,
            notas           TEXT,
            creado_en       TEXT    NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE apodo (
            id           INTEGER PRIMARY KEY,
            persona_id   INTEGER NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
            apodo        TEXT    NOT NULL,
            apodo_canon  TEXT    NOT NULL,
            -- Sin espacios ni puntos: hace que 'Eze C' == 'EzeC' == 'Ezec'.
            apodo_apretado TEXT  NOT NULL,
            principal    INTEGER NOT NULL DEFAULT 0,
            fuente       TEXT
        );
        CREATE INDEX ix_apodo_canon    ON apodo(apodo_canon);
        CREATE INDEX ix_apodo_apretado ON apodo(apodo_apretado);
        CREATE UNIQUE INDEX ux_apodo_persona ON apodo(persona_id, apodo_canon);

        -- Una persona puede estar en las dos orgas a la vez, o ser refuerzo.
        CREATE TABLE pertenencia (
            persona_id INTEGER NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
            orga       TEXT    NOT NULL CHECK (orga IN ('JUP','NEXO','REFUERZO')),
            PRIMARY KEY (persona_id, orga)
        );

        CREATE TABLE disponibilidad (
            id             INTEGER PRIMARY KEY,
            persona_id     INTEGER NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
            dia            TEXT    NOT NULL,
            tipo           TEXT    NOT NULL CHECK (tipo IN ('trabajo','cursada')),
            hora_inicio    TEXT    NOT NULL,
            hora_fin       TEXT    NOT NULL,
            texto_original TEXT
        );
        CREATE INDEX ix_disp_persona ON disponibilidad(persona_id, dia);

        CREATE TABLE vacaciones (
            id             INTEGER PRIMARY KEY,
            persona_id     INTEGER NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
            desde          TEXT,
            hasta          TEXT,
            intensivo      TEXT,
            texto_original TEXT
        );

        -- ---------------- Aulas y comisiones ----------------
        CREATE TABLE aula (
            codigo     TEXT PRIMARY KEY,
            piso       TEXT,
            referencia TEXT,
            -- 'regla' = derivado del número; 'csv' = editado a mano.
            origen     TEXT NOT NULL DEFAULT 'regla'
        );

        CREATE TABLE comision (
            id              INTEGER PRIMARY KEY,
            hoja            TEXT    NOT NULL,
            fila_origen     INTEGER NOT NULL,
            periodo_lectivo TEXT,
            codigo_materia  TEXT,
            materia         TEXT,
            comision        TEXT,
            modalidad       TEXT,
            docente         TEXT,
            aula_codigo     TEXT REFERENCES aula(codigo),
            -- Cómo se consiguió el aula: 'planilla' (valor literal),
            -- 'recalculado' (VLOOKUP rehecho porque decía #N/A), 'ninguna'.
            aula_origen     TEXT,
            horario_texto   TEXT,
            prioritaria     INTEGER NOT NULL DEFAULT 0,
            se_recorre      INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX ix_comision_aula ON comision(aula_codigo);
        CREATE UNIQUE INDEX ux_comision_hoja_fila ON comision(hoja, fila_origen);

        CREATE TABLE tramo (
            id          INTEGER PRIMARY KEY,
            comision_id INTEGER NOT NULL REFERENCES comision(id) ON DELETE CASCADE,
            dia         TEXT    NOT NULL,
            hora_inicio TEXT    NOT NULL,
            hora_fin    TEXT    NOT NULL,
            -- 0 si cae fuera de las franjas de referencia (21:30, sábados...).
            en_franja   INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX ix_tramo_dia_hora ON tramo(dia, hora_inicio);

        -- ---------------- Grilla de presencia ----------------
        CREATE TABLE presencia (
            id         INTEGER PRIMARY KEY,
            dia        TEXT    NOT NULL,
            franja     TEXT    NOT NULL,
            persona_id INTEGER NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
            orga       TEXT,
            estado     TEXT    NOT NULL CHECK (estado IN ('presente','cursa')),
            UNIQUE (dia, franja, persona_id, estado)
        );
        CREATE INDEX ix_presencia_dia ON presencia(dia, franja);

        -- ---------------- Reconciliación de apodos ----------------
        -- Todo apodo de la grilla que no resuelve solo cae acá. Nada se adivina.
        CREATE TABLE token_pendiente (
            id             INTEGER PRIMARY KEY,
            token          TEXT    NOT NULL UNIQUE,
            token_canon    TEXT    NOT NULL,
            tipo           TEXT    NOT NULL CHECK (tipo IN ('ambiguo','desconocido')),
            ocurrencias    INTEGER NOT NULL DEFAULT 0,
            contexto       TEXT,
            candidatos     TEXT,
            estado         TEXT    NOT NULL DEFAULT 'pendiente'
                           CHECK (estado IN ('pendiente','resuelto','ignorado')),
            persona_id     INTEGER REFERENCES persona(id) ON DELETE SET NULL
        );

        -- ---------------- Trazabilidad de importaciones ----------------
        CREATE TABLE importacion (
            id      INTEGER PRIMARY KEY,
            archivo TEXT NOT NULL,
            sha256  TEXT,
            cuando  TEXT NOT NULL DEFAULT (datetime('now')),
            resumen TEXT
        );

        -- Nada falla en silencio: cada fila descartada o rara deja registro.
        CREATE TABLE incidencia (
            id             INTEGER PRIMARY KEY,
            importacion_id INTEGER REFERENCES importacion(id) ON DELETE CASCADE,
            nivel          TEXT NOT NULL CHECK (nivel IN ('info','aviso','error')),
            tipo           TEXT NOT NULL,
            hoja           TEXT,
            fila           INTEGER,
            detalle        TEXT
        );
        CREATE INDEX ix_incidencia_imp ON incidencia(importacion_id, nivel);
        """,
    ),
]


def conectar(ruta: Path | None = None) -> sqlite3.Connection:
    ruta = ruta or config.RUTA_DB
    ruta.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(ruta)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    return con


def migrar(con: sqlite3.Connection) -> list[str]:
    """Aplica las migraciones que falten. Devuelve las que aplicó."""
    con.execute(
        "CREATE TABLE IF NOT EXISTS migracion ("
        " nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL DEFAULT (datetime('now')))"
    )
    ya = {r["nombre"] for r in con.execute("SELECT nombre FROM migracion")}
    aplicadas = []
    for nombre, script in MIGRACIONES:
        if nombre in ya:
            continue
        con.executescript(script)
        con.execute("INSERT INTO migracion (nombre) VALUES (?)", (nombre,))
        aplicadas.append(nombre)
    con.commit()
    return aplicadas


@contextmanager
def sesion(ruta: Path | None = None) -> Iterator[sqlite3.Connection]:
    con = conectar(ruta)
    try:
        migrar(con)
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()
