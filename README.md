# Biblioteca de filosofía

Registro de lecturas y cuaderno de notas. Dos cosas en un solo lugar:

- **Seguimiento**: qué estás leyendo, por qué página vas, cuánto leíste cada día,
  con qué ritmo y cuándo vas a terminar.
- **Notas**: resúmenes y apuntes por lección, citas textuales con su página, y un
  índice de conceptos que cruza todos los libros.

## Dos maneras de usarlo

**En tu computadora** — la versión completa, con los datos versionados en git:

```bash
./filo
```

Abre <http://localhost:4321>. No hay nada que instalar: sólo [Node](https://nodejs.org).
En Windows, `node filo`.

**Publicada** — se abre con un link desde cualquier dispositivo, sin instalar nada:

```bash
node construir-artefacto.js
```

Genera `web/biblioteca.html`, una sola página con todo adentro. Comparte el mismo
CSS y el mismo JS que la versión de escritorio; lo único distinto es dónde guarda
—en el navegador, no en el repo— y que sigue el tema del lector en vez de tener
interruptor propio.

Ojo con lo que eso implica: **las notas quedan en el navegador de cada dispositivo**
y no se sincronizan solas. El puente entre las dos versiones es el archivo JSON, en
*Ajustes* → «Descargar mis notas» / «Cargar desde un archivo».

## Los tres niveles de nota

```
Libro          ficha, progreso, balance final
 └─ Lección    resumen + apuntes de cada capítulo
     └─ Cita   lo textual, con página
Concepto       ficha por idea, transversal a todos los libros
```

Los conceptos viven aparte a propósito. *Sustancia* aparece en Aristóteles y en
Descartes: la ficha es una sola y ahí se ve cómo cada uno la usa.

## Cómo se trabaja

**Cargar un libro nuevo.** Botón «＋ Libro», o `./filo libro`.

**Cargar el índice.** Dentro del libro, pestaña *Lecciones* → «Importar índice».
Pegás el índice de tu edición, una lección por línea, y se crean todas de una vez.
Entiende estos formatos y les detecta la página:

```
Lección I. El tema de la filosofía ..... 9
Lección VI — El realismo de las ideas de Platón
10. El sistema de Descartes (145-162)
Un título suelto sin número
```

Si una lección sólo trae página de inicio, el final se completa con la lección
siguiente. Si el libro no tenía total de páginas, lo deduce de la última.

**Registrar una sesión.** Tecla `S` en cualquier parte de la app, o `./filo sesion`.
Fecha, desde qué página hasta cuál, minutos y un comentario. De ahí salen la racha,
el ritmo y la estimación de término. La página actual del libro se actualiza sola.

**Tomar apuntes.** Clic sobre cualquier bloque de texto y escribís. Se guarda solo.
Acepta Markdown básico: `**negrita**`, `*cursiva*`, `# títulos`, listas, `> citas`.

**Fichar un concepto.** Escribí `[[epojé]]` en cualquier apunte. Al hacer clic, si el
concepto existe te lleva a su ficha; si no, te la crea. En la ficha de cada concepto
vas a ver todas las lecciones donde lo mencionaste.

**Cerrar un libro.** Cuando la página actual llega al total, te ofrece marcarlo como
terminado y te lleva al *Balance*: valoración, dificultad, qué te llevaste y qué leer
después.

## Atajos

| | |
|---|---|
| `Ctrl`/`⌘` + `K` | buscar en títulos, apuntes, citas y conceptos |
| `S` | nueva sesión |
| `N` | nuevo libro |
| `Esc` | cerrar |

## Línea de comandos

```
./filo              abre la aplicación web
./filo sesion       registra una sesión sin salir de la terminal
./filo libro        da de alta un libro
./filo estado       resumen rápido: qué leés, progreso, racha
./filo exportar     vuelca todo a Markdown en exportado/
./filo respaldo     copia de seguridad manual
```

## Dónde viven los datos

Todo en **`datos/biblioteca.json`**, versionado en este repositorio. Un archivo, sin
base de datos ni servicios: si algún día no querés más esta app, tus notas siguen
siendo un archivo de texto que se lee con cualquier cosa.

- El servidor guarda una copia en `datos/respaldos/` antes de cada escritura
  (las últimas 30).
- `./filo exportar` genera `exportado/` con todo en Markdown legible —una carpeta
  por libro, un archivo por lección, las citas aparte y una ficha por concepto—,
  listo para abrir en Obsidian o llevarte a cualquier lado.
- Ninguna de esas dos carpetas se versiona; se regeneran solas.

Para no perder nada entre computadoras, commiteá `datos/biblioteca.json` cuando
termines de anotar.

## Estructura

```
filo                    línea de comandos
servidor.js             servidor local + API sobre el JSON
lib/datos.js            lectura y escritura atómica del archivo
app/                    la aplicación web (HTML, CSS, JS; sin dependencias)
construir-artefacto.js  arma la versión publicable de una sola página
web/                    la página generada
datos/                  biblioteca.json y sus respaldos
```

Las dos versiones comparten `app/estilos.css` y `app/app.js`. El almacenamiento es
intercambiable: `window.Almacen` lo define cada página antes de cargar el JS, contra
el servidor local o contra el navegador. Tocá el código una vez y sirve para las dos.
