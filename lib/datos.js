'use strict';

/**
 * Acceso al archivo de datos. Lo usan tanto el servidor web como el CLI `filo`,
 * para que los dos escriban exactamente igual (escritura atómica + respaldo).
 */

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const DIR_DATOS = path.join(RAIZ, 'datos');
const ARCHIVO = path.join(DIR_DATOS, 'biblioteca.json');
const DIR_RESPALDOS = path.join(DIR_DATOS, 'respaldos');
const MAX_RESPALDOS = 30;

const BASE = () => ({
  version: 1,
  rev: 1,
  config: { lector: '', metaPaginasDiarias: 15 },
  libros: [],
  conceptos: [],
});

function leer() {
  try {
    const datos = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8'));
    if (typeof datos.rev !== 'number') datos.rev = 1;
    if (!Array.isArray(datos.libros)) datos.libros = [];
    if (!Array.isArray(datos.conceptos)) datos.conceptos = [];
    if (!datos.config) datos.config = BASE().config;
    for (const libro of datos.libros) {
      if (!Array.isArray(libro.capitulos)) libro.capitulos = [];
      if (!Array.isArray(libro.sesiones)) libro.sesiones = [];
      if (!Array.isArray(libro.citas)) libro.citas = [];
    }
    return datos;
  } catch (err) {
    if (err.code === 'ENOENT') {
      const inicial = BASE();
      escribir(inicial);
      return inicial;
    }
    throw err;
  }
}

/** Escritura atómica: primero a un temporal, después rename. */
function escribir(datos) {
  fs.mkdirSync(DIR_DATOS, { recursive: true });
  const temporal = ARCHIVO + '.tmp';
  fs.writeFileSync(temporal, JSON.stringify(datos, null, 2) + '\n', 'utf8');
  fs.renameSync(temporal, ARCHIVO);
}

function respaldar() {
  if (!fs.existsSync(ARCHIVO)) return;
  fs.mkdirSync(DIR_RESPALDOS, { recursive: true });
  const sello = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(ARCHIVO, path.join(DIR_RESPALDOS, `biblioteca-${sello}.json`));

  const viejos = fs
    .readdirSync(DIR_RESPALDOS)
    .filter((n) => n.startsWith('biblioteca-'))
    .sort();
  for (const nombre of viejos.slice(0, Math.max(0, viejos.length - MAX_RESPALDOS))) {
    fs.unlinkSync(path.join(DIR_RESPALDOS, nombre));
  }
}

/** Lee, aplica el cambio y guarda subiendo `rev`. */
function actualizar(cambio) {
  const datos = leer();
  const resultado = cambio(datos);
  respaldar();
  datos.rev = (datos.rev || 1) + 1;
  escribir(datos);
  return resultado;
}

function hoy() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function ahora() {
  return new Date().toISOString();
}

/** Identificador legible y estable a partir de un título. */
function slug(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function id(prefijo) {
  return `${prefijo}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  ARCHIVO,
  DIR_DATOS,
  DIR_RESPALDOS,
  RAIZ,
  leer,
  escribir,
  respaldar,
  actualizar,
  hoy,
  ahora,
  slug,
  id,
};
