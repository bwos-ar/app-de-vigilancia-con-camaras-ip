import net from 'node:net';
import { SeparadorJpeg } from './jpeg.js';
import { buscarFfmpeg, lanzarFfmpeg } from '../ffmpeg.js';
import { resolverLocal } from '../net.js';
import { ErrorUsuario, ocultarSecretos } from '../errores.js';
import { urlActiva } from '../camaras.js';

export const SIN_FFMPEG = 'Para ver cámaras RTSP falta ffmpeg. Instalalo (o volvé a correr «npm install») y reiniciá Garita.';

// ffmpeg sigue las redirecciones RTSP por su cuenta. Este puente hace que solo hable con
// la IP que validamos y corta si la cámara intenta mandarlo a otro lado.
export function abrirPuente(ip, puerto, alError) {
  const sockets = new Set();
  const servidor = net.createServer((cliente) => {
    const camara = net.connect({ host: ip, port: puerto });
    let enSaludo = true;
    const cerrar = () => {
      cliente.destroy();
      camara.destroy();
    };
    for (const s of [cliente, camara]) {
      sockets.add(s);
      s.on('close', () => {
        sockets.delete(s);
        cerrar();
      });
    }
    camara.setTimeout(8000, () => {
      if (camara.connecting) {
        alError(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
        cerrar();
      }
    });
    camara.once('connect', () => camara.setTimeout(0));
    camara.on('error', (e) => {
      alError(e);
      cerrar();
    });
    cliente.on('error', cerrar);
    camara.on('data', (d) => {
      if (enSaludo) {
        if (d[0] === 0x24) enSaludo = false;
        else if (/(^|\n)RTSP\/\d\.\d 3\d\d/.test(d.toString('latin1'))) {
          alError(new ErrorUsuario('La cámara quiere redirigir a otra dirección y Garita no la sigue. Escribí la dirección final.'));
          cerrar();
          return;
        }
      }
      if (!cliente.write(d)) {
        camara.pause();
        cliente.once('drain', () => camara.resume());
      }
    });
    cliente.pipe(camara);
  });
  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', () => resolve({
      puerto: servidor.address().port,
      cerrar() {
        servidor.close();
        for (const s of sockets) s.destroy();
      },
    }));
  });
}

function explicar(salida, errorRed, u) {
  const donde = `${u.hostname}:${u.port || 554}`;
  if (errorRed instanceof ErrorUsuario) return errorRed;
  if (errorRed && ['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'EHOSTDOWN'].includes(errorRed.code)) return errorRed;
  if (/401|unauthorized|403|forbidden/i.test(salida)) return Object.assign(new Error('401'), { estadoHttp: 401 });
  if (/404|not found|454/i.test(salida)) return new ErrorUsuario(`La cámara en ${donde} responde, pero no tiene video en esa ruta. Probá con otra marca o con «Detectar automáticamente».`);
  if (/invalid data|could not find codec|does not contain any stream|400 bad/i.test(salida)) return new ErrorUsuario(`La dirección ${donde} existe, pero no entrega video. Revisá el puerto y la ruta.`);
  return new ErrorUsuario(`No se pudo abrir el video de ${donde}. Revisá que la cámara tenga RTSP activado.`);
}

export function argumentosFfmpeg(entrada, calidad) {
  const ancho = calidad === 'alta' ? 1920 : 1280;
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    '-protocol_whitelist', 'rtsp,rtp,tcp',
    '-rtsp_transport', 'tcp',
    '-fflags', 'nobuffer', '-flags', 'low_delay',
    '-i', entrada,
    '-an', '-sn', '-dn',
    '-vf', `scale=w='min(${ancho},iw)':h=-2,format=yuvj420p`,
    '-r', '12', '-q:v', '5',
    '-f', 'mjpeg', 'pipe:1',
  ];
}

export function fuenteRtsp(cam, { alFrame, alFallar, resolver }) {
  let detenido = false;
  let proceso = null;
  let puente = null;
  let errorRed = null;
  const terminar = () => {
    proceso?.kill('SIGKILL');
    puente?.cerrar();
  };

  (async () => {
    if (!buscarFfmpeg()) throw new ErrorUsuario(SIN_FFMPEG);
    const u = new URL(urlActiva(cam));
    const ip = await resolverLocal(u.hostname, resolver);
    if (detenido) return;
    puente = await abrirPuente(ip, Number(u.port || 554), (e) => { errorRed ??= e; });
    if (detenido) return puente.cerrar();

    const local = new URL(u.href);
    local.hostname = '127.0.0.1';
    local.port = String(puente.puerto);
    if (cam.usuario || cam.clave) {
      local.username = encodeURIComponent(cam.usuario ?? '');
      local.password = encodeURIComponent(cam.clave ?? '');
    }
    proceso = lanzarFfmpeg(argumentosFfmpeg(local.href, cam.calidad), { stdio: ['ignore', 'pipe', 'pipe'] });
    const separador = new SeparadorJpeg();
    let salida = '';
    proceso.stdout.on('data', (d) => {
      for (const c of separador.agregar(d)) if (!detenido) alFrame(c);
    });
    proceso.stderr.on('data', (d) => {
      salida = (salida + d).slice(-4000);
    });
    proceso.on('close', () => {
      puente.cerrar();
      if (detenido) return;
      if (process.env.GARITA_DEBUG) console.error(ocultarSecretos(salida));
      alFallar(explicar(salida, errorRed, u));
    });
  })().catch((e) => {
    terminar();
    if (!detenido) alFallar(e);
  });

  return {
    detener() {
      detenido = true;
      terminar();
    },
  };
}
