import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const hijos = new Set();
let ruta;

export function buscarFfmpeg() {
  if (ruta !== undefined) return ruta;
  const funciona = (r) => spawnSync(r, ['-version'], { stdio: 'ignore', timeout: 8000, windowsHide: true }).status === 0;
  let incluido = null;
  try {
    incluido = require('ffmpeg-static');
  } catch {
    incluido = null;
  }
  ruta = [process.env.FFMPEG_PATH, incluido && fs.existsSync(incluido) ? incluido : null, 'ffmpeg'].find((r) => r && funciona(r)) ?? null;
  return ruta;
}

// Siempre con lista de argumentos (sin shell) y anotado para matarlo al salir.
export function lanzarFfmpeg(args, opciones) {
  const hijo = spawn(buscarFfmpeg(), args, { windowsHide: true, ...opciones });
  hijos.add(hijo);
  hijo.on('error', () => hijos.delete(hijo));
  hijo.on('close', () => hijos.delete(hijo));
  return hijo;
}

export function matarHijos() {
  for (const h of hijos) h.kill('SIGKILL');
  hijos.clear();
}
