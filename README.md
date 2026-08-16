# Sistema de militancia — JUP y NEXO

Herramienta para los liberados de la mesa en la Facultad de Derecho (UBA).
Corre **local**, sin servidor y sin internet para funcionar. Reemplaza el cruce
a mano de dos planillas de Excel más el aviso por WhatsApp uno por uno.

Sirve a las dos organizaciones con datos separados, y el modelo soporta
compañeros que están en las dos a la vez y refuerzos que no son de ninguna.

---

## Cómo levantarlo

```bash
./levantar.sh
```

Eso crea el entorno virtual, instala las dependencias, importa las planillas si
la base todavía no existe y abre `http://127.0.0.1:8000` en el navegador.

Antes de la primera corrida, copiá las dos planillas a `datos/`:

```
datos/AULAS_SEGUNDO_CUATRI_.xlsx
datos/NUEVA_COLUMNA_ORGANIZACION_NEXO_JUP.xlsx
```

Otras opciones:

```bash
./levantar.sh --importar     # fuerza reimportar las planillas
./levantar.sh --sin-abrir    # no abre el navegador
PUERTO=9000 ./levantar.sh    # otro puerto
```

Y por línea de comandos, sin servidor:

```bash
python -m militancia importar             # importa y muestra el informe
python -m militancia importar --detallado # además, cada aviso uno por uno
python -m militancia aulas-csv            # aplica datos/aulas.csv editado a mano
python -m militancia servir               # sólo levanta la web
```

---

## Qué hace hoy (Etapa 0)

- **Importa las dos planillas** resolviendo sus trampas (ver más abajo).
- **Arma el padrón** cruzando `Apodos`, `Nuevos Horarios - 2026` y `Vacaciones`.
- **Reconcilia apodos**: los que no resuelven solos quedan en una cola para que
  los resuelva una persona, con sugerencias ordenadas por parecido.
- **Deriva el piso de cada aula** por regla, y deja `datos/aulas.csv` editable.
- **Informe de importación**: qué entró, qué no y por qué. Nada falla en silencio.

Todavía **no** asigna aulas: eso es la Etapa 1.

---

## Los datos: qué tienen de complicado

Lo que el importador resuelve, para que no se pierda el conocimiento:

| Trampa | Dónde | Qué hace el importador |
|---|---|---|
| `Aula` es un `VLOOKUP` cacheado y desactualizado: 460 filas dicen `#N/A` pero sí resuelven (459 son de CPO, o sea el 66% de esa hoja) | planilla de aulas | Rehace la búsqueda contra la hoja `AULAS` en vez de creerle al valor guardado |
| La fila del encabezado cambia por hoja (1 en CPC, 2 en el resto) | planilla de aulas | La busca por contenido, no por número |
| `Materia` vs `Actividad`, `Día` vs `Dia realizado` | planilla de aulas | Normaliza los nombres de columna |
| `Horario` usa `-` (U+002D) en CPC y `‐` (U+2010) en CPO — se ven iguales | planilla de aulas | Parte por cualquier variante de guión |
| PROFESORADO usa otro formato: `"Lunes de 13:00 a 14:30"` | planilla de aulas | Un solo parser cubre los dos formatos |
| Los `max_row` están inflados (CPO dice 3.001 filas y tiene 696) | ambas | Detecta filas vacías de verdad |
| **Los bloques de día no tienen las mismas columnas**: Lunes y Martes 7, Miércoles y Jueves 8 (con `OBSERVACIONES`), Viernes sólo 5 | grilla | Ubica cada columna por nombre dentro del bloque de su día |
| Los apodos de la grilla no coinciden con la hoja `Apodos` | grilla | Lo que no resuelve único va a la cola de reconciliación |
| Nombres casi iguales que son la misma persona (`Iara Vallejo` / `Iara Vallejos`) | padrón | Los marca como posible duplicado; **no** los fusiona solo |
| Celdas de horario que Excel convirtió en fecha | padrón | Las registra como aviso en vez de perderlas |

Números de la última importación completa: **1.695 comisiones**, de las cuales
**1.549 se recorren** y **294 son prioritarias**; **107 aulas**; **3.111 tramos**
(comisión × día); **101 personas**.

---

## Configuración

Ninguna regla está en el código. Todo lo que la orga puede querer cambiar vive
en `config/`:

- **`config/criterios.toml`** — materias prioritarias, tope de aulas por franja,
  orden de reparto, modalidades que se recorren, responsables de turno.
- **`config/franjas.toml`** — franjas horarias, días que se cubren, y la regla
  que deriva el piso a partir del número de aula.

`datos/aulas.csv` se genera solo con la regla de pisos y queda editable. Lo que
edites a mano queda marcado y no lo pisa la regla al reimportar.

---

## Estructura

```
militancia/
  core/          config, base de datos, normalización de texto, registro de módulos
  importadores/  aulas, padrón, grilla, aulas.csv
  modulos/       un directorio por módulo (aulas, enciclopedia, carteleras…)
  web/           app FastAPI, plantillas y estilos
config/          criterios.toml, franjas.toml
datos/           planillas, militancia.db, aulas.csv   ← nada de esto se commitea
```

Todo el estado vive en **un solo archivo**: `datos/militancia.db`. Respaldar es
copiarlo.

---

## Cómo agregar un módulo

Los módulos se descubren solos: no hay que tocar la app.

1. Creá `militancia/modulos/<nombre>/` con un `__init__.py`.
2. Adentro, un `rutas.py` que exponga `router` y, opcionalmente, `MENU`:

```python
from fastapi import APIRouter

MENU = {"titulo": "Carteleras", "ruta": "/carteleras", "orden": 30}
router = APIRouter(prefix="/carteleras")

@router.get("")
def inicio():
    ...
```

3. Si necesitás tablas nuevas, agregá una migración al final de
   `MIGRACIONES` en `militancia/core/db.py`. **Nunca edites una migración ya
   aplicada**: se corren una sola vez y quedan registradas.

Al reiniciar, el módulo aparece en el menú.

---

## Datos y privacidad

Adentro hay nombres y apodos de compañeros. **Nada se sube a ningún lado.**

- `.gitignore` excluye `datos/`, cualquier `.xlsx`, la base, los respaldos y `.env`.
- **La base no guarda teléfonos**: los tiene cada liberado en su celular. El
  mensaje de WhatsApp se copia y se pega desde el propio teléfono.
- Las planillas se importan, nunca se editan.

---

## Estado

| Etapa | Qué | Estado |
|---|---|---|
| 0 | Núcleo, importadores, padrón, reconciliación | **listo** |
| 1 | Asignación de aulas | pendiente |
| 2 | Enciclopedia de dudas | pendiente |
| 3 | Control de carteleras | pendiente |

Los cambios de cada etapa están en [`CHANGELOG.md`](CHANGELOG.md).
