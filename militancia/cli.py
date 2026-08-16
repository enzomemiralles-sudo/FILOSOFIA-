"""Línea de comandos: importar planillas y levantar el servidor."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .core import config, db
from .importadores import aulas, aulas_csv, grilla, padron
from .importadores.comun import Informe

ARCHIVO_AULAS = "AULAS_SEGUNDO_CUATRI_.xlsx"
ARCHIVO_ORGA = "NUEVA_COLUMNA_ORGANIZACION_NEXO_JUP.xlsx"

VERDE, AMARILLO, ROJO, GRIS, FIN = "\033[32m", "\033[33m", "\033[31m", "\033[90m", "\033[0m"


def _mostrar(informe: Informe, detallado: bool = False) -> None:
    print(f"\n{'=' * 72}\n  {informe.archivo}\n{'=' * 72}")

    if informe.detalle_hojas:
        for hoja, datos in informe.detalle_hojas.items():
            partes = ", ".join(f"{k}={v}" for k, v in datos.items() if v)
            print(f"  {GRIS}{hoja:<16}{FIN} {partes}")

    if informe.conteos:
        print()
        for clave, valor in sorted(informe.conteos.items()):
            print(f"  {clave.replace('_', ' '):<34} {valor:>7}")

    errores, avisos = informe.errores, informe.avisos
    print()
    if errores:
        print(f"  {ROJO}errores: {len(errores)}{FIN}")
        for i in errores[:10]:
            print(f"    {ROJO}·{FIN} [{i.tipo}] {i.hoja or ''} {i.detalle or ''}")
    if avisos:
        print(f"  {AMARILLO}avisos: {len(avisos)}{FIN}")
        porTipo: dict[str, list] = {}
        for i in avisos:
            porTipo.setdefault(i.tipo, []).append(i)
        for tipo, items in sorted(porTipo.items(), key=lambda x: -len(x[1])):
            print(f"    {AMARILLO}·{FIN} {tipo}: {len(items)}")
            if detallado:
                for i in items[:8]:
                    ubic = f"{i.hoja or ''}:{i.fila or ''}".strip(":")
                    print(f"        {GRIS}{ubic}{FIN} {i.detalle or ''}")
    if not errores and not avisos:
        print(f"  {VERDE}sin errores ni avisos{FIN}")


def comando_importar(args: argparse.Namespace) -> int:
    carpeta = Path(args.carpeta) if args.carpeta else config.DIR_DATOS
    ruta_aulas = carpeta / ARCHIVO_AULAS
    ruta_orga = carpeta / ARCHIVO_ORGA

    faltan = [str(r) for r in (ruta_aulas, ruta_orga) if not r.exists()]
    if faltan:
        print(f"{ROJO}No encuentro:{FIN}")
        for f in faltan:
            print(f"  · {f}")
        print("\nCopiá las dos planillas a datos/ y volvé a correr.")
        return 1

    with db.sesion() as con:
        # El padrón va primero: la grilla necesita los apodos para resolver.
        informes = [
            padron.importar(ruta_orga, con),
            aulas.importar(ruta_aulas, con),
            grilla.importar(ruta_orga, con),
        ]
        for inf in informes:
            inf.guardar(con)
            _mostrar(inf, detallado=args.detallado)

        ruta_csv, cuantas = aulas_csv.exportar(con)
        print(f"\n{VERDE}aulas.csv{FIN} generado con {cuantas} aulas -> {ruta_csv}")
        print(f"{GRIS}Editalo para corregir pisos o agregar referencias.{FIN}")

        pendientes = con.execute(
            "SELECT COUNT(*) n FROM token_pendiente WHERE estado = 'pendiente'"
        ).fetchone()["n"]
        if pendientes:
            print(
                f"\n{AMARILLO}Quedan {pendientes} apodos sin resolver.{FIN}"
                f" Resolvelos en la interfaz: /padron/apodos"
            )
    return 0


def comando_aulas_csv(args: argparse.Namespace) -> int:
    with db.sesion() as con:
        res = aulas_csv.importar(con)
        print(f"aulas.csv: {res['leidas']} filas leídas, {res['actualizadas']} aplicadas.")
    return 0


def comando_servir(args: argparse.Namespace) -> int:
    import uvicorn

    uvicorn.run("militancia.web.app:app", host=args.host, port=args.puerto, reload=args.recargar)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="militancia", description="Sistema de militancia JUP/NEXO")
    sub = parser.add_subparsers(dest="comando", required=True)

    p_imp = sub.add_parser("importar", help="Importa las dos planillas a la base")
    p_imp.add_argument("--carpeta", help="Dónde están los .xlsx (por defecto datos/)")
    p_imp.add_argument("--detallado", action="store_true", help="Muestra cada aviso")
    p_imp.set_defaults(func=comando_importar)

    p_csv = sub.add_parser("aulas-csv", help="Aplica datos/aulas.csv editado a mano")
    p_csv.set_defaults(func=comando_aulas_csv)

    p_srv = sub.add_parser("servir", help="Levanta la interfaz web")
    p_srv.add_argument("--host", default="127.0.0.1")
    p_srv.add_argument("--puerto", type=int, default=8000)
    p_srv.add_argument("--recargar", action="store_true")
    p_srv.set_defaults(func=comando_servir)

    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
