# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [No publicado]

### Pendiente
- Etapa 1: asignación de aulas por franja, mensajes de WhatsApp, export a la planilla.
- Etapa 2: enciclopedia de dudas.
- Etapa 3: control de carteleras y puntos fijos.

---

## [0.1.0] — Etapa 0: núcleo, importadores y padrón

### Agregado

**Núcleo**
- Base SQLite en un solo archivo (`datos/militancia.db`) con migraciones versionadas.
- Configuración separada del código en `config/criterios.toml` y `config/franjas.toml`:
  materias prioritarias, tope de aulas por franja, orden de reparto, modalidades,
  responsables de turno, franjas horarias y regla de pisos.
- Registro de módulos por descubrimiento: agregar un módulo no requiere tocar la app.
- Interfaz web local (FastAPI + Jinja2), sin dependencias de red ni build.
- `./levantar.sh`: entorno, dependencias, importación y navegador en un comando.

**Importador de la planilla de aulas**
- Recalcula la columna `Aula`, que en el archivo es un `VLOOKUP` cacheado y
  desactualizado. Recupera **461 comisiones** que figuraban como `#N/A`, de las
  cuales 459 son de CPO (el 66% de esa hoja).
- Detecta la fila del encabezado por contenido: no es la misma en todas las hojas.
- Normaliza los nombres de columna que varían (`Materia`/`Actividad`,
  `Día`/`Dia realizado`).
- Parsea `Horario` a tramos (día, inicio, fin) cubriendo las dos variantes de
  guión que usan las hojas (`-` U+002D y `‐` U+2010) y el formato suelto de
  PROFESORADO (`"Lunes de 13:00 a 14:30"`). Cobertura: 100% de las filas.
- Marca comisiones prioritarias por código de materia y filtra por modalidad.
- Las comisiones presenciales sin aula quedan listadas aparte, no se descartan.

**Importador del padrón**
- Arma el padrón cruzando `Apodos` (93), `Nuevos Horarios - 2026` (94) y
  `Vacaciones`, que no son la misma lista.
- Soporta varios apodos por persona, pertenencia simultánea a JUP y NEXO, y refuerzos.
- Parsea 83 formatos distintos de disponibilidad, incluidas las celdas con dos
  rangos (`15:30 a 17 y 18:30 a 20`).
- Detecta posibles duplicados por nombre parecido y los reporta **sin fusionarlos**.

**Importador de la grilla de presencia**
- Ubica cada columna por nombre dentro del bloque de su día, porque los bloques
  no tienen las mismas columnas: Lunes y Martes traen 7, Miércoles y Jueves 8
  (con `OBSERVACIONES`) y Viernes sólo 5 (sin `REFUERZOS` ni `CURSAN`).
- Resuelve apodo → persona por coincidencia exacta, sin espacios, por prefijo y
  por nombre de pila.

**Reconciliación de apodos**
- Los apodos que no resuelven de forma única quedan en una cola con su cantidad
  de menciones y en qué días y columnas aparecen. **El sistema nunca adivina.**
- Pantalla con sugerencias ordenadas por parecido, alta de persona nueva en un
  toque, e ignorar.
- Los apodos ignorados no vuelven a preguntarse al reimportar.
- Botón para reaplicar la grilla y que las menciones recién resueltas cuenten.

**Aulas y pisos**
- Deriva el piso del número de aula por regla configurable. Cubre 106 de las 107
  aulas en uso; `TRADU` es la única que se carga a mano.
- `datos/aulas.csv` se genera solo y es editable; lo editado a mano no se pisa.

**Informe de importación**
- Cada corrida registra conteos por hoja e incidencias clasificadas en error,
  aviso e info. Nada falla en silencio.

### Notas
- La base **no guarda teléfonos**: los tiene cada liberado en su celular.
- Sólo se importan las pestañas visibles de las planillas.
- Las comisiones `Remota` (145) quedan fuera: no tienen aula física.
