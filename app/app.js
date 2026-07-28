/* ───────────────────────────────────────────────────────────────────────────
   Biblioteca de filosofía — aplicación
   Sin dependencias. Los datos viven en datos/biblioteca.json vía /api/datos.
   ─────────────────────────────────────────────────────────────────────────── */

'use strict';

// ─── estado ──────────────────────────────────────────────────────────────────

const S = {
  datos: null,
  ruta: { vista: 'panel', id: null, pestana: null },
  filtroBiblioteca: 'todos',
  busquedaBiblioteca: '',
  busquedaConceptos: '',
  capitulosAbiertos: new Set(),
  guardando: false,
  pendiente: false,
};

const ESTADOS = {
  'por-leer': 'Por leer',
  leyendo: 'Leyendo',
  pausado: 'Pausado',
  terminado: 'Terminado',
  abandonado: 'Abandonado',
};

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => Array.from(raiz.querySelectorAll(sel));

// ─── utilidades ──────────────────────────────────────────────────────────────

function esc(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hoyISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function aFecha(iso) {
  if (!iso) return null;
  const [a, m, d] = String(iso).split('-').map(Number);
  if (!a || !m || !d) return null;
  return new Date(a, m - 1, d);
}

function claveFecha(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

function fechaLarga(iso) {
  const d = aFecha(iso);
  if (!d) return '—';
  return `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
}

function fechaCorta(iso) {
  const d = aFecha(iso);
  if (!d) return '—';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function relativo(iso) {
  const d = aFecha(iso);
  if (!d) return '';
  const dias = Math.round((aFecha(hoyISO()) - d) / 86400000);
  if (dias === 0) return 'hoy';
  if (dias === 1) return 'ayer';
  if (dias < 7) return `hace ${dias} días`;
  if (dias < 31) return `hace ${Math.floor(dias / 7)} sem.`;
  if (dias < 365) return `hace ${Math.floor(dias / 30)} meses`;
  return `hace ${Math.floor(dias / 365)} año(s)`;
}

function nid(prefijo) {
  return `${prefijo}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function slug(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function plural(n, singular, prural) {
  return `${n} ${n === 1 ? singular : prural}`;
}

// ─── markdown mínimo ─────────────────────────────────────────────────────────

/** Subconjunto de Markdown suficiente para apuntes: títulos, énfasis,
 *  listas, citas, código, líneas y enlaces [[concepto]]. */
function md(texto) {
  if (!texto || !String(texto).trim()) return '';
  const lineas = String(texto).replace(/\r\n/g, '\n').split('\n');
  const salida = [];
  let enLista = null;
  let enCita = false;

  const cerrar = () => {
    if (enLista) {
      salida.push(enLista === 'ul' ? '</ul>' : '</ol>');
      enLista = null;
    }
    if (enCita) {
      salida.push('</blockquote>');
      enCita = false;
    }
  };

  for (const cruda of lineas) {
    const linea = cruda.trimEnd();

    if (!linea.trim()) {
      cerrar();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(linea.trim())) {
      cerrar();
      salida.push('<hr>');
      continue;
    }

    const titulo = linea.match(/^(#{1,3})\s+(.*)$/);
    if (titulo) {
      cerrar();
      const nivel = titulo[1].length;
      salida.push(`<h${nivel}>${enLinea(titulo[2])}</h${nivel}>`);
      continue;
    }

    const cita = linea.match(/^>\s?(.*)$/);
    if (cita) {
      if (enLista) cerrar();
      if (!enCita) {
        salida.push('<blockquote>');
        enCita = true;
      }
      salida.push(`<p>${enLinea(cita[1])}</p>`);
      continue;
    }
    if (enCita) cerrar();

    const vinieta = linea.match(/^\s*[-*•]\s+(.*)$/);
    if (vinieta) {
      if (enLista !== 'ul') {
        cerrar();
        salida.push('<ul>');
        enLista = 'ul';
      }
      salida.push(`<li>${enLinea(vinieta[1])}</li>`);
      continue;
    }

    const numerada = linea.match(/^\s*\d+[.)]\s+(.*)$/);
    if (numerada) {
      if (enLista !== 'ol') {
        cerrar();
        salida.push('<ol>');
        enLista = 'ol';
      }
      salida.push(`<li>${enLinea(numerada[1])}</li>`);
      continue;
    }

    cerrar();
    salida.push(`<p>${enLinea(linea)}</p>`);
  }
  cerrar();
  return salida.join('\n');
}

function enLinea(texto) {
  let t = esc(texto);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\[\[([^\]]+)\]\]/g, (_, nombre) => {
    const limpio = nombre.trim();
    return `<a class="enlace-concepto" data-concepto="${esc(limpio)}" href="#">${esc(limpio)}</a>`;
  });
  t = t.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  t = t.replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>');
  return t;
}

function textoPlano(markdown, limite = 160) {
  const t = String(markdown || '')
    .replace(/[#>*_`]/g, '')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > limite ? t.slice(0, limite) + '…' : t;
}

// ─── cálculos ────────────────────────────────────────────────────────────────

function progreso(libro) {
  if (!libro.paginas) return 0;
  return Math.min(100, Math.round(((libro.paginaActual || 0) / libro.paginas) * 100));
}

function paginasDeSesion(s) {
  return Math.max(0, (Number(s.hasta) || 0) - (Number(s.desde) || 0) + 1);
}

function paginasLeidas(libro) {
  return (libro.sesiones || []).reduce((n, s) => n + paginasDeSesion(s), 0);
}

function minutosLeidos(libro) {
  return (libro.sesiones || []).reduce((n, s) => n + (Number(s.minutos) || 0), 0);
}

function todasLasSesiones() {
  const salida = [];
  for (const libro of S.datos.libros) {
    for (const s of libro.sesiones || []) salida.push({ ...s, libro });
  }
  return salida.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
}

function actividadPorDia() {
  const mapa = new Map();
  for (const libro of S.datos.libros) {
    for (const s of libro.sesiones || []) {
      if (!s.fecha) continue;
      const previo = mapa.get(s.fecha) || { paginas: 0, minutos: 0, sesiones: 0 };
      previo.paginas += paginasDeSesion(s);
      previo.minutos += Number(s.minutos) || 0;
      previo.sesiones += 1;
      mapa.set(s.fecha, previo);
    }
  }
  return mapa;
}

function racha() {
  const dias = actividadPorDia();
  if (dias.size === 0) return 0;
  const cursor = new Date();
  if (!dias.has(claveFecha(cursor))) cursor.setDate(cursor.getDate() - 1);
  let total = 0;
  while (dias.has(claveFecha(cursor))) {
    total += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return total;
}

function ritmoReciente(dias = 30) {
  const limite = new Date();
  limite.setDate(limite.getDate() - dias);
  const clave = claveFecha(limite);
  let paginas = 0;
  for (const [fecha, datos] of actividadPorDia()) {
    if (fecha >= clave) paginas += datos.paginas;
  }
  return paginas / dias;
}

function estimacionTermino(libro) {
  const ritmo = ritmoReciente(30);
  if (!libro.paginas || ritmo <= 0.05) return null;
  const faltan = libro.paginas - (libro.paginaActual || 0);
  if (faltan <= 0) return null;
  const dias = Math.ceil(faltan / ritmo);
  const fin = new Date();
  fin.setDate(fin.getDate() + dias);
  return { dias, fecha: claveFecha(fin) };
}

function conceptosDeLibro(libroId) {
  return S.datos.conceptos.filter((c) => c.libroId === libroId);
}

function totales() {
  const libros = S.datos.libros;
  return {
    libros: libros.length,
    terminados: libros.filter((l) => l.estado === 'terminado').length,
    leyendo: libros.filter((l) => l.estado === 'leyendo').length,
    paginas: libros.reduce((n, l) => n + paginasLeidas(l), 0),
    minutos: libros.reduce((n, l) => n + minutosLeidos(l), 0),
    citas: libros.reduce((n, l) => n + (l.citas || []).length, 0),
    conceptos: S.datos.conceptos.length,
    capitulos: libros.reduce(
      (n, l) => n + (l.capitulos || []).filter((c) => c.estado === 'leido').length,
      0
    ),
  };
}

// ─── persistencia ────────────────────────────────────────────────────────────

/* El almacenamiento es intercambiable: contra el servidor local cuando corrés
   `./filo`, contra el navegador cuando la app está publicada. `window.Almacen`
   lo define la página antes de cargar este archivo. */

async function cargar() {
  S.datos = await Almacen.cargar();
  S.datos.libros ||= [];
  S.datos.conceptos ||= [];
  S.datos.config ||= { lector: '', metaPaginasDiarias: 15 };
  for (const libro of S.datos.libros) {
    libro.capitulos ||= [];
    libro.sesiones ||= [];
    libro.citas ||= [];
  }
}

let temporizadorGuardado = null;

function guardar({ inmediato = false } = {}) {
  clearTimeout(temporizadorGuardado);
  if (inmediato) return enviar();
  temporizadorGuardado = setTimeout(enviar, 600);
  return Promise.resolve();
}

async function enviar() {
  if (S.guardando) {
    S.pendiente = true;
    return;
  }
  S.guardando = true;
  $('#indicador').classList.add('visible');
  try {
    const respuesta = await Almacen.guardar(S.datos);
    if (respuesta && respuesta.conflicto) {
      avisar('Los datos cambiaron en otra ventana. Recargando…', true);
      setTimeout(() => location.reload(), 1600);
      return;
    }
    if (respuesta && respuesta.rev) S.datos.rev = respuesta.rev;
  } catch (err) {
    avisar(`No se pudo guardar: ${err.message}`, true);
  } finally {
    S.guardando = false;
    $('#indicador').classList.remove('visible');
    if (S.pendiente) {
      S.pendiente = false;
      enviar();
    }
  }
}

function avisar(mensaje, esError = false) {
  const nodo = $('#aviso');
  nodo.textContent = mensaje;
  nodo.classList.toggle('error', esError);
  nodo.classList.add('visible');
  clearTimeout(nodo._t);
  nodo._t = setTimeout(() => nodo.classList.remove('visible'), esError ? 4200 : 2000);
}

/** Cambia el modelo y guarda; `estructural` fuerza redibujado. */
function cambiar(fn, { redibujar = false } = {}) {
  fn(S.datos);
  guardar();
  if (redibujar) render();
}

// ─── ruteo ───────────────────────────────────────────────────────────────────

function leerRuta() {
  const bruta = location.hash.replace(/^#\/?/, '');
  const partes = bruta.split('/').filter(Boolean).map(decodeURIComponent);
  if (partes.length === 0) return { vista: 'panel', id: null, pestana: null };
  return { vista: partes[0], id: partes[1] || null, pestana: partes[2] || null };
}

function ir(ruta) {
  location.hash = ruta.startsWith('#') ? ruta : `#/${ruta}`;
}

window.addEventListener('hashchange', () => {
  S.ruta = leerRuta();
  window.scrollTo(0, 0);
  render();
});

// ─── render principal ────────────────────────────────────────────────────────

function render() {
  renderLateral();
  const principal = $('#principal');
  const { vista } = S.ruta;
  const vistas = {
    panel: vistaPanel,
    biblioteca: vistaBiblioteca,
    libro: vistaLibro,
    conceptos: vistaConceptos,
    concepto: vistaConcepto,
    citas: vistaCitas,
    sesiones: vistaSesiones,
    ajustes: vistaAjustes,
  };
  principal.innerHTML = (vistas[vista] || vistaPanel)();
  conectarEditores(principal);
}

function renderLateral() {
  $('#marca-lector').textContent = S.datos.config?.lector
    ? S.datos.config.lector
    : 'registro de lecturas';

  const t = totales();
  const items = [
    { ruta: '', glifo: '◆', rotulo: 'Panel', vista: 'panel' },
    { ruta: 'biblioteca', glifo: '▤', rotulo: 'Biblioteca', vista: 'biblioteca', cuenta: t.libros },
    { ruta: 'conceptos', glifo: '✦', rotulo: 'Conceptos', vista: 'conceptos', cuenta: t.conceptos },
    { ruta: 'citas', glifo: '❝', rotulo: 'Citas', vista: 'citas', cuenta: t.citas },
    { ruta: 'sesiones', glifo: '◷', rotulo: 'Sesiones', vista: 'sesiones' },
    { ruta: 'ajustes', glifo: '⚙', rotulo: 'Ajustes', vista: 'ajustes' },
  ];

  $('#nav').innerHTML = items
    .map(
      (i) => `<a href="#/${i.ruta}" class="${S.ruta.vista === i.vista ? 'activo' : ''}">
        <span class="glifo">${i.glifo}</span>${i.rotulo}
        ${i.cuenta ? `<span class="cuenta">${i.cuenta}</span>` : ''}
      </a>`
    )
    .join('');

  const enCurso = S.datos.libros.filter((l) => l.estado === 'leyendo');
  $('#lateral-curso').innerHTML = enCurso.length
    ? `<div class="rotulo-seccion">Leyendo ahora</div>
       <div class="lista-lateral">
         ${enCurso
           .map(
             (l) => `<a href="#/libro/${encodeURIComponent(l.id)}"
                        class="${S.ruta.id === l.id ? 'activo' : ''}">
               ${esc(l.titulo)}
               ${
                 l.paginas
                   ? `<span class="mini-progreso"><i style="width:${progreso(l)}%"></i></span>`
                   : ''
               }
             </a>`
           )
           .join('')}
       </div>`
    : '';
}

// ─── vista: panel ────────────────────────────────────────────────────────────

function vistaPanel() {
  const t = totales();
  const enCurso = S.datos.libros.filter((l) => l.estado === 'leyendo');
  const r = racha();
  const ritmo = ritmoReciente(30);
  const horas = Math.round((t.minutos / 60) * 10) / 10;
  const ultimas = todasLasSesiones().slice(0, 6);

  const saludo = (() => {
    const h = new Date().getHours();
    if (h < 6) return 'Buenas noches';
    if (h < 13) return 'Buen día';
    if (h < 20) return 'Buenas tardes';
    return 'Buenas noches';
  })();

  return `
    <div class="encabezado fila entre">
      <div>
        <div class="sobretitulo">${fechaLarga(hoyISO())}</div>
        <h1>${saludo}${S.datos.config?.lector ? `, ${esc(S.datos.config.lector)}` : ''}</h1>
      </div>
      <div class="fila">
        <button class="boton" data-accion="nueva-sesion">＋ Sesión</button>
        <button class="boton primario" data-accion="nuevo-libro">＋ Libro</button>
      </div>
    </div>

    <section class="panel-seccion">
      <div class="metricas">
        <div class="metrica">
          <div class="valor">${r}<small>${r === 1 ? ' día' : ' días'}</small></div>
          <div class="clave">Racha</div>
        </div>
        <div class="metrica">
          <div class="valor">${t.paginas}</div>
          <div class="clave">Páginas leídas</div>
        </div>
        <div class="metrica">
          <div class="valor">${horas}<small> h</small></div>
          <div class="clave">Tiempo total</div>
        </div>
        <div class="metrica">
          <div class="valor">${ritmo.toFixed(1)}<small> p/día</small></div>
          <div class="clave">Ritmo (30 días)</div>
        </div>
        <div class="metrica">
          <div class="valor">${t.terminados}</div>
          <div class="clave">Libros terminados</div>
        </div>
        <div class="metrica">
          <div class="valor">${t.conceptos}</div>
          <div class="clave">Conceptos fichados</div>
        </div>
      </div>
    </section>

    <section class="panel-seccion">
      <div class="titulo-seccion">
        <h2>Leyendo ahora</h2>
        <span class="nota">${plural(enCurso.length, 'libro en curso', 'libros en curso')}</span>
      </div>
      ${
        enCurso.length
          ? `<div class="en-curso">${enCurso.map(tarjetaCurso).join('')}</div>`
          : `<div class="vacio">
               <h3>Ningún libro en curso</h3>
               <p>Cuando marques un libro como «leyendo» va a aparecer acá, con su progreso y la estimación de cuándo lo terminás.</p>
               <button class="boton primario" data-accion="nuevo-libro">Agregar un libro</button>
             </div>`
      }
    </section>

    <section class="panel-seccion">
      <div class="titulo-seccion">
        <h2>Constancia</h2>
        <span class="nota">último año</span>
      </div>
      <div class="tarjeta">
        ${mapaActividad()}
      </div>
    </section>

    <section class="panel-seccion">
      <div class="titulo-seccion">
        <h2>Últimas sesiones</h2>
        ${ultimas.length ? '<a class="nota" href="#/sesiones">ver todas</a>' : ''}
      </div>
      ${
        ultimas.length
          ? `<table class="tabla">
              <thead><tr><th>Fecha</th><th>Libro</th><th>Páginas</th><th>Tiempo</th><th>Nota</th></tr></thead>
              <tbody>
                ${ultimas
                  .map(
                    (s) => `<tr>
                      <td class="num">${fechaCorta(s.fecha)} <span style="color:var(--tinta-suave)">${relativo(s.fecha)}</span></td>
                      <td><a href="#/libro/${encodeURIComponent(s.libro.id)}">${esc(s.libro.titulo)}</a></td>
                      <td class="num">${s.desde}–${s.hasta} <span style="color:var(--tinta-suave)">(${paginasDeSesion(s)})</span></td>
                      <td class="num">${s.minutos ? s.minutos + ' min' : '—'}</td>
                      <td>${esc(s.comentario || '')}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : `<div class="vacio">
               <h3>Todavía no registraste ninguna sesión</h3>
               <p>Cada sesión guarda la fecha, el tramo de páginas y el tiempo. De ahí salen la racha, el ritmo y la estimación de término.</p>
               <button class="boton primario" data-accion="nueva-sesion">Registrar la primera</button>
             </div>`
      }
    </section>
  `;
}

function tarjetaCurso(libro) {
  const p = progreso(libro);
  const est = estimacionTermino(libro);
  const capsTotal = (libro.capitulos || []).length;
  const capsLeidos = (libro.capitulos || []).filter((c) => c.estado === 'leido').length;

  return `<a class="tarjeta-curso" href="#/libro/${encodeURIComponent(libro.id)}">
    <div class="fila entre" style="align-items:flex-start">
      <div>
        <div class="titulo">${esc(libro.titulo)}</div>
        <div class="autor">${esc(libro.autor || 'Autor sin cargar')}</div>
      </div>
      <span class="pastilla leyendo">Leyendo</span>
    </div>
    ${
      libro.paginas
        ? `<div class="progreso"><i style="width:${p}%"></i></div>
           <div class="pie-progreso">
             <span>página ${libro.paginaActual || 0} de ${libro.paginas} · ${p}%</span>
             <span>${est ? `~${est.dias} días para terminar` : ''}</span>
           </div>`
        : `<div class="pie-progreso" style="margin-top:14px">
             <span>página ${libro.paginaActual || 0} · cargá el total de páginas para ver el progreso</span>
           </div>`
    }
    ${
      capsTotal
        ? `<div class="pie-progreso" style="margin-top:6px">
             <span>${capsLeidos} de ${capsTotal} ${capsTotal === 1 ? 'lección leída' : 'lecciones leídas'}</span>
             <span>${plural(conceptosDeLibro(libro.id).length, 'concepto', 'conceptos')} ·
                   ${plural((libro.citas || []).length, 'cita', 'citas')}</span>
           </div>`
        : ''
    }
  </a>`;
}

function mapaActividad() {
  const actividad = actividadPorDia();
  const fin = new Date();
  const inicio = new Date();
  inicio.setDate(inicio.getDate() - 364);
  // Alinear al lunes anterior para que cada columna sea una semana.
  while (inicio.getDay() !== 1) inicio.setDate(inicio.getDate() - 1);

  const celdas = [];
  const cursor = new Date(inicio);
  while (cursor <= fin) {
    const clave = claveFecha(cursor);
    const dia = actividad.get(clave);
    const paginas = dia ? dia.paginas : 0;
    let nivel = 0;
    if (paginas > 0) nivel = 1;
    if (paginas >= 10) nivel = 2;
    if (paginas >= 25) nivel = 3;
    if (paginas >= 50) nivel = 4;
    celdas.push(
      `<i data-nivel="${nivel}" title="${fechaLarga(clave)}${
        dia ? ` — ${dia.paginas} págs, ${dia.minutos} min` : ' — sin lectura'
      }"></i>`
    );
    cursor.setDate(cursor.getDate() + 1);
  }

  const diasActivos = actividad.size;
  return `<div class="mapa">${celdas.join('')}</div>
    <div class="leyenda-mapa">
      <span>${plural(diasActivos, 'día con lectura', 'días con lectura')} en el último año</span>
      <span class="empuje" style="display:flex;align-items:center;gap:4px">
        menos
        <i style="width:11px;height:11px;border-radius:2px;display:inline-block;background:var(--superficie-2)"></i>
        <i style="width:11px;height:11px;border-radius:2px;display:inline-block;background:color-mix(in srgb,var(--acento) 28%,var(--superficie-2))"></i>
        <i style="width:11px;height:11px;border-radius:2px;display:inline-block;background:color-mix(in srgb,var(--acento) 52%,var(--superficie-2))"></i>
        <i style="width:11px;height:11px;border-radius:2px;display:inline-block;background:color-mix(in srgb,var(--acento) 76%,var(--superficie-2))"></i>
        <i style="width:11px;height:11px;border-radius:2px;display:inline-block;background:var(--acento)"></i>
        más
      </span>
    </div>`;
}

// ─── vista: biblioteca ───────────────────────────────────────────────────────

function vistaBiblioteca() {
  const filtro = S.filtroBiblioteca;
  const busqueda = S.busquedaBiblioteca.toLowerCase();

  let libros = S.datos.libros.slice();
  if (filtro !== 'todos') libros = libros.filter((l) => l.estado === filtro);
  if (busqueda) {
    libros = libros.filter((l) =>
      `${l.titulo} ${l.autor} ${(l.corrientes || []).join(' ')} ${(l.etiquetas || []).join(' ')}`
        .toLowerCase()
        .includes(busqueda)
    );
  }
  const orden = { leyendo: 0, pausado: 1, 'por-leer': 2, terminado: 3, abandonado: 4 };
  libros.sort((a, b) => (orden[a.estado] ?? 9) - (orden[b.estado] ?? 9) || a.titulo.localeCompare(b.titulo));

  const cuentas = {};
  for (const l of S.datos.libros) cuentas[l.estado] = (cuentas[l.estado] || 0) + 1;

  return `
    <div class="encabezado fila entre">
      <div>
        <div class="sobretitulo">${plural(S.datos.libros.length, 'obra', 'obras')}</div>
        <h1>Biblioteca</h1>
      </div>
      <button class="boton primario" data-accion="nuevo-libro">＋ Libro</button>
    </div>

    <div class="filtros">
      <button class="filtro ${filtro === 'todos' ? 'activo' : ''}" data-filtro="todos">Todos</button>
      ${Object.entries(ESTADOS)
        .map(
          ([clave, rotulo]) =>
            `<button class="filtro ${filtro === clave ? 'activo' : ''}" data-filtro="${clave}">
              ${rotulo}${cuentas[clave] ? ` (${cuentas[clave]})` : ''}
            </button>`
        )
        .join('')}
      <div class="buscador empuje">
        <input type="search" id="buscar-libros" placeholder="Buscar por título, autor o corriente…"
               value="${esc(S.busquedaBiblioteca)}" />
      </div>
    </div>

    ${
      libros.length
        ? `<div class="rejilla-libros">${libros.map(tarjetaLibro).join('')}</div>`
        : `<div class="vacio">
             <h3>No hay libros acá</h3>
             <p>${
               S.datos.libros.length
                 ? 'Probá con otro filtro o limpiá la búsqueda.'
                 : 'Agregá el primero y empezá a registrar tus lecturas.'
             }</p>
             <button class="boton primario" data-accion="nuevo-libro">Agregar un libro</button>
           </div>`
    }
  `;
}

function tarjetaLibro(libro) {
  const p = progreso(libro);
  return `<a class="libro-tarjeta" href="#/libro/${encodeURIComponent(libro.id)}">
    <div class="titulo">${esc(libro.titulo)}</div>
    <div class="autor">${esc(libro.autor || '—')}${libro.anioObra ? ` · ${libro.anioObra}` : ''}</div>
    ${
      libro.paginas
        ? `<div class="progreso" style="margin:10px 0 4px"><i style="width:${p}%"></i></div>`
        : ''
    }
    <div class="fondo">
      <span class="pastilla ${libro.estado}">${ESTADOS[libro.estado] || libro.estado}</span>
      ${libro.paginas ? `<span>${p}%</span>` : ''}
      <span class="empuje">${
        (libro.capitulos || []).length ? `${(libro.capitulos || []).length} caps.` : ''
      }</span>
    </div>
  </a>`;
}

// ─── vista: libro ────────────────────────────────────────────────────────────

function libroActual() {
  return S.datos.libros.find((l) => l.id === S.ruta.id);
}

function vistaLibro() {
  const libro = libroActual();
  if (!libro) return `<div class="vacio"><h3>Ese libro ya no está</h3><p><a href="#/biblioteca">Volver a la biblioteca</a></p></div>`;

  const pestana = S.ruta.pestana || 'lecciones';
  const p = progreso(libro);
  const est = estimacionTermino(libro);
  const enlace = (id) => `#/libro/${encodeURIComponent(libro.id)}/${id}`;

  const pestanas = [
    { id: 'lecciones', rotulo: 'Lecciones', cuenta: (libro.capitulos || []).length },
    { id: 'sesiones', rotulo: 'Sesiones', cuenta: (libro.sesiones || []).length },
    { id: 'citas', rotulo: 'Citas', cuenta: (libro.citas || []).length },
    { id: 'conceptos', rotulo: 'Conceptos', cuenta: conceptosDeLibro(libro.id).length },
    { id: 'balance', rotulo: 'Balance' },
    { id: 'datos', rotulo: 'Ficha' },
  ];

  const cuerpos = {
    lecciones: pestanaLecciones,
    sesiones: pestanaSesiones,
    citas: pestanaCitas,
    conceptos: pestanaConceptos,
    balance: pestanaBalance,
    datos: pestanaDatos,
  };

  return `
    <div class="encabezado">
      <div class="sobretitulo"><a href="#/biblioteca">Biblioteca</a> ›
        ${esc(libro.autor || 'sin autor')}</div>
      <div class="ficha" style="border:none;padding:0;margin:0">
        <div class="principal">
          <h1>${esc(libro.titulo)}</h1>
          ${libro.subtitulo ? `<div class="bajada">${esc(libro.subtitulo)}</div>` : ''}
          <div class="fila" style="margin-top:12px;flex-wrap:wrap;gap:7px">
            <span class="pastilla ${libro.estado}">${ESTADOS[libro.estado] || libro.estado}</span>
            ${(libro.corrientes || []).map((c) => `<span class="etiqueta">${esc(c)}</span>`).join('')}
            ${(libro.etiquetas || []).map((c) => `<span class="etiqueta">${esc(c)}</span>`).join('')}
          </div>
          ${
            libro.paginas
              ? `<div class="progreso" style="max-width:460px"><i style="width:${p}%"></i></div>
                 <div class="pie-progreso" style="max-width:460px">
                   <span>página ${libro.paginaActual || 0} de ${libro.paginas} · ${p}%</span>
                   <span>${est ? `~${est.dias} días · ${fechaCorta(est.fecha)}` : ''}</span>
                 </div>`
              : `<div class="pie-progreso" style="margin-top:14px;max-width:460px">
                   <span>Cargá el total de páginas en la pestaña «Ficha» para ver el progreso.</span>
                 </div>`
          }
        </div>
        <div class="lateral-ficha">
          <div class="fila" style="margin-bottom:12px;gap:7px">
            <button class="boton primario" data-accion="nueva-sesion" data-libro="${esc(libro.id)}">＋ Sesión</button>
            <button class="boton" data-accion="nueva-cita" data-libro="${esc(libro.id)}">＋ Cita</button>
          </div>
          <dl class="datos-libro">
            <dt>Leído</dt><dd>${paginasLeidas(libro)} págs · ${Math.round((minutosLeidos(libro) / 60) * 10) / 10} h</dd>
            <dt>Inicio</dt><dd>${libro.fechaInicio ? fechaLarga(libro.fechaInicio) : '—'}</dd>
            ${libro.fechaFin ? `<dt>Fin</dt><dd>${fechaLarga(libro.fechaFin)}</dd>` : ''}
            <dt>Sesiones</dt><dd>${(libro.sesiones || []).length}</dd>
          </dl>
        </div>
      </div>
    </div>

    <div class="pestanas">
      ${pestanas
        .map(
          (t) => `<a href="${enlace(t.id)}" class="${pestana === t.id ? 'activo' : ''}">
            ${t.rotulo}${t.cuenta ? `<span class="cuenta">${t.cuenta}</span>` : ''}
          </a>`
        )
        .join('')}
    </div>

    ${(cuerpos[pestana] || pestanaLecciones)(libro)}
  `;
}

// ─── pestaña: lecciones ──────────────────────────────────────────────────────

function pestanaLecciones(libro) {
  const caps = libro.capitulos || [];
  if (!caps.length) {
    return `<div class="vacio">
      <h3>Todavía no cargaste el índice</h3>
      <p>Pegá el índice de tu edición y se crean todas las lecciones de una vez, listas para que les vayas colgando resumen y apuntes. También podés agregarlas de a una.</p>
      <div class="fila" style="justify-content:center">
        <button class="boton primario" data-accion="importar-indice" data-libro="${esc(libro.id)}">Pegar el índice</button>
        <button class="boton" data-accion="nuevo-capitulo" data-libro="${esc(libro.id)}">Agregar una</button>
      </div>
    </div>`;
  }

  return `
    <div class="fila entre" style="margin-bottom:14px">
      <span class="nota" style="color:var(--tinta-suave);font-size:13px">
        ${caps.filter((c) => c.estado === 'leido').length} de ${caps.length} leídas ·
        clic en el círculo para marcar · el punto ámbar señala las que ya tienen apuntes
      </span>
      <div class="fila">
        <button class="boton chico" data-accion="importar-indice" data-libro="${esc(libro.id)}">Importar índice</button>
        <button class="boton chico" data-accion="nuevo-capitulo" data-libro="${esc(libro.id)}">＋ Lección</button>
      </div>
    </div>
    ${caps.map((cap) => bloqueCapitulo(libro, cap)).join('')}
  `;
}

function bloqueCapitulo(libro, cap) {
  const abierto = S.capitulosAbiertos.has(cap.id);
  const clase = cap.estado === 'leido' ? 'leido' : cap.estado === 'leyendo' ? 'en-curso-cap' : '';
  const tieneNotas = (cap.resumen || '').trim() || (cap.apuntes || '').trim();

  return `<article class="capitulo ${abierto ? 'abierto' : ''}" data-cap="${esc(cap.id)}">
    <div class="cabecera-capitulo" data-accion="alternar-capitulo" data-cap="${esc(cap.id)}">
      <span class="marca-estado ${clase}" data-accion="alternar-leido"
            data-cap="${esc(cap.id)}" title="Marcar como leída">✓</span>
      <span class="numero-capitulo">${cap.numero != null && cap.numero !== '' ? esc(cap.numero) : '—'}</span>
      <span class="titulo-capitulo">${esc(cap.titulo || 'Sin título')}</span>
      ${
        cap.paginaInicio
          ? `<span style="font-size:12px;color:var(--tinta-suave)" class="num">pp. ${cap.paginaInicio}${
              cap.paginaFin ? `–${cap.paginaFin}` : ''
            }</span>`
          : ''
      }
      ${tieneNotas ? '<span style="font-size:12px;color:var(--acento)">●</span>' : ''}
      <span style="color:var(--tinta-suave);font-size:12px">${abierto ? '▾' : '▸'}</span>
    </div>
    ${
      abierto
        ? `<div class="cuerpo-capitulo">
            ${editorProsa(`cap:${libro.id}:${cap.id}:resumen`, 'Resumen', cap.resumen, 'De qué trata la lección, en tus palabras.')}
            ${editorProsa(`cap:${libro.id}:${cap.id}:apuntes`, 'Apuntes', cap.apuntes, 'Notas al margen, objeciones, conexiones. Usá [[concepto]] para fichar una idea.')}
            <div class="fila" style="margin-top:14px;gap:7px;flex-wrap:wrap">
              <button class="boton chico" data-accion="cita-en-capitulo" data-libro="${esc(libro.id)}" data-cap="${esc(cap.id)}">＋ Cita</button>
              <button class="boton chico" data-accion="concepto-en-capitulo" data-libro="${esc(libro.id)}" data-cap="${esc(cap.id)}">＋ Concepto</button>
              <button class="boton chico" data-accion="editar-capitulo" data-libro="${esc(libro.id)}" data-cap="${esc(cap.id)}">Editar datos</button>
              <button class="boton chico peligro empuje" data-accion="borrar-capitulo" data-libro="${esc(libro.id)}" data-cap="${esc(cap.id)}">Borrar</button>
            </div>
            ${listaCitasDeCapitulo(libro, cap)}
          </div>`
        : ''
    }
  </article>`;
}

function listaCitasDeCapitulo(libro, cap) {
  const citas = (libro.citas || []).filter((c) => c.capituloId === cap.id);
  const conceptos = S.datos.conceptos.filter((c) => c.capituloId === cap.id);
  if (!citas.length && !conceptos.length) return '';
  return `<div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--linea)">
    ${
      citas.length
        ? `<div class="barra-editor"><span class="titulito">Citas</span></div>
           ${citas.map((c) => bloqueCita(libro, c, false)).join('')}`
        : ''
    }
    ${
      conceptos.length
        ? `<div class="barra-editor" style="margin-top:12px"><span class="titulito">Conceptos</span></div>
           <div class="fila" style="flex-wrap:wrap;gap:6px">
             ${conceptos
               .map(
                 (c) => `<a class="etiqueta" href="#/concepto/${encodeURIComponent(c.id)}">✦ ${esc(c.nombre)}</a>`
               )
               .join('')}
           </div>`
        : ''
    }
  </div>`;
}

// ─── pestaña: sesiones ───────────────────────────────────────────────────────

function pestanaSesiones(libro) {
  const sesiones = (libro.sesiones || [])
    .slice()
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));

  if (!sesiones.length) {
    return `<div class="vacio">
      <h3>Sin sesiones registradas</h3>
      <p>Anotá cada vez que leas: fecha, desde qué página hasta cuál y cuánto tiempo. Con eso se calculan la racha, el ritmo y cuándo vas a terminar.</p>
      <button class="boton primario" data-accion="nueva-sesion" data-libro="${esc(libro.id)}">Registrar una sesión</button>
    </div>`;
  }

  const totalPaginas = paginasLeidas(libro);
  const totalMinutos = minutosLeidos(libro);
  const mediaPaginas = Math.round(totalPaginas / sesiones.length);
  const ritmoHora = totalMinutos ? Math.round((totalPaginas / totalMinutos) * 60) : 0;

  return `
    <div class="metricas" style="margin-bottom:22px">
      <div class="metrica"><div class="valor">${sesiones.length}</div><div class="clave">Sesiones</div></div>
      <div class="metrica"><div class="valor">${totalPaginas}</div><div class="clave">Páginas</div></div>
      <div class="metrica"><div class="valor">${Math.round((totalMinutos / 60) * 10) / 10}<small> h</small></div><div class="clave">Tiempo</div></div>
      <div class="metrica"><div class="valor">${mediaPaginas}</div><div class="clave">Págs. por sesión</div></div>
      ${ritmoHora ? `<div class="metrica"><div class="valor">${ritmoHora}</div><div class="clave">Págs. por hora</div></div>` : ''}
    </div>

    <div class="fila entre" style="margin-bottom:12px">
      <span></span>
      <button class="boton chico" data-accion="nueva-sesion" data-libro="${esc(libro.id)}">＋ Sesión</button>
    </div>

    <table class="tabla">
      <thead><tr><th>Fecha</th><th>Páginas</th><th>Tiempo</th><th>Comentario</th><th></th></tr></thead>
      <tbody>
        ${sesiones
          .map(
            (s) => `<tr>
              <td class="num">${fechaCorta(s.fecha)}<br><span style="color:var(--tinta-suave);font-size:12px">${relativo(s.fecha)}</span></td>
              <td class="num">${s.desde}–${s.hasta}<br><span style="color:var(--tinta-suave);font-size:12px">${paginasDeSesion(s)} págs</span></td>
              <td class="num">${s.minutos ? `${s.minutos} min` : '—'}</td>
              <td>${esc(s.comentario || '')}</td>
              <td class="acciones">
                <button class="boton sutil chico" data-accion="editar-sesion" data-libro="${esc(libro.id)}" data-sesion="${esc(s.id)}">Editar</button>
                <button class="boton sutil chico peligro" data-accion="borrar-sesion" data-libro="${esc(libro.id)}" data-sesion="${esc(s.id)}">✕</button>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

// ─── pestaña: citas ──────────────────────────────────────────────────────────

function pestanaCitas(libro) {
  const citas = (libro.citas || []).slice().sort((a, b) => (a.pagina || 0) - (b.pagina || 0));
  if (!citas.length) {
    return `<div class="vacio">
      <h3>Sin citas</h3>
      <p>Guardá acá lo textual, con su página. Tus comentarios van aparte, para que después nunca confundas al autor con vos mismo.</p>
      <button class="boton primario" data-accion="nueva-cita" data-libro="${esc(libro.id)}">Agregar una cita</button>
    </div>`;
  }
  return `
    <div class="fila entre" style="margin-bottom:18px">
      <span style="color:var(--tinta-suave);font-size:13px">${plural(citas.length, 'cita', 'citas')}</span>
      <button class="boton chico" data-accion="nueva-cita" data-libro="${esc(libro.id)}">＋ Cita</button>
    </div>
    ${citas.map((c) => bloqueCita(libro, c, true)).join('')}
  `;
}

function bloqueCita(libro, cita, conAcciones) {
  const cap = (libro.capitulos || []).find((c) => c.id === cita.capituloId);
  return `<div class="cita">
    <div class="texto">${md(cita.texto).replace(/^<p>|<\/p>$/g, '') || esc(cita.texto)}</div>
    ${cita.comentario ? `<div class="comentario prosa-render">${md(cita.comentario)}</div>` : ''}
    <div class="fuente">
      <span>pág. ${cita.pagina || '?'}</span>
      ${cap ? `<span>· ${esc(cap.numero ? `${cap.numero}. ` : '')}${esc(cap.titulo)}</span>` : ''}
      ${(cita.etiquetas || []).map((e) => `<span class="etiqueta">${esc(e)}</span>`).join('')}
      ${
        conAcciones
          ? `<span class="empuje">
               <button class="boton sutil chico" data-accion="editar-cita" data-libro="${esc(libro.id)}" data-cita="${esc(cita.id)}">Editar</button>
               <button class="boton sutil chico peligro" data-accion="borrar-cita" data-libro="${esc(libro.id)}" data-cita="${esc(cita.id)}">✕</button>
             </span>`
          : ''
      }
    </div>
  </div>`;
}

// ─── pestaña: conceptos del libro ────────────────────────────────────────────

function pestanaConceptos(libro) {
  const conceptos = conceptosDeLibro(libro.id);
  if (!conceptos.length) {
    return `<div class="vacio">
      <h3>Sin conceptos fichados</h3>
      <p>Una ficha por idea: <em>sustancia</em>, <em>epojé</em>, <em>a priori</em>. Viven en un índice único que cruza todos tus libros, así ves cómo cada autor usa el mismo término.</p>
      <button class="boton primario" data-accion="nuevo-concepto" data-libro="${esc(libro.id)}">Fichar un concepto</button>
    </div>`;
  }
  return `
    <div class="fila entre" style="margin-bottom:16px">
      <span style="color:var(--tinta-suave);font-size:13px">${plural(conceptos.length, 'concepto', 'conceptos')} de este libro</span>
      <button class="boton chico" data-accion="nuevo-concepto" data-libro="${esc(libro.id)}">＋ Concepto</button>
    </div>
    <div class="rejilla-conceptos">${conceptos.map(tarjetaConcepto).join('')}</div>
  `;
}

// ─── pestaña: balance ────────────────────────────────────────────────────────

function pestanaBalance(libro) {
  return `
    <div style="max-width:720px">
      ${editorProsa(`libro:${libro.id}:porQue`, 'Por qué lo leo', libro.porQue, 'Qué te trajo hasta este libro y qué esperás sacar de él.')}

      <div class="bloque-editor">
        <div class="barra-editor"><span class="titulito">Valoración</span></div>
        <div class="fila" style="gap:26px;flex-wrap:wrap">
          <div>
            <div style="font-size:12px;color:var(--tinta-suave);margin-bottom:3px">Qué tanto valió la pena</div>
            ${estrellas(libro.valoracion || 0, 'valoracion', libro.id)}
          </div>
          <div>
            <div style="font-size:12px;color:var(--tinta-suave);margin-bottom:3px">Dificultad</div>
            ${estrellas(libro.dificultad || 0, 'dificultad', libro.id)}
          </div>
        </div>
      </div>

      ${editorProsa(`libro:${libro.id}:balance`, 'Balance final', libro.balance, 'Qué te llevás. La tesis central, lo que te convenció, lo que no, lo que quedó abierto.')}
      ${editorProsa(`libro:${libro.id}:siguientes`, 'Qué leer después', libro.siguientes, 'Los libros a los que este te empuja.')}
    </div>
  `;
}

function estrellas(valor, campo, libroId) {
  return `<div class="estrellas" data-campo="${campo}" data-libro="${esc(libroId)}">
    ${[1, 2, 3, 4, 5]
      .map((n) => `<span class="${n <= valor ? 'llena' : ''}" data-valor="${n}">★</span>`)
      .join('')}
  </div>`;
}

// ─── pestaña: ficha ──────────────────────────────────────────────────────────

function pestanaDatos(libro) {
  const campo = (clave, rotulo, tipo = 'text') =>
    `<label class="campo">
      <span>${rotulo}</span>
      <input type="${tipo}" data-libro-campo="${clave}" data-libro="${esc(libro.id)}"
             value="${esc(libro[clave] ?? '')}" />
    </label>`;

  return `
    <div style="max-width:720px">
      <div class="rejilla-campos">
        ${campo('titulo', 'Título')}
        ${campo('subtitulo', 'Subtítulo')}
        ${campo('autor', 'Autor')}
        ${campo('anioObra', 'Año de la obra', 'number')}
        ${campo('editorial', 'Editorial')}
        ${campo('traductor', 'Traductor')}
        ${campo('edicion', 'Edición')}
        ${campo('paginas', 'Páginas totales', 'number')}
        ${campo('paginaActual', 'Página actual', 'number')}
        ${campo('fechaInicio', 'Fecha de inicio', 'date')}
        ${campo('fechaFin', 'Fecha de fin', 'date')}
        <label class="campo">
          <span>Estado</span>
          <select data-libro-campo="estado" data-libro="${esc(libro.id)}">
            ${Object.entries(ESTADOS)
              .map(
                ([clave, rotulo]) =>
                  `<option value="${clave}" ${libro.estado === clave ? 'selected' : ''}>${rotulo}</option>`
              )
              .join('')}
          </select>
        </label>
      </div>

      <label class="campo">
        <span>Corrientes (separadas por coma)</span>
        <input type="text" data-libro-lista="corrientes" data-libro="${esc(libro.id)}"
               value="${esc((libro.corrientes || []).join(', '))}" />
      </label>
      <label class="campo">
        <span>Etiquetas (separadas por coma)</span>
        <input type="text" data-libro-lista="etiquetas" data-libro="${esc(libro.id)}"
               value="${esc((libro.etiquetas || []).join(', '))}" />
      </label>

      <div style="margin-top:26px;padding-top:18px;border-top:1px solid var(--linea)">
        <button class="boton peligro" data-accion="borrar-libro" data-libro="${esc(libro.id)}">
          Borrar este libro y todo lo que cuelga de él
        </button>
      </div>
    </div>
  `;
}

// ─── vista: conceptos ────────────────────────────────────────────────────────

function vistaConceptos() {
  const busqueda = S.busquedaConceptos.toLowerCase();
  let conceptos = S.datos.conceptos.slice();
  if (busqueda) {
    conceptos = conceptos.filter((c) =>
      `${c.nombre} ${c.definicion} ${c.desarrollo} ${(c.etiquetas || []).join(' ')}`
        .toLowerCase()
        .includes(busqueda)
    );
  }
  conceptos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  const porLetra = new Map();
  for (const c of conceptos) {
    const letra = (c.nombre[0] || '?').toUpperCase();
    if (!porLetra.has(letra)) porLetra.set(letra, []);
    porLetra.get(letra).push(c);
  }

  return `
    <div class="encabezado fila entre">
      <div>
        <div class="sobretitulo">Índice transversal</div>
        <h1>Conceptos</h1>
        <div class="bajada">Una ficha por idea, cruzando todos los libros.</div>
      </div>
      <button class="boton primario" data-accion="nuevo-concepto">＋ Concepto</button>
    </div>

    <div class="filtros">
      <div class="buscador" style="max-width:100%;flex:1">
        <input type="search" id="buscar-conceptos" placeholder="Buscar concepto, definición o etiqueta…"
               value="${esc(S.busquedaConceptos)}" />
      </div>
    </div>

    ${
      conceptos.length
        ? Array.from(porLetra.entries())
            .map(
              ([letra, grupo]) => `
              <div class="letra-indice">${letra}</div>
              <div class="rejilla-conceptos">${grupo.map(tarjetaConcepto).join('')}</div>`
            )
            .join('')
        : `<div class="vacio">
             <h3>${S.datos.conceptos.length ? 'Nada coincide con esa búsqueda' : 'Todavía no fichaste ningún concepto'}</h3>
             <p>Las fichas de concepto son lo que hace que estas notas sirvan dentro de tres años. Escribí <code>[[nombre]]</code> dentro de cualquier apunte y se crea el enlace solo.</p>
             <button class="boton primario" data-accion="nuevo-concepto">Fichar el primero</button>
           </div>`
    }
  `;
}

function tarjetaConcepto(concepto) {
  const libro = S.datos.libros.find((l) => l.id === concepto.libroId);
  return `<a class="concepto-tarjeta" href="#/concepto/${encodeURIComponent(concepto.id)}">
    <div class="nombre">${esc(concepto.nombre)}</div>
    ${concepto.definicion ? `<div class="definicion">${esc(textoPlano(concepto.definicion, 140))}</div>` : ''}
    <div class="origen">${libro ? esc(libro.autor || libro.titulo) : 'sin libro'}${
      concepto.pagina ? ` · pág. ${concepto.pagina}` : ''
    }</div>
  </a>`;
}

// ─── vista: concepto ─────────────────────────────────────────────────────────

function vistaConcepto() {
  const concepto = S.datos.conceptos.find((c) => c.id === S.ruta.id);
  if (!concepto) return `<div class="vacio"><h3>Ese concepto ya no está</h3><p><a href="#/conceptos">Volver al índice</a></p></div>`;

  const libro = S.datos.libros.find((l) => l.id === concepto.libroId);
  const cap = libro ? (libro.capitulos || []).find((c) => c.id === concepto.capituloId) : null;

  // Menciones: cualquier apunte que lo enlace con [[nombre]].
  const menciones = [];
  const patron = new RegExp(`\\[\\[\\s*${concepto.nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\]\\]`, 'i');
  for (const l of S.datos.libros) {
    for (const c of l.capitulos || []) {
      if (patron.test(c.resumen || '') || patron.test(c.apuntes || '')) {
        menciones.push({ libro: l, cap: c });
      }
    }
  }

  return `
    <div class="encabezado">
      <div class="sobretitulo"><a href="#/conceptos">Conceptos</a></div>
      <div class="fila entre">
        <h1>${esc(concepto.nombre)}</h1>
        <div class="fila">
          <button class="boton chico" data-accion="editar-concepto" data-concepto="${esc(concepto.id)}">Editar</button>
          <button class="boton chico peligro" data-accion="borrar-concepto" data-concepto="${esc(concepto.id)}">Borrar</button>
        </div>
      </div>
      ${
        libro
          ? `<div class="bajada">
               <a href="#/libro/${encodeURIComponent(libro.id)}">${esc(libro.titulo)}</a>
               ${cap ? ` · ${esc(cap.numero ? `${cap.numero}. ` : '')}${esc(cap.titulo)}` : ''}
               ${concepto.pagina ? ` · pág. ${concepto.pagina}` : ''}
             </div>`
          : ''
      }
      ${
        (concepto.etiquetas || []).length
          ? `<div class="fila" style="margin-top:10px;gap:6px;flex-wrap:wrap">
              ${concepto.etiquetas.map((e) => `<span class="etiqueta">${esc(e)}</span>`).join('')}
             </div>`
          : ''
      }
    </div>

    <div style="max-width:720px">
      ${editorProsa(`concepto:${concepto.id}:definicion`, 'Definición breve', concepto.definicion, 'En una o dos frases, como se lo explicarías a alguien.')}
      ${editorProsa(`concepto:${concepto.id}:desarrollo`, 'Desarrollo', concepto.desarrollo, 'Matices, ejemplos, objeciones, cómo lo usan otros autores. Enlazá con [[otro concepto]].')}

      ${
        menciones.length
          ? `<div class="bloque-editor">
              <div class="barra-editor"><span class="titulito">Aparece en</span></div>
              <div class="fila" style="flex-wrap:wrap;gap:6px">
                ${menciones
                  .map(
                    (m) =>
                      `<a class="etiqueta" href="#/libro/${encodeURIComponent(m.libro.id)}/lecciones">
                        ${esc(m.libro.titulo)} — ${esc(m.cap.numero ? `${m.cap.numero}. ` : '')}${esc(m.cap.titulo)}
                      </a>`
                  )
                  .join('')}
              </div>
             </div>`
          : ''
      }
    </div>
  `;
}

// ─── vista: citas globales ───────────────────────────────────────────────────

function vistaCitas() {
  const todas = [];
  for (const libro of S.datos.libros) {
    for (const cita of libro.citas || []) todas.push({ cita, libro });
  }
  if (!todas.length) {
    return `<div class="encabezado"><h1>Citas</h1></div>
      <div class="vacio">
        <h3>Todavía no guardaste ninguna cita</h3>
        <p>Las citas se cargan desde cada libro, con su número de página. Acá las vas a ver todas juntas.</p>
        <a class="boton primario" href="#/biblioteca">Ir a la biblioteca</a>
      </div>`;
  }

  return `
    <div class="encabezado">
      <div class="sobretitulo">${plural(todas.length, 'pasaje', 'pasajes')}</div>
      <h1>Citas</h1>
      <div class="bajada">Todo lo textual que fuiste guardando, de todos los libros.</div>
    </div>
    ${todas
      .map(
        ({ cita, libro }) => `
        <div class="cita">
          <div class="texto">${md(cita.texto).replace(/^<p>|<\/p>$/g, '') || esc(cita.texto)}</div>
          ${cita.comentario ? `<div class="comentario prosa-render">${md(cita.comentario)}</div>` : ''}
          <div class="fuente">
            <a href="#/libro/${encodeURIComponent(libro.id)}/citas">${esc(libro.titulo)}</a>
            <span>· ${esc(libro.autor || '')} · pág. ${cita.pagina || '?'}</span>
          </div>
        </div>`
      )
      .join('')}
  `;
}

// ─── vista: sesiones globales ────────────────────────────────────────────────

function vistaSesiones() {
  const sesiones = todasLasSesiones();
  const t = totales();

  return `
    <div class="encabezado fila entre">
      <div>
        <div class="sobretitulo">${plural(sesiones.length, 'sesión', 'sesiones')}</div>
        <h1>Sesiones</h1>
      </div>
      <button class="boton primario" data-accion="nueva-sesion">＋ Sesión</button>
    </div>

    <div class="metricas" style="margin-bottom:26px">
      <div class="metrica"><div class="valor">${t.paginas}</div><div class="clave">Páginas totales</div></div>
      <div class="metrica"><div class="valor">${Math.round((t.minutos / 60) * 10) / 10}<small> h</small></div><div class="clave">Tiempo total</div></div>
      <div class="metrica"><div class="valor">${racha()}</div><div class="clave">Racha actual</div></div>
      <div class="metrica"><div class="valor">${ritmoReciente(30).toFixed(1)}<small> p/día</small></div><div class="clave">Ritmo 30 días</div></div>
    </div>

    ${
      sesiones.length
        ? `<table class="tabla">
            <thead><tr><th>Fecha</th><th>Libro</th><th>Páginas</th><th>Tiempo</th><th>Comentario</th><th></th></tr></thead>
            <tbody>
              ${sesiones
                .map(
                  (s) => `<tr>
                    <td class="num">${fechaCorta(s.fecha)}<br><span style="color:var(--tinta-suave);font-size:12px">${relativo(s.fecha)}</span></td>
                    <td><a href="#/libro/${encodeURIComponent(s.libro.id)}">${esc(s.libro.titulo)}</a></td>
                    <td class="num">${s.desde}–${s.hasta} <span style="color:var(--tinta-suave)">(${paginasDeSesion(s)})</span></td>
                    <td class="num">${s.minutos ? `${s.minutos} min` : '—'}</td>
                    <td>${esc(s.comentario || '')}</td>
                    <td class="acciones">
                      <button class="boton sutil chico" data-accion="editar-sesion" data-libro="${esc(s.libro.id)}" data-sesion="${esc(s.id)}">Editar</button>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>`
        : `<div class="vacio"><h3>Nada registrado todavía</h3>
             <p>Registrá tu primera sesión y empezá a construir la serie.</p>
             <button class="boton primario" data-accion="nueva-sesion">Registrar</button>
           </div>`
    }
  `;
}

// ─── vista: ajustes ──────────────────────────────────────────────────────────

function vistaAjustes() {
  const t = totales();
  return `
    <div class="encabezado">
      <h1>Ajustes</h1>
      <div class="bajada">${
        window.MODO_ALOJADO
          ? 'Tus notas se guardan en este navegador, en este dispositivo.'
          : 'Todo se guarda en <code>datos/biblioteca.json</code>, dentro del repositorio.'
      }</div>
    </div>

    <div style="max-width:560px">
      <label class="campo">
        <span>Tu nombre</span>
        <input type="text" id="ajuste-lector" value="${esc(S.datos.config?.lector || '')}" placeholder="Cómo querés que te salude el panel" />
      </label>
      <label class="campo">
        <span>Meta de páginas por día</span>
        <input type="number" id="ajuste-meta" value="${esc(S.datos.config?.metaPaginasDiarias || 0)}" />
      </label>

      <div class="tarjeta" style="margin-top:24px">
        <h3 style="margin-bottom:10px">Estado de la biblioteca</h3>
        <dl class="datos-libro">
          <dt>Libros</dt><dd>${t.libros} (${t.terminados} terminados, ${t.leyendo} en curso)</dd>
          <dt>Capítulos</dt><dd>${t.capitulos} con apuntes</dd>
          <dt>Conceptos</dt><dd>${t.conceptos}</dd>
          <dt>Citas</dt><dd>${t.citas}</dd>
          <dt>Páginas</dt><dd>${t.paginas}</dd>
          <dt>Revisión</dt><dd>#${S.datos.rev}</dd>
        </dl>
      </div>

      <div class="tarjeta" style="margin-top:14px">
        <h3 style="margin-bottom:8px">Respaldo</h3>
        <p style="font-size:13.5px;color:var(--tinta-media);margin:0 0 12px;line-height:1.65">
          ${
            window.MODO_ALOJADO
              ? `Como todo vive en este navegador, se pierde si borrás sus datos o cambiás de
                 dispositivo. Descargá el archivo cada tanto: con él recuperás todo acá, o lo
                 abrís en la versión de escritorio.`
              : `El servidor guarda una copia en <code>datos/respaldos/</code> cada vez que
                 escribís. Para llevarte todo en Markdown legible: <code>./filo exportar</code>.`
          }
        </p>
        <div class="fila" style="gap:8px;flex-wrap:wrap">
          <button class="boton" data-accion="descargar-json">Descargar mis notas</button>
          <button class="boton" data-accion="importar-json">Cargar desde un archivo</button>
        </div>
        <input type="file" id="entrada-archivo" accept="application/json,.json" class="oculto" />
      </div>

      <div class="tarjeta" style="margin-top:14px">
        <h3 style="margin-bottom:8px">Atajos</h3>
        <dl class="datos-libro">
          <dt>Ctrl/⌘ K</dt><dd>Buscar en todo</dd>
          <dt>S</dt><dd>Nueva sesión</dd>
          <dt>N</dt><dd>Nuevo libro</dd>
          <dt>Esc</dt><dd>Cerrar</dd>
        </dl>
      </div>
    </div>
  `;
}

// ─── editor de prosa ─────────────────────────────────────────────────────────

/** Devuelve el HTML de un bloque editable. La conexión con el modelo se hace
 *  después, en conectarEditores(), a través de la referencia `ref`. */
function editorProsa(ref, rotulo, valor, marcador) {
  const tiene = (valor || '').trim().length > 0;
  return `<div class="bloque-editor" data-editor="${esc(ref)}">
    <div class="barra-editor"><span class="titulito">${rotulo}</span></div>
    <div class="zona-lectura prosa-render ${tiene ? '' : 'vacia'}" data-zona>
      ${tiene ? md(valor) : esc(marcador)}
    </div>
  </div>`;
}

function resolverRef(ref) {
  const [tipo, ...resto] = ref.split(':');
  if (tipo === 'libro') {
    const [libroId, campo] = resto;
    const libro = S.datos.libros.find((l) => l.id === libroId);
    return libro ? { objeto: libro, campo } : null;
  }
  if (tipo === 'cap') {
    const [libroId, capId, campo] = resto;
    const libro = S.datos.libros.find((l) => l.id === libroId);
    const cap = libro && (libro.capitulos || []).find((c) => c.id === capId);
    return cap ? { objeto: cap, campo } : null;
  }
  if (tipo === 'concepto') {
    const [conceptoId, campo] = resto;
    const concepto = S.datos.conceptos.find((c) => c.id === conceptoId);
    return concepto ? { objeto: concepto, campo } : null;
  }
  return null;
}

function conectarEditores(raiz) {
  for (const bloque of $$('[data-editor]', raiz)) {
    const zona = $('[data-zona]', bloque);
    if (!zona) continue;
    zona.addEventListener('click', (ev) => {
      if (ev.target.closest('a')) return;
      abrirEditor(bloque);
    });
  }
}

function abrirEditor(bloque) {
  const ref = bloque.dataset.editor;
  const destino = resolverRef(ref);
  if (!destino) return;
  const zona = $('[data-zona]', bloque);
  const marcador = zona.classList.contains('vacia') ? zona.textContent.trim() : '';

  const area = document.createElement('textarea');
  area.className = 'prosa';
  area.value = destino.objeto[destino.campo] || '';
  area.placeholder = marcador || 'Escribí acá…';
  area.rows = 4;

  const ajustar = () => {
    area.style.height = 'auto';
    area.style.height = `${Math.max(110, area.scrollHeight + 4)}px`;
  };

  area.addEventListener('input', () => {
    destino.objeto[destino.campo] = area.value;
    if (destino.objeto.actualizado !== undefined) destino.objeto.actualizado = new Date().toISOString();
    ajustar();
    guardar();
  });

  area.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      area.blur();
    }
  });

  area.addEventListener('blur', () => {
    guardar({ inmediato: true });
    const valor = destino.objeto[destino.campo];
    const tiene = (valor || '').trim().length > 0;
    const nueva = document.createElement('div');
    nueva.className = `zona-lectura prosa-render ${tiene ? '' : 'vacia'}`;
    nueva.setAttribute('data-zona', '');
    nueva.innerHTML = tiene ? md(valor) : esc(marcador);
    area.replaceWith(nueva);
    nueva.addEventListener('click', (ev) => {
      if (ev.target.closest('a')) return;
      abrirEditor(bloque);
    });
  });

  zona.replaceWith(area);
  ajustar();
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
}

// ─── modal ───────────────────────────────────────────────────────────────────

function abrirModal(titulo, cuerpoHTML, alConfirmar, { rotuloConfirmar = 'Guardar' } = {}) {
  const telon = $('#telon-modal');
  $('#modal').innerHTML = `
    <h2>${titulo}</h2>
    <form id="form-modal">
      ${cuerpoHTML}
      <div class="acciones-modal">
        <button type="button" class="boton" data-cerrar>Cancelar</button>
        <button type="submit" class="boton primario">${rotuloConfirmar}</button>
      </div>
    </form>`;
  telon.classList.remove('oculto');

  const form = $('#form-modal');
  const primero = form.querySelector('input, textarea, select');
  if (primero) setTimeout(() => primero.focus(), 30);

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const datos = Object.fromEntries(new FormData(form).entries());
    const cerrar = alConfirmar(datos);
    if (cerrar !== false) cerrarModal();
  });
  $('[data-cerrar]', form).addEventListener('click', cerrarModal);
  // Ctrl+Enter envía desde cualquier textarea.
  form.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') form.requestSubmit();
  });
}

function cerrarModal() {
  $('#telon-modal').classList.add('oculto');
  $('#modal').innerHTML = '';
}

$('#telon-modal').addEventListener('click', (ev) => {
  if (ev.target.id === 'telon-modal') cerrarModal();
});

const campoTexto = (nombre, rotulo, valor = '', tipo = 'text', extra = '') =>
  `<label class="campo"><span>${rotulo}</span>
    <input type="${tipo}" name="${nombre}" value="${esc(valor)}" ${extra} /></label>`;

const campoArea = (nombre, rotulo, valor = '', marcador = '') =>
  `<label class="campo"><span>${rotulo}</span>
    <textarea name="${nombre}" placeholder="${esc(marcador)}">${esc(valor)}</textarea></label>`;

// ─── acciones ────────────────────────────────────────────────────────────────

function nuevoLibro() {
  abrirModal(
    'Libro nuevo',
    `${campoTexto('titulo', 'Título', '', 'text', 'required')}
     ${campoTexto('autor', 'Autor')}
     <div class="rejilla-campos">
       ${campoTexto('anioObra', 'Año de la obra', '', 'number')}
       ${campoTexto('paginas', 'Páginas totales', '', 'number')}
     </div>
     <div class="rejilla-campos">
       ${campoTexto('editorial', 'Editorial')}
       ${campoTexto('traductor', 'Traductor')}
     </div>
     <label class="campo"><span>Estado</span>
       <select name="estado">
         <option value="leyendo">Leyendo</option>
         <option value="por-leer">Por leer</option>
         <option value="terminado">Terminado</option>
       </select>
     </label>
     ${campoTexto('corrientes', 'Corrientes (separadas por coma)')}
     ${campoArea('porQue', 'Por qué lo leés', '', 'Opcional, pero dentro de un año lo vas a agradecer.')}`,
    (d) => {
      if (!d.titulo.trim()) return false;
      let id = slug(`${d.autor}-${d.titulo}`) || nid('libro');
      while (S.datos.libros.some((l) => l.id === id)) id += '-2';
      const libro = {
        id,
        titulo: d.titulo.trim(),
        subtitulo: '',
        autor: d.autor.trim(),
        anioObra: Number(d.anioObra) || null,
        editorial: d.editorial.trim(),
        traductor: d.traductor.trim(),
        edicion: '',
        paginas: Number(d.paginas) || 0,
        paginaActual: 0,
        estado: d.estado,
        corrientes: d.corrientes ? d.corrientes.split(',').map((s) => s.trim()).filter(Boolean) : [],
        etiquetas: [],
        fechaInicio: d.estado === 'leyendo' ? hoyISO() : '',
        fechaFin: d.estado === 'terminado' ? hoyISO() : '',
        valoracion: 0,
        dificultad: 0,
        porQue: d.porQue.trim(),
        balance: '',
        siguientes: '',
        capitulos: [],
        sesiones: [],
        citas: [],
        creado: new Date().toISOString(),
        actualizado: new Date().toISOString(),
      };
      S.datos.libros.push(libro);
      guardar({ inmediato: true });
      ir(`libro/${encodeURIComponent(id)}`);
      avisar('Libro agregado');
    },
    { rotuloConfirmar: 'Agregar' }
  );
}

function nuevaSesion(libroId, sesionId) {
  const candidatos = S.datos.libros.filter((l) => l.estado === 'leyendo' || l.estado === 'pausado');
  const lista = candidatos.length ? candidatos : S.datos.libros;
  if (!lista.length) {
    avisar('Primero agregá un libro', true);
    return;
  }
  const libro = S.datos.libros.find((l) => l.id === libroId) || lista[0];
  const sesion = sesionId ? (libro.sesiones || []).find((s) => s.id === sesionId) : null;

  abrirModal(
    sesion ? 'Editar sesión' : 'Sesión de lectura',
    `<label class="campo"><span>Libro</span>
       <select name="libroId" ${sesion ? 'disabled' : ''}>
         ${lista
           .map(
             (l) => `<option value="${esc(l.id)}" ${l.id === libro.id ? 'selected' : ''}>
               ${esc(l.titulo)}${l.autor ? ` — ${esc(l.autor)}` : ''}
             </option>`
           )
           .join('')}
       </select>
     </label>
     <div class="rejilla-campos">
       ${campoTexto('fecha', 'Fecha', sesion ? sesion.fecha : hoyISO(), 'date')}
       ${campoTexto('minutos', 'Minutos', sesion ? sesion.minutos : '', 'number', 'min="0"')}
     </div>
     <div class="rejilla-campos">
       ${campoTexto('desde', 'Desde la página', sesion ? sesion.desde : (libro.paginaActual || 0) + 1, 'number')}
       ${campoTexto('hasta', 'Hasta la página', sesion ? sesion.hasta : '', 'number')}
     </div>
     ${campoArea('comentario', 'Comentario', sesion ? sesion.comentario : '', 'Qué pasó en esta sesión: dónde te trabaste, qué te sorprendió.')}`,
    (d) => {
      const destino = S.datos.libros.find((l) => l.id === (sesion ? libro.id : d.libroId));
      if (!destino) return false;
      const registro = {
        id: sesion ? sesion.id : nid('ses'),
        fecha: d.fecha || hoyISO(),
        desde: Number(d.desde) || 0,
        hasta: Number(d.hasta) || Number(d.desde) || 0,
        minutos: Number(d.minutos) || 0,
        comentario: d.comentario.trim(),
      };
      if (sesion) {
        Object.assign(sesion, registro);
      } else {
        destino.sesiones.push(registro);
      }
      destino.sesiones.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      if (registro.hasta > (destino.paginaActual || 0)) destino.paginaActual = registro.hasta;
      if (!destino.fechaInicio) destino.fechaInicio = registro.fecha;
      if (destino.estado === 'por-leer' || destino.estado === 'pausado') destino.estado = 'leyendo';
      destino.actualizado = new Date().toISOString();

      guardar({ inmediato: true });
      render();
      avisar(`${paginasDeSesion(registro)} páginas registradas`);

      if (destino.paginas && destino.paginaActual >= destino.paginas && destino.estado !== 'terminado') {
        setTimeout(() => {
          if (confirm(`Llegaste al final de «${destino.titulo}». ¿Marcarlo como terminado?`)) {
            destino.estado = 'terminado';
            destino.fechaFin = hoyISO();
            guardar({ inmediato: true });
            ir(`libro/${encodeURIComponent(destino.id)}/balance`);
            render();
          }
        }, 260);
      }
    },
    { rotuloConfirmar: sesion ? 'Guardar' : 'Registrar' }
  );
}

function nuevaCita(libroId, capituloId, citaId) {
  const libro = S.datos.libros.find((l) => l.id === libroId);
  if (!libro) return;
  const cita = citaId ? (libro.citas || []).find((c) => c.id === citaId) : null;
  const caps = libro.capitulos || [];

  abrirModal(
    cita ? 'Editar cita' : 'Cita',
    `${campoArea('texto', 'Texto citado', cita ? cita.texto : '', 'Copiá el pasaje tal cual está en el libro.')}
     <div class="rejilla-campos">
       ${campoTexto('pagina', 'Página', cita ? cita.pagina : '', 'number')}
       ${
         caps.length
           ? `<label class="campo"><span>Lección</span>
               <select name="capituloId">
                 <option value="">—</option>
                 ${caps
                   .map(
                     (c) => `<option value="${esc(c.id)}" ${
                       (cita ? cita.capituloId : capituloId) === c.id ? 'selected' : ''
                     }>${esc(c.numero ? `${c.numero}. ` : '')}${esc(c.titulo)}</option>`
                   )
                   .join('')}
               </select>
             </label>`
           : ''
       }
     </div>
     ${campoArea('comentario', 'Tu comentario', cita ? cita.comentario : '', 'Qué te dice a vos. Esto queda claramente separado de lo que dijo el autor.')}
     ${campoTexto('etiquetas', 'Etiquetas (separadas por coma)', cita ? (cita.etiquetas || []).join(', ') : '')}`,
    (d) => {
      if (!d.texto.trim()) return false;
      const registro = {
        id: cita ? cita.id : nid('cita'),
        texto: d.texto.trim(),
        pagina: Number(d.pagina) || null,
        capituloId: d.capituloId || capituloId || null,
        comentario: d.comentario.trim(),
        etiquetas: d.etiquetas ? d.etiquetas.split(',').map((s) => s.trim()).filter(Boolean) : [],
      };
      if (cita) Object.assign(cita, registro);
      else libro.citas.push(registro);
      guardar({ inmediato: true });
      render();
      avisar('Cita guardada');
    }
  );
}

function nuevoConcepto(libroId, capituloId, conceptoId, nombreSugerido = '') {
  const concepto = conceptoId ? S.datos.conceptos.find((c) => c.id === conceptoId) : null;
  const libro = S.datos.libros.find((l) => l.id === (concepto ? concepto.libroId : libroId));
  const caps = libro ? libro.capitulos || [] : [];

  abrirModal(
    concepto ? 'Editar concepto' : 'Concepto',
    `${campoTexto('nombre', 'Nombre', concepto ? concepto.nombre : nombreSugerido, 'text', 'required')}
     ${campoArea('definicion', 'Definición breve', concepto ? concepto.definicion : '', 'En una o dos frases.')}
     <div class="rejilla-campos">
       <label class="campo"><span>Libro</span>
         <select name="libroId">
           <option value="">—</option>
           ${S.datos.libros
             .map(
               (l) => `<option value="${esc(l.id)}" ${
                 (concepto ? concepto.libroId : libroId) === l.id ? 'selected' : ''
               }>${esc(l.titulo)}</option>`
             )
             .join('')}
         </select>
       </label>
       ${campoTexto('pagina', 'Página', concepto ? concepto.pagina : '', 'number')}
     </div>
     ${
       caps.length
         ? `<label class="campo"><span>Lección</span>
             <select name="capituloId">
               <option value="">—</option>
               ${caps
                 .map(
                   (c) => `<option value="${esc(c.id)}" ${
                     (concepto ? concepto.capituloId : capituloId) === c.id ? 'selected' : ''
                   }>${esc(c.numero ? `${c.numero}. ` : '')}${esc(c.titulo)}</option>`
                 )
                 .join('')}
             </select>
           </label>`
         : ''
     }
     ${campoTexto('etiquetas', 'Etiquetas (separadas por coma)', concepto ? (concepto.etiquetas || []).join(', ') : '')}`,
    (d) => {
      if (!d.nombre.trim()) return false;
      const registro = {
        id: concepto ? concepto.id : nid('con'),
        nombre: d.nombre.trim(),
        definicion: d.definicion.trim(),
        desarrollo: concepto ? concepto.desarrollo || '' : '',
        libroId: d.libroId || null,
        capituloId: d.capituloId || capituloId || null,
        pagina: Number(d.pagina) || null,
        relacionados: concepto ? concepto.relacionados || [] : [],
        etiquetas: d.etiquetas ? d.etiquetas.split(',').map((s) => s.trim()).filter(Boolean) : [],
        creado: concepto ? concepto.creado : new Date().toISOString(),
        actualizado: new Date().toISOString(),
      };
      if (concepto) Object.assign(concepto, registro);
      else S.datos.conceptos.push(registro);
      guardar({ inmediato: true });
      if (!concepto) ir(`concepto/${encodeURIComponent(registro.id)}`);
      render();
      avisar('Concepto fichado');
    }
  );
}

function editarCapitulo(libroId, capId) {
  const libro = S.datos.libros.find((l) => l.id === libroId);
  const cap = capId ? (libro.capitulos || []).find((c) => c.id === capId) : null;

  abrirModal(
    cap ? 'Datos de la lección' : 'Lección nueva',
    `<div class="rejilla-campos">
       ${campoTexto('numero', 'Número', cap ? cap.numero : (libro.capitulos || []).length + 1)}
       ${campoTexto('titulo', 'Título', cap ? cap.titulo : '', 'text', 'required')}
     </div>
     <div class="rejilla-campos">
       ${campoTexto('paginaInicio', 'Página inicial', cap ? cap.paginaInicio : '', 'number')}
       ${campoTexto('paginaFin', 'Página final', cap ? cap.paginaFin : '', 'number')}
     </div>`,
    (d) => {
      if (!d.titulo.trim()) return false;
      const registro = {
        id: cap ? cap.id : nid('cap'),
        numero: d.numero.trim(),
        titulo: d.titulo.trim(),
        paginaInicio: Number(d.paginaInicio) || null,
        paginaFin: Number(d.paginaFin) || null,
        estado: cap ? cap.estado : 'pendiente',
        resumen: cap ? cap.resumen || '' : '',
        apuntes: cap ? cap.apuntes || '' : '',
        fecha: cap ? cap.fecha || '' : '',
      };
      if (cap) Object.assign(cap, registro);
      else {
        libro.capitulos.push(registro);
        S.capitulosAbiertos.add(registro.id);
      }
      guardar({ inmediato: true });
      render();
    }
  );
}

// ─── importación del índice ──────────────────────────────────────────────────

const ROMANOS = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };

function deRomano(texto) {
  const t = String(texto).toUpperCase();
  if (!/^[IVXLCDM]+$/.test(t)) return null;
  let total = 0;
  for (let i = 0; i < t.length; i += 1) {
    const actual = ROMANOS[t[i]];
    const siguiente = ROMANOS[t[i + 1]];
    total += siguiente && actual < siguiente ? -actual : actual;
  }
  return total;
}

/** Acepta «Lección VI. Título», «6 — Título», «Capítulo 3: Título»
 *  o simplemente una línea por capítulo. Detecta páginas al final. */
function parsearIndice(texto) {
  const salida = [];
  const lineas = String(texto)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  for (const linea of lineas) {
    let resto = linea.replace(/^(lecci[oó]n|cap[ií]tulo|cap\.?|parte|unidad)\s+/i, '');
    let numero = null;

    const conNumero = resto.match(/^([0-9]{1,3}|[IVXLCDM]{1,7})\s*[.．)\-–—:]\s*(.+)$/i);
    if (conNumero) {
      numero = /^[0-9]+$/.test(conNumero[1])
        ? Number(conNumero[1])
        : deRomano(conNumero[1]) ?? conNumero[1];
      resto = conNumero[2];
    } else {
      const soloNumero = resto.match(/^([0-9]{1,3})\s+(.+)$/);
      if (soloNumero) {
        numero = Number(soloNumero[1]);
        resto = soloNumero[2];
      }
    }

    let paginaInicio = null;
    let paginaFin = null;

    const rango = resto.match(/\(?\s*(?:pp?\.?\s*)?(\d{1,4})\s*[-–—]\s*(\d{1,4})\s*\)?\s*$/);
    const suelta = resto.match(/[.\s]{2,}(\d{1,4})\s*$/);
    if (rango) {
      paginaInicio = Number(rango[1]);
      paginaFin = Number(rango[2]);
      resto = resto.slice(0, rango.index);
    } else if (suelta) {
      paginaInicio = Number(suelta[1]);
      resto = resto.slice(0, suelta.index);
    }

    const titulo = resto.replace(/[.\s·—–-]+$/, '').trim();
    if (!titulo) continue;

    salida.push({
      numero: numero ?? salida.length + 1,
      titulo,
      paginaInicio,
      paginaFin,
    });
  }

  // Si el índice sólo trae página de inicio, se completa el fin con la
  // siguiente lección: así cada lección conoce su tramo.
  for (let i = 0; i < salida.length; i += 1) {
    if (!salida[i].paginaFin && salida[i].paginaInicio && salida[i + 1]?.paginaInicio) {
      salida[i].paginaFin = salida[i + 1].paginaInicio - 1;
    }
  }
  return salida;
}

function importarIndice(libroId) {
  const libro = S.datos.libros.find((l) => l.id === libroId);
  if (!libro) return;

  abrirModal(
    'Pegar el índice',
    `<p style="font-size:13.5px;color:var(--tinta-media);margin:0 0 14px;line-height:1.6">
       Una lección por línea, tal como figura en tu edición. Entiende
       <code>Lección VI. El realismo de las ideas</code>,
       <code>6 — Título</code> o títulos sueltos.
       Si la línea trae la página, la toma.
     </p>
     <label class="campo">
       <span>Índice</span>
       <textarea name="indice" rows="12" style="font-family:var(--mono);font-size:13px"
         placeholder="Lección I. El tema de la filosofía ..... 15&#10;Lección II. ...&#10;Lección III. ..."></textarea>
     </label>
     <label class="campo" style="display:flex;align-items:center;gap:8px">
       <input type="checkbox" name="reemplazar" style="width:auto" ${
         (libro.capitulos || []).length ? '' : 'checked'
       } />
       <span style="margin:0;text-transform:none;letter-spacing:0;font-size:13.5px;color:var(--tinta)">
         Reemplazar las lecciones que ya existen
       </span>
     </label>`,
    (d) => {
      const nuevos = parsearIndice(d.indice || '');
      if (!nuevos.length) {
        avisar('No se reconoció ninguna lección', true);
        return false;
      }
      const registros = nuevos.map((n) => ({
        id: nid('cap'),
        numero: n.numero,
        titulo: n.titulo,
        paginaInicio: n.paginaInicio,
        paginaFin: n.paginaFin,
        estado: 'pendiente',
        resumen: '',
        apuntes: '',
        fecha: '',
      }));

      if (d.reemplazar) libro.capitulos = registros;
      else libro.capitulos = (libro.capitulos || []).concat(registros);

      // Si el índice trae paginación y el libro no tenía total, lo deducimos.
      const ultima = registros[registros.length - 1];
      if (!libro.paginas && (ultima.paginaFin || ultima.paginaInicio)) {
        libro.paginas = ultima.paginaFin || ultima.paginaInicio;
      }

      guardar({ inmediato: true });
      render();
      avisar(`${registros.length} lecciones cargadas`);
    },
    { rotuloConfirmar: 'Importar' }
  );
}

// ─── paleta de búsqueda ──────────────────────────────────────────────────────

let marcado = 0;
let resultadosActuales = [];

function abrirPaleta() {
  $('#telon-paleta').classList.remove('oculto');
  const entrada = $('#paleta-entrada');
  entrada.value = '';
  buscarEnPaleta('');
  setTimeout(() => entrada.focus(), 20);
}

function cerrarPaleta() {
  $('#telon-paleta').classList.add('oculto');
}

function buscarEnPaleta(consulta) {
  const q = consulta.trim().toLowerCase();
  const resultados = [];

  const empujar = (tipo, rotulo, contexto, ruta, peso) =>
    resultados.push({ tipo, rotulo, contexto, ruta, peso });

  if (!q) {
    empujar('Acción', 'Registrar una sesión', 'S', '@sesion', 0);
    empujar('Acción', 'Agregar un libro', 'N', '@libro', 0);
    empujar('Acción', 'Fichar un concepto', '', '@concepto', 0);
    for (const l of S.datos.libros.filter((x) => x.estado === 'leyendo')) {
      empujar('Leyendo', l.titulo, l.autor, `libro/${encodeURIComponent(l.id)}`, 0);
    }
  } else {
    for (const l of S.datos.libros) {
      if (`${l.titulo} ${l.autor}`.toLowerCase().includes(q)) {
        empujar('Libro', l.titulo, l.autor, `libro/${encodeURIComponent(l.id)}`, 1);
      }
      for (const c of l.capitulos || []) {
        const heno = `${c.titulo} ${c.resumen} ${c.apuntes}`.toLowerCase();
        if (heno.includes(q)) {
          empujar(
            'Lección',
            `${c.numero ? `${c.numero}. ` : ''}${c.titulo}`,
            l.titulo,
            `libro/${encodeURIComponent(l.id)}/lecciones#${c.id}`,
            2
          );
        }
      }
      for (const cita of l.citas || []) {
        if (`${cita.texto} ${cita.comentario}`.toLowerCase().includes(q)) {
          empujar('Cita', textoPlano(cita.texto, 70), `${l.titulo} · p. ${cita.pagina || '?'}`,
            `libro/${encodeURIComponent(l.id)}/citas`, 3);
        }
      }
    }
    for (const c of S.datos.conceptos) {
      if (`${c.nombre} ${c.definicion} ${c.desarrollo}`.toLowerCase().includes(q)) {
        const libro = S.datos.libros.find((l) => l.id === c.libroId);
        empujar('Concepto', c.nombre, libro ? libro.titulo : '', `concepto/${encodeURIComponent(c.id)}`, 1);
      }
    }
  }

  resultados.sort((a, b) => a.peso - b.peso);
  resultadosActuales = resultados.slice(0, 40);
  marcado = 0;
  pintarResultados();
}

function pintarResultados() {
  $('#paleta-resultados').innerHTML = resultadosActuales.length
    ? resultadosActuales
        .map(
          (r, i) => `<div class="resultado ${i === marcado ? 'marcado' : ''}" data-indice="${i}">
            <span class="tipo">${r.tipo}</span>
            <span class="rotulo">${esc(r.rotulo)}</span>
            <span class="contexto">${esc(r.contexto || '')}</span>
          </div>`
        )
        .join('')
    : '<div class="resultado" style="color:var(--tinta-suave)">Sin resultados</div>';
}

function activarResultado(r) {
  if (!r) return;
  cerrarPaleta();
  if (r.ruta === '@sesion') return nuevaSesion();
  if (r.ruta === '@libro') return nuevoLibro();
  if (r.ruta === '@concepto') return nuevoConcepto();
  const [ruta, ancla] = r.ruta.split('#');
  if (ancla) S.capitulosAbiertos.add(ancla);
  ir(ruta);
  if (ancla) setTimeout(() => render(), 30);
}

$('#paleta-entrada').addEventListener('input', (ev) => buscarEnPaleta(ev.target.value));
$('#paleta-entrada').addEventListener('keydown', (ev) => {
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    marcado = Math.min(marcado + 1, resultadosActuales.length - 1);
    pintarResultados();
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    marcado = Math.max(marcado - 1, 0);
    pintarResultados();
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    activarResultado(resultadosActuales[marcado]);
  }
});
$('#paleta-resultados').addEventListener('click', (ev) => {
  const nodo = ev.target.closest('[data-indice]');
  if (nodo) activarResultado(resultadosActuales[Number(nodo.dataset.indice)]);
});
$('#telon-paleta').addEventListener('click', (ev) => {
  if (ev.target.id === 'telon-paleta') cerrarPaleta();
});

// ─── delegación de eventos ───────────────────────────────────────────────────

document.addEventListener('click', (ev) => {
  const enlaceConcepto = ev.target.closest('.enlace-concepto');
  if (enlaceConcepto) {
    ev.preventDefault();
    const nombre = enlaceConcepto.dataset.concepto;
    const existente = S.datos.conceptos.find(
      (c) => c.nombre.toLowerCase() === nombre.toLowerCase()
    );
    if (existente) ir(`concepto/${encodeURIComponent(existente.id)}`);
    else nuevoConcepto(S.ruta.vista === 'libro' ? S.ruta.id : null, null, null, nombre);
    return;
  }

  const disparador = ev.target.closest('[data-accion]');
  if (!disparador) return;
  const { accion, libro: libroId, cap: capId, sesion: sesionId, cita: citaId, concepto: conceptoId } =
    disparador.dataset;

  switch (accion) {
    case 'nuevo-libro':
      nuevoLibro();
      break;
    case 'nueva-sesion':
      nuevaSesion(libroId);
      break;
    case 'editar-sesion':
      nuevaSesion(libroId, sesionId);
      break;
    case 'borrar-sesion': {
      const libro = S.datos.libros.find((l) => l.id === libroId);
      if (libro && confirm('¿Borrar esta sesión?')) {
        libro.sesiones = libro.sesiones.filter((s) => s.id !== sesionId);
        guardar({ inmediato: true });
        render();
      }
      break;
    }
    case 'nueva-cita':
      nuevaCita(libroId);
      break;
    case 'cita-en-capitulo':
      nuevaCita(libroId, capId);
      break;
    case 'editar-cita':
      nuevaCita(libroId, null, citaId);
      break;
    case 'borrar-cita': {
      const libro = S.datos.libros.find((l) => l.id === libroId);
      if (libro && confirm('¿Borrar esta cita?')) {
        libro.citas = libro.citas.filter((c) => c.id !== citaId);
        guardar({ inmediato: true });
        render();
      }
      break;
    }
    case 'nuevo-concepto':
      nuevoConcepto(libroId);
      break;
    case 'concepto-en-capitulo':
      nuevoConcepto(libroId, capId);
      break;
    case 'editar-concepto':
      nuevoConcepto(null, null, conceptoId);
      break;
    case 'borrar-concepto':
      if (confirm('¿Borrar este concepto?')) {
        S.datos.conceptos = S.datos.conceptos.filter((c) => c.id !== conceptoId);
        guardar({ inmediato: true });
        ir('conceptos');
      }
      break;
    case 'nuevo-capitulo':
      editarCapitulo(libroId, null);
      break;
    case 'editar-capitulo':
      ev.stopPropagation();
      editarCapitulo(libroId, capId);
      break;
    case 'importar-indice':
      importarIndice(libroId);
      break;
    case 'borrar-capitulo': {
      const libro = S.datos.libros.find((l) => l.id === libroId);
      if (libro && confirm('¿Borrar esta lección con todos sus apuntes?')) {
        libro.capitulos = libro.capitulos.filter((c) => c.id !== capId);
        guardar({ inmediato: true });
        render();
      }
      break;
    }
    case 'alternar-capitulo':
      if (S.capitulosAbiertos.has(capId)) S.capitulosAbiertos.delete(capId);
      else S.capitulosAbiertos.add(capId);
      render();
      break;
    case 'alternar-leido': {
      ev.stopPropagation();
      const libro = S.datos.libros.find((l) => (l.capitulos || []).some((c) => c.id === capId));
      const cap = libro && libro.capitulos.find((c) => c.id === capId);
      if (cap) {
        cap.estado = cap.estado === 'leido' ? 'pendiente' : 'leido';
        if (cap.estado === 'leido' && !cap.fecha) cap.fecha = hoyISO();
        guardar({ inmediato: true });
        render();
      }
      break;
    }
    case 'borrar-libro': {
      const libro = S.datos.libros.find((l) => l.id === libroId);
      if (
        libro &&
        confirm(`¿Borrar «${libro.titulo}» con sus sesiones, citas y apuntes? No se puede deshacer.`)
      ) {
        S.datos.libros = S.datos.libros.filter((l) => l.id !== libroId);
        S.datos.conceptos = S.datos.conceptos.filter((c) => c.libroId !== libroId);
        guardar({ inmediato: true });
        ir('biblioteca');
      }
      break;
    }
    case 'descargar-json':
      descargarNotas();
      break;
    case 'importar-json':
      $('#entrada-archivo')?.click();
      break;
    default:
      break;
  }
});

// filtros, búsquedas y campos de la ficha
document.addEventListener('input', (ev) => {
  const t = ev.target;

  if (t.id === 'buscar-libros') {
    S.busquedaBiblioteca = t.value;
    const foco = t.selectionStart;
    render();
    const nuevo = $('#buscar-libros');
    if (nuevo) {
      nuevo.focus();
      nuevo.setSelectionRange(foco, foco);
    }
    return;
  }
  if (t.id === 'buscar-conceptos') {
    S.busquedaConceptos = t.value;
    const foco = t.selectionStart;
    render();
    const nuevo = $('#buscar-conceptos');
    if (nuevo) {
      nuevo.focus();
      nuevo.setSelectionRange(foco, foco);
    }
    return;
  }
  if (t.id === 'ajuste-lector') {
    S.datos.config.lector = t.value;
    guardar();
    renderLateral();
    return;
  }
  if (t.id === 'ajuste-meta') {
    S.datos.config.metaPaginasDiarias = Number(t.value) || 0;
    guardar();
    return;
  }

  if (t.dataset.libroCampo) {
    const libro = S.datos.libros.find((l) => l.id === t.dataset.libro);
    if (!libro) return;
    const campo = t.dataset.libroCampo;
    libro[campo] = t.type === 'number' ? Number(t.value) || 0 : t.value;
    libro.actualizado = new Date().toISOString();
    guardar();
    return;
  }
  if (t.dataset.libroLista) {
    const libro = S.datos.libros.find((l) => l.id === t.dataset.libro);
    if (!libro) return;
    libro[t.dataset.libroLista] = t.value.split(',').map((s) => s.trim()).filter(Boolean);
    guardar();
  }
});

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset.libroCampo === 'estado') {
    const libro = S.datos.libros.find((l) => l.id === t.dataset.libro);
    if (!libro) return;
    libro.estado = t.value;
    if (t.value === 'terminado' && !libro.fechaFin) libro.fechaFin = hoyISO();
    if (t.value === 'leyendo' && !libro.fechaInicio) libro.fechaInicio = hoyISO();
    guardar({ inmediato: true });
    render();
  }
});

document.addEventListener('click', (ev) => {
  const filtro = ev.target.closest('[data-filtro]');
  if (filtro) {
    S.filtroBiblioteca = filtro.dataset.filtro;
    render();
    return;
  }
  const estrella = ev.target.closest('.estrellas span');
  if (estrella) {
    const contenedor = estrella.closest('.estrellas');
    const libro = S.datos.libros.find((l) => l.id === contenedor.dataset.libro);
    if (!libro) return;
    const valor = Number(estrella.dataset.valor);
    libro[contenedor.dataset.campo] = libro[contenedor.dataset.campo] === valor ? 0 : valor;
    guardar({ inmediato: true });
    render();
  }
});

// ─── llevarse y traer las notas ──────────────────────────────────────────────

async function descargarNotas() {
  const nombre = `biblioteca-filosofia-${hoyISO()}.json`;
  const contenido = JSON.stringify(S.datos, null, 2);

  // Publicada, el guardado pasa por el lector, que confirma o rechaza.
  if (window.claude && window.claude.downloads) {
    try {
      await window.claude.downloads.save({ filename: nombre, data: contenido });
      avisar('Notas descargadas');
    } catch (err) {
      if (err.code === 'declined') return;
      if (err.code === 'too_large') avisar('El archivo pasa el límite de 16 MB', true);
      else if (err.code === 'rate_limited') avisar('Esperá unos segundos y probá de nuevo', true);
      else avisar('No se pudo descargar acá. Copiá el archivo desde la versión de escritorio.', true);
    }
    return;
  }

  const blob = new Blob([contenido], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
  avisar('Notas descargadas');
}

document.addEventListener('change', (ev) => {
  if (ev.target.id !== 'entrada-archivo') return;
  const archivo = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!archivo) return;

  const lector = new FileReader();
  lector.onerror = () => avisar('No se pudo leer el archivo', true);
  lector.onload = () => {
    let entrante;
    try {
      entrante = JSON.parse(lector.result);
    } catch {
      avisar('Ese archivo no es un respaldo válido', true);
      return;
    }
    if (!entrante || !Array.isArray(entrante.libros)) {
      avisar('Ese archivo no tiene la forma de un respaldo de la biblioteca', true);
      return;
    }
    const actuales = S.datos.libros.length;
    const aviso =
      `El archivo trae ${plural(entrante.libros.length, 'libro', 'libros')} y ` +
      `${plural((entrante.conceptos || []).length, 'concepto', 'conceptos')}.\n\n` +
      `Va a reemplazar ${plural(actuales, 'libro', 'libros')} que tenés ahora. ¿Seguimos?`;
    if (!confirm(aviso)) return;

    const rev = S.datos.rev;
    S.datos = entrante;
    S.datos.rev = rev;
    S.datos.libros ||= [];
    S.datos.conceptos ||= [];
    S.datos.config ||= { lector: '', metaPaginasDiarias: 15 };
    for (const libro of S.datos.libros) {
      libro.capitulos ||= [];
      libro.sesiones ||= [];
      libro.citas ||= [];
    }
    S.capitulosAbiertos.clear();
    guardar({ inmediato: true });
    render();
    avisar('Notas cargadas');
  };
  lector.readAsText(archivo);
});

// ─── atajos ──────────────────────────────────────────────────────────────────

document.addEventListener('keydown', (ev) => {
  const escribiendo = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName);

  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
    ev.preventDefault();
    abrirPaleta();
    return;
  }
  if (ev.key === 'Escape') {
    cerrarPaleta();
    cerrarModal();
    return;
  }
  if (escribiendo || ev.metaKey || ev.ctrlKey || ev.altKey) return;

  if (ev.key.toLowerCase() === 's') {
    ev.preventDefault();
    nuevaSesion(S.ruta.vista === 'libro' ? S.ruta.id : null);
  } else if (ev.key.toLowerCase() === 'n') {
    ev.preventDefault();
    nuevoLibro();
  }
});

// ─── tema ────────────────────────────────────────────────────────────────────

function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;
  localStorage.setItem('tema-filosofia', tema);
}

// Publicada, la página sigue el tema del lector y no lleva interruptor propio.
const botonTema = $('#btn-tema');
if (botonTema) {
  botonTema.addEventListener('click', () => {
    aplicarTema(document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro');
  });
}
$('#btn-buscar').addEventListener('click', abrirPaleta);

// ─── arranque ────────────────────────────────────────────────────────────────

(async function iniciar() {
  if (!window.TEMA_PLATAFORMA) {
    const guardado = localStorage.getItem('tema-filosofia');
    aplicarTema(
      guardado || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro')
    );
  }

  try {
    await cargar();
  } catch (err) {
    document.body.innerHTML = `<div style="padding:60px;font-family:system-ui">
      <h1>No pude leer los datos</h1>
      <p>${esc(err.message)}. ¿Está corriendo <code>./filo</code>?</p></div>`;
    return;
  }

  S.ruta = leerRuta();
  render();
})();
