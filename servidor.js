#!/usr/bin/env node
'use strict';

/**
 * Servidor local de la biblioteca de filosofía.
 *
 * Sirve la aplicación web de /app y expone una API mínima sobre
 * datos/biblioteca.json, que es la única fuente de verdad.
 *
 * Sin dependencias externas: sólo módulos nativos de Node.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const bd = require('./lib/datos');

const DIR_APP = path.join(__dirname, 'app');

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function responderJSON(res, codigo, cuerpo) {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
    'Cache-Control': 'no-store',
  });
  res.end(texto);
}

function servirEstatico(res, rutaRelativa) {
  // Normalizar impide salir de /app con ../
  const limpia = path.normalize(rutaRelativa).replace(/^(\.\.[/\\])+/, '');
  const destino = path.join(DIR_APP, limpia);
  if (!destino.startsWith(DIR_APP)) {
    res.writeHead(403).end('Prohibido');
    return;
  }
  fs.readFile(destino, (err, contenido) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TIPOS[path.extname(destino)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(contenido);
  });
}

function leerCuerpo(req) {
  return new Promise((resolve, reject) => {
    let bruto = '';
    req.on('data', (trozo) => {
      bruto += trozo;
      if (bruto.length > 50 * 1024 * 1024) {
        reject(new Error('Cuerpo demasiado grande'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(bruto));
    req.on('error', reject);
  });
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ruta = url.pathname;

  if (ruta === '/api/datos' && req.method === 'GET') {
    try {
      return responderJSON(res, 200, bd.leer());
    } catch (err) {
      return responderJSON(res, 500, { error: err.message });
    }
  }

  if (ruta === '/api/datos' && req.method === 'PUT') {
    try {
      const entrante = JSON.parse(await leerCuerpo(req));
      const actual = bd.leer();

      // Control de concurrencia: si otra pestaña (o el CLI) guardó primero,
      // rechazamos en vez de pisar el trabajo ajeno.
      if (typeof entrante.rev === 'number' && entrante.rev !== actual.rev) {
        return responderJSON(res, 409, {
          error: 'conflicto',
          mensaje: 'Los datos cambiaron desde otra ventana. Recargá para no perder nada.',
          rev: actual.rev,
        });
      }

      bd.respaldar();
      entrante.rev = actual.rev + 1;
      bd.escribir(entrante);
      return responderJSON(res, 200, { ok: true, rev: entrante.rev });
    } catch (err) {
      return responderJSON(res, 400, { error: err.message });
    }
  }

  if (ruta === '/api/salud') {
    return responderJSON(res, 200, { ok: true, archivo: bd.ARCHIVO });
  }

  if (req.method !== 'GET') {
    res.writeHead(405).end('Método no permitido');
    return;
  }

  servirEstatico(res, ruta === '/' ? 'index.html' : ruta);
});

const PUERTO = Number(process.env.PUERTO || process.argv[2] || 4321);

servidor.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  El puerto ${PUERTO} ya está ocupado.`);
    console.error(`  Probá con otro:  ./filo servir ${PUERTO + 1}\n`);
    process.exit(1);
  }
  throw err;
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  const datos = bd.leer();
  const leyendo = datos.libros.filter((l) => l.estado === 'leyendo').length;
  console.log('');
  console.log('  ┌───────────────────────────────────────────────┐');
  console.log('  │  Biblioteca de filosofía                      │');
  console.log('  └───────────────────────────────────────────────┘');
  console.log('');
  console.log(`   →  http://localhost:${PUERTO}`);
  console.log('');
  console.log(
    `   ${datos.libros.length} libro(s) · ${leyendo} en curso · ${datos.conceptos.length} concepto(s)`
  );
  console.log('   Datos: datos/biblioteca.json');
  console.log('');
  console.log('   Ctrl+C para detener.');
  console.log('');
});
