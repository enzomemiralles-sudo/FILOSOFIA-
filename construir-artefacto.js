#!/usr/bin/env node
'use strict';

/**
 * Arma la versión publicable: una sola página con todo adentro.
 *
 *   node construir-artefacto.js
 *
 * Reutiliza tal cual el CSS y el JS de app/. Lo único que cambia es
 * el almacenamiento (el navegador en vez del servidor) y el tema, que
 * publicada sigue el del lector en vez de tener interruptor propio.
 */

const fs = require('fs');
const path = require('path');

const RAIZ = __dirname;
const SALIDA = path.join(RAIZ, 'web', 'biblioteca.html');

const css = fs.readFileSync(path.join(RAIZ, 'app', 'estilos.css'), 'utf8');
const js = fs.readFileSync(path.join(RAIZ, 'app', 'app.js'), 'utf8');
const semilla = JSON.parse(fs.readFileSync(path.join(RAIZ, 'datos', 'biblioteca.json'), 'utf8'));

/* ── tema ────────────────────────────────────────────────────────────────────
   En el escritorio el tema oscuro se activa con [data-tema='oscuro'].
   Publicada, la página tiene que seguir al lector por dos vías: la preferencia
   del sistema y el interruptor de claude.ai, que estampa data-theme en la raíz
   y debe ganar en ambas direcciones. Reescribimos cada regla oscura a esas dos
   vías, en el orden que hace que el interruptor mande.                        */

const reglasOscuras = [];
const patron = /\[data-tema='oscuro'\]([^{]*)\{([^}]*)\}/g;
let coincidencia;
while ((coincidencia = patron.exec(css)) !== null) {
  reglasOscuras.push({ resto: coincidencia[1], cuerpo: coincidencia[2] });
}
if (!reglasOscuras.length) {
  console.error('  No encontré reglas de tema oscuro en estilos.css. Abortando.');
  process.exit(1);
}

const cssTema = `
/* ── tema del lector (generado por construir-artefacto.js) ───────────────── */

@media (prefers-color-scheme: dark) {
${reglasOscuras
  .map((r) => `  :root:not([data-theme='light'])${r.resto.trimEnd()} {${r.cuerpo}  }`)
  .join('\n')}
}

${reglasOscuras.map((r) => `:root[data-theme='dark']${r.resto.trimEnd()} {${r.cuerpo}}`).join('\n')}
`;

/* ── almacenamiento ─────────────────────────────────────────────────────── */

const adaptador = `
window.TEMA_PLATAFORMA = true;
window.MODO_ALOJADO = true;

var SEMILLA = ${JSON.stringify(semilla, null, 2)};
var CLAVE = 'biblioteca-filosofia-v1';
var respaldoEnMemoria = null;

function leerCrudo() {
  try {
    return localStorage.getItem(CLAVE);
  } catch (err) {
    // Algunos navegadores bloquean el almacenamiento dentro de un marco.
    return respaldoEnMemoria;
  }
}

function escribirCrudo(valor) {
  try {
    localStorage.setItem(CLAVE, valor);
    respaldoEnMemoria = valor;
  } catch (err) {
    respaldoEnMemoria = valor;
    if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
      throw new Error('el navegador se quedó sin espacio; descargá tus notas desde Ajustes');
    }
    throw new Error('este navegador no deja guardar; descargá tus notas desde Ajustes');
  }
}

window.Almacen = {
  cargar: function () {
    var crudo = leerCrudo();
    if (crudo) {
      try {
        return Promise.resolve(JSON.parse(crudo));
      } catch (err) {
        // Preferimos empezar de nuevo antes que romper con datos ilegibles.
      }
    }
    return Promise.resolve(JSON.parse(JSON.stringify(SEMILLA)));
  },
  guardar: function (datos) {
    escribirCrudo(JSON.stringify(datos));
    return Promise.resolve({ rev: datos.rev });
  },
};
`;

/* ── página ─────────────────────────────────────────────────────────────── */

const pagina = `<title>Biblioteca de filosofía</title>

<style>
${css}
${cssTema}
</style>

<div class="app">
  <aside class="lateral">
    <div class="marca">
      Biblioteca de filosofía
      <span id="marca-lector"></span>
    </div>

    <nav class="nav" id="nav"></nav>

    <div id="lateral-curso"></div>

    <div class="pie-lateral">
      <button class="boton sutil chico" id="btn-buscar" title="Buscar (Ctrl+K)">⌘K Buscar</button>
      <span class="indicador-guardado" id="indicador">guardando…</span>
    </div>
  </aside>

  <main id="principal"></main>
</div>

<div class="telon oculto" id="telon-modal"><div class="modal" id="modal"></div></div>
<div class="telon oculto" id="telon-paleta">
  <div class="paleta">
    <input
      type="search"
      id="paleta-entrada"
      placeholder="Buscar libros, lecciones, conceptos, citas…"
      autocomplete="off"
    />
    <div class="resultados" id="paleta-resultados"></div>
  </div>
</div>

<div class="aviso" id="aviso"></div>

<script>
${adaptador}
</script>
<script>
${js.replace(/<\/script/gi, '<\\/script')}
</script>
`;

fs.mkdirSync(path.dirname(SALIDA), { recursive: true });
fs.writeFileSync(SALIDA, pagina, 'utf8');

const kb = Math.round((Buffer.byteLength(pagina) / 1024) * 10) / 10;
console.log('');
console.log(`  ✓ web/biblioteca.html — ${kb} kB`);
console.log(`    ${reglasOscuras.length} reglas de tema adaptadas al lector`);
console.log(`    semilla: ${semilla.libros.length} libro(s)`);
console.log('');
