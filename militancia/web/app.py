"""Interfaz web. Corre en localhost, sin salir a internet."""

from __future__ import annotations

import json
import sqlite3
from difflib import SequenceMatcher
from pathlib import Path

from fastapi import FastAPI, Form, Request
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from ..core import config, db
from ..core.registro import descubrir
from ..core.texto import apretado, canon

AQUI = Path(__file__).resolve().parent
plantillas = Jinja2Templates(directory=str(AQUI / "templates"))

app = FastAPI(title="Militancia JUP / NEXO", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=str(AQUI / "static")), name="static")

MODULOS = descubrir()
for m in MODULOS:
    app.include_router(m.router)


def conexion() -> sqlite3.Connection:
    con = db.conectar()
    db.migrar(con)
    return con


@app.middleware("http")
async def _menu_en_contexto(request: Request, call_next):
    request.state.modulos = MODULOS
    return await call_next(request)


def render(request: Request, plantilla: str, **ctx):
    return plantillas.TemplateResponse(
        request, plantilla, {"modulos": MODULOS, "titulo_app": "Militancia JUP / NEXO", **ctx}
    )


# --------------------------------------------------------------------------
# Inicio: estado del sistema
# --------------------------------------------------------------------------


@app.get("/")
def inicio(request: Request):
    con = conexion()
    try:
        uno = lambda sql: con.execute(sql).fetchone()[0]  # noqa: E731
        estado = {
            "personas": uno("SELECT COUNT(*) FROM persona"),
            "apodos": uno("SELECT COUNT(*) FROM apodo"),
            "comisiones": uno("SELECT COUNT(*) FROM comision"),
            "se_recorren": uno("SELECT COUNT(*) FROM comision WHERE se_recorre=1"),
            "prioritarias": uno(
                "SELECT COUNT(*) FROM comision WHERE se_recorre=1 AND prioritaria=1"
            ),
            "huerfanas": uno(
                "SELECT COUNT(*) FROM comision WHERE se_recorre=1 AND aula_codigo IS NULL"
            ),
            "aulas": uno("SELECT COUNT(*) FROM aula"),
            "aulas_sin_piso": uno("SELECT COUNT(*) FROM aula WHERE piso IS NULL"),
            "tramos": uno("SELECT COUNT(*) FROM tramo"),
            "presencias": uno("SELECT COUNT(*) FROM presencia"),
            "pendientes": uno("SELECT COUNT(*) FROM token_pendiente WHERE estado='pendiente'"),
        }
        ultima = con.execute(
            "SELECT id, archivo, cuando FROM importacion ORDER BY id DESC LIMIT 3"
        ).fetchall()
        return render(request, "inicio.html", estado=estado, importaciones=ultima)
    finally:
        con.close()


# --------------------------------------------------------------------------
# Informe de importación
# --------------------------------------------------------------------------


@app.get("/importaciones")
def importaciones(request: Request):
    con = conexion()
    try:
        filas = con.execute(
            "SELECT i.id, i.archivo, i.cuando, i.resumen,"
            " (SELECT COUNT(*) FROM incidencia c WHERE c.importacion_id=i.id AND c.nivel='error') errores,"
            " (SELECT COUNT(*) FROM incidencia c WHERE c.importacion_id=i.id AND c.nivel='aviso') avisos"
            " FROM importacion i ORDER BY i.id DESC"
        ).fetchall()
        importaciones = [
            {**dict(f), "resumen": json.loads(f["resumen"] or "{}")} for f in filas
        ]
        return render(request, "importaciones.html", importaciones=importaciones)
    finally:
        con.close()


@app.get("/importaciones/{imp_id}")
def importacion_detalle(request: Request, imp_id: int):
    con = conexion()
    try:
        cab = con.execute("SELECT * FROM importacion WHERE id=?", (imp_id,)).fetchone()
        if cab is None:
            return RedirectResponse("/importaciones", status_code=303)
        incidencias = con.execute(
            "SELECT nivel, tipo, hoja, fila, detalle FROM incidencia WHERE importacion_id=?"
            " ORDER BY CASE nivel WHEN 'error' THEN 0 WHEN 'aviso' THEN 1 ELSE 2 END, tipo, fila",
            (imp_id,),
        ).fetchall()
        agrupadas: dict[tuple[str, str], list] = {}
        for i in incidencias:
            agrupadas.setdefault((i["nivel"], i["tipo"]), []).append(i)
        return render(
            request,
            "importacion_detalle.html",
            cab=cab,
            resumen=json.loads(cab["resumen"] or "{}"),
            agrupadas=agrupadas,
        )
    finally:
        con.close()


# --------------------------------------------------------------------------
# Padrón
# --------------------------------------------------------------------------


@app.get("/padron")
def padron(request: Request, q: str = ""):
    con = conexion()
    try:
        sql = (
            "SELECT p.id, p.nombre_completo, p.area, p.activo,"
            " (SELECT GROUP_CONCAT(a.apodo, ', ') FROM apodo a WHERE a.persona_id=p.id) apodos,"
            " (SELECT GROUP_CONCAT(t.orga, '+') FROM pertenencia t WHERE t.persona_id=p.id) orgas,"
            " (SELECT COUNT(*) FROM disponibilidad d WHERE d.persona_id=p.id) franjas"
            " FROM persona p"
        )
        params: tuple = ()
        if q:
            sql += (
                " WHERE p.nombre_canon LIKE ? OR EXISTS"
                " (SELECT 1 FROM apodo a WHERE a.persona_id=p.id AND a.apodo_canon LIKE ?)"
            )
            params = (f"%{canon(q)}%", f"%{canon(q)}%")
        sql += " ORDER BY p.nombre_completo"
        return render(request, "padron.html", personas=con.execute(sql, params).fetchall(), q=q)
    finally:
        con.close()


@app.post("/padron/{persona_id}")
def padron_editar(
    persona_id: int,
    nombre_completo: str = Form(...),
    apodos: str = Form(""),
    orgas: list[str] = Form([]),
    area: str = Form(""),
    activo: str = Form(""),
):
    con = conexion()
    try:
        con.execute(
            "UPDATE persona SET nombre_completo=?, nombre_canon=?, area=?, activo=? WHERE id=?",
            (nombre_completo.strip(), canon(nombre_completo), area.strip() or None,
             1 if activo else 0, persona_id),
        )
        con.execute("DELETE FROM apodo WHERE persona_id=?", (persona_id,))
        for i, bruto in enumerate(a.strip() for a in apodos.split(",")):
            if bruto:
                con.execute(
                    "INSERT INTO apodo (persona_id, apodo, apodo_canon, apodo_apretado, principal,"
                    " fuente) VALUES (?,?,?,?,?,'manual')"
                    " ON CONFLICT(persona_id, apodo_canon) DO NOTHING",
                    (persona_id, bruto, canon(bruto), apretado(bruto), int(i == 0)),
                )
        con.execute("DELETE FROM pertenencia WHERE persona_id=?", (persona_id,))
        for orga in orgas:
            if orga in {"JUP", "NEXO", "REFUERZO"}:
                con.execute(
                    "INSERT INTO pertenencia (persona_id, orga) VALUES (?,?)", (persona_id, orga)
                )
        con.commit()
    finally:
        con.close()
    return RedirectResponse("/padron", status_code=303)


# --------------------------------------------------------------------------
# Reconciliación de apodos: la pantalla que evita que el sistema adivine
# --------------------------------------------------------------------------


def _sugerencias(con: sqlite3.Connection, token: str, cuantas: int = 6) -> list[dict]:
    """Personas parecidas al apodo, ordenadas por qué tan parecidas son."""
    objetivo, objetivo_ap = canon(token), apretado(token)
    puntajes: dict[int, tuple[float, str, str]] = {}
    for f in con.execute(
        "SELECT p.id, p.nombre_completo, a.apodo FROM persona p"
        " LEFT JOIN apodo a ON a.persona_id = p.id"
    ):
        candidatos = [c for c in (f["apodo"], f["nombre_completo"]) if c]
        for cand in candidatos:
            ratio = max(
                SequenceMatcher(None, objetivo, canon(cand)).ratio(),
                SequenceMatcher(None, objetivo_ap, apretado(cand)).ratio(),
            )
            # Empezar igual pesa: 'Agus Rebe' contra 'Agus Reb'.
            if canon(cand).startswith(objetivo[:3]) or objetivo.startswith(canon(cand)[:3]):
                ratio += 0.15
            previo = puntajes.get(f["id"])
            if previo is None or ratio > previo[0]:
                puntajes[f["id"]] = (ratio, f["nombre_completo"], f["apodo"] or "")
    ordenadas = sorted(puntajes.items(), key=lambda kv: -kv[1][0])[:cuantas]
    return [
        {"id": pid, "nombre": nombre, "apodo": apodo, "puntaje": round(min(r, 1.0), 2)}
        for pid, (r, nombre, apodo) in ordenadas
    ]


@app.post("/padron/apodos/reaplicar")
def apodos_reaplicar():
    """Vuelve a leer la grilla con los apodos ya resueltos.

    Resolver un apodo carga el alias en el padrón, pero las presencias de la
    grilla se calcularon antes: hay que releerla para que esas menciones
    cuenten. Es lo mismo que correr `python -m militancia importar`.
    """
    from ..importadores import grilla as importador_grilla

    ruta = config.DIR_DATOS / "NUEVA_COLUMNA_ORGANIZACION_NEXO_JUP.xlsx"
    if ruta.exists():
        con = conexion()
        try:
            informe = importador_grilla.importar(ruta, con)
            informe.guardar(con)
            con.commit()
        finally:
            con.close()
    return RedirectResponse("/padron/apodos", status_code=303)


@app.get("/padron/apodos")
def apodos_pendientes(request: Request, mostrar: str = "pendiente"):
    con = conexion()
    try:
        filas = con.execute(
            "SELECT * FROM token_pendiente WHERE (? = 'todos' OR estado = ?)"
            " ORDER BY CASE estado WHEN 'pendiente' THEN 0 ELSE 1 END, ocurrencias DESC",
            (mostrar, mostrar),
        ).fetchall()
        items = []
        for f in filas:
            candidatos = json.loads(f["candidatos"] or "[]")
            items.append(
                {
                    **dict(f),
                    "candidatos": candidatos,
                    "sugerencias": _sugerencias(con, f["token"]) if not candidatos else [],
                }
            )
        return render(request, "apodos.html", items=items, mostrar=mostrar)
    finally:
        con.close()


@app.post("/padron/apodos/{token_id}")
def apodo_resolver(token_id: int, accion: str = Form(...), persona_id: str = Form("")):
    con = conexion()
    try:
        tok = con.execute("SELECT * FROM token_pendiente WHERE id=?", (token_id,)).fetchone()
        if tok is None:
            return RedirectResponse("/padron/apodos", status_code=303)

        if accion == "ignorar":
            con.execute("UPDATE token_pendiente SET estado='ignorado' WHERE id=?", (token_id,))

        elif accion == "nueva":
            cur = con.execute(
                "INSERT INTO persona (nombre_completo, nombre_canon) VALUES (?,?)"
                " ON CONFLICT(nombre_canon) DO NOTHING",
                (tok["token"], canon(tok["token"])),
            )
            pid = cur.lastrowid or con.execute(
                "SELECT id FROM persona WHERE nombre_canon=?", (canon(tok["token"]),)
            ).fetchone()["id"]
            _asignar(con, token_id, int(pid), tok["token"])

        elif accion == "asignar" and persona_id:
            _asignar(con, token_id, int(persona_id), tok["token"])

        con.commit()
    finally:
        con.close()
    return RedirectResponse("/padron/apodos", status_code=303)


def _asignar(con: sqlite3.Connection, token_id: int, persona_id: int, token: str) -> None:
    """Suma el apodo a la persona y da por resuelto el pendiente."""
    con.execute(
        "INSERT INTO apodo (persona_id, apodo, apodo_canon, apodo_apretado, fuente)"
        " VALUES (?,?,?,?,'reconciliado') ON CONFLICT(persona_id, apodo_canon) DO NOTHING",
        (persona_id, token, canon(token), apretado(token)),
    )
    con.execute(
        "UPDATE token_pendiente SET estado='resuelto', persona_id=? WHERE id=?",
        (persona_id, token_id),
    )


# --------------------------------------------------------------------------
# Aulas
# --------------------------------------------------------------------------


@app.get("/aulas")
def aulas(request: Request):
    con = conexion()
    try:
        filas = con.execute(
            "SELECT a.codigo, a.piso, a.referencia, a.origen,"
            " (SELECT COUNT(*) FROM comision c WHERE c.aula_codigo=a.codigo AND c.se_recorre=1) comisiones"
            " FROM aula a ORDER BY"
            " CASE WHEN a.piso IS NULL THEN 1 ELSE 0 END, a.piso,"
            " CAST(CASE WHEN a.codigo GLOB '[0-9]*' THEN a.codigo ELSE '999999' END AS INTEGER)"
        ).fetchall()
        huerfanas = con.execute(
            "SELECT hoja, comision, materia, modalidad, horario_texto FROM comision"
            " WHERE se_recorre=1 AND aula_codigo IS NULL ORDER BY hoja, comision"
        ).fetchall()
        return render(request, "aulas.html", aulas=filas, huerfanas=huerfanas,
                      ruta_csv=config.RUTA_AULAS_CSV)
    finally:
        con.close()


@app.post("/aulas/{codigo}")
def aula_editar(codigo: str, piso: str = Form(""), referencia: str = Form("")):
    con = conexion()
    try:
        con.execute(
            "UPDATE aula SET piso=?, referencia=?, origen='csv' WHERE codigo=?",
            (piso.strip() or None, referencia.strip() or None, codigo),
        )
        con.commit()
    finally:
        con.close()
    return RedirectResponse("/aulas", status_code=303)
