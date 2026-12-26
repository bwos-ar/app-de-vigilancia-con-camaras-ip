import { ClienteCamara } from './http.js';
import { LectorMjpeg } from './mjpeg.js';
import { sondear } from './snapshot.js';
import { fuenteRtsp } from './rtsp.js';
import { urlActiva } from '../camaras.js';
import { ErrorUsuario } from '../errores.js';

// Según lo que conteste la cámara: video MJPEG o fotos sueltas.
function fuenteHttp(cam, { alFrame, alFallar, resolver }) {
  let detenido = false;
  const cliente = new ClienteCamara({ usuario: cam.usuario, clave: cam.clave, resolver });
  const url = urlActiva(cam);

  (async () => {
    const res = await cliente.pedir(url);
    if (detenido) return res.destroy();
    const tipo = String(res.headers['content-type'] ?? '').toLowerCase();
    if (tipo.startsWith('multipart/')) {
      const lector = new LectorMjpeg(res.headers['content-type']);
      res.on('data', (d) => {
        for (const c of lector.agregar(d)) if (!detenido) alFrame(c);
      });
      await new Promise((resolve, reject) => {
        res.on('end', resolve);
        res.on('error', reject);
        res.on('close', resolve);
      });
      throw new ErrorUsuario('La cámara cortó la transmisión.');
    }
    if (tipo.startsWith('image/jpeg') || tipo.startsWith('image/jpg')) {
      await sondear(cliente, url, res, alFrame, () => !detenido);
      return;
    }
    res.destroy();
    const corto = tipo.split(';')[0].slice(0, 40) || 'sin tipo';
    throw new ErrorUsuario(`La dirección responde, pero no es video (${corto}). Revisá la ruta: muchas cámaras usan /video.`);
  })().catch((e) => {
    if (!detenido) alFallar(e);
  });

  return {
    detener() {
      detenido = true;
      cliente.cerrar();
    },
  };
}

export function crearFuente(cam, opciones) {
  return urlActiva(cam).startsWith('rtsp:') ? fuenteRtsp(cam, opciones) : fuenteHttp(cam, opciones);
}

export function mensajeDeError(e, cam) {
  if (e instanceof ErrorUsuario) return e.message;
  let donde = 'la cámara';
  if (cam && cam.tipo !== 'equipo') {
    const u = new URL(urlActiva(cam));
    donde = `${u.hostname}:${u.port || { 'http:': 80, 'https:': 443, 'rtsp:': 554 }[u.protocol]}`;
  }
  if (e?.estadoHttp === 401 || e?.estadoHttp === 403) return 'Usuario o clave incorrectos. Revisá los datos de la cámara.';
  if (e?.estadoHttp === 404) return `La cámara en ${donde} responde, pero no tiene nada en esa ruta.`;
  if (e?.estadoHttp) return `La cámara en ${donde} contestó con un error (${e.estadoHttp}).`;
  return `No hubo respuesta en ${donde}. Revisá que la cámara esté prendida, en la misma red, y que la IP y el puerto sean esos.`;
}

export function probarCamara(cam, { resolver, espera = 14000, crear = crearFuente } = {}) {
  return new Promise((resolve, reject) => {
    let fuente = null;
    let terminado = false;
    const fin = (error, cuadro) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(reloj);
      fuente?.detener();
      if (error) reject(new ErrorUsuario(mensajeDeError(error, cam), 422));
      else resolve(cuadro);
    };
    const reloj = setTimeout(() => fin(new Error('timeout')), espera);
    fuente = crear(cam, { resolver, alFrame: (c) => fin(null, c), alFallar: (e) => fin(e) });
  });
}
