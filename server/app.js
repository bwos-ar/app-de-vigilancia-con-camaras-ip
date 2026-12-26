// Rutas HTTP: API, archivos estáticos y la página de aviso para conexiones sin cifrar.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { ErrorUsuario, ocultarSecretos } from './errores.js';
import { hostValido, origenValido, ipsLan } from './net.js';
import { cookieSesion, leerToken } from './auth.js';
import { construirCamara, MAX_CAMARAS, SENSIBILIDADES, limpiarHost, puertoValido, urlActiva } from './camaras.js';
import { probarCamara } from './sources/index.js';
import { detectarOnvif, buscarEnRed } from './ptz.js';

const PUBLICA = fileURLToPath(new URL('../public/', import.meta.url));
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function cabeceras(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

function responder(res, estado, datos) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(datos));
}

function textoPlano(res, estado, mensaje) {
  res.writeHead(estado, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(mensaje);
}

function leerJson(req, maximo = 64 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return reject(new ErrorUsuario('Se esperaba JSON.', 415));
    const partes = [];
    let total = 0;
    req.on('data', (d) => {
      total += d.length;
      if (total > maximo) {
        partes.length = 0;
        reject(new ErrorUsuario('El pedido es demasiado grande.', 413));
      } else {
        partes.push(d);
      }
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(partes).toString('utf8') || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('no es un objeto');
        resolve(v);
      } catch {
        reject(new ErrorUsuario('No se entendió el pedido.'));
      }
    });
    req.on('error', reject);
  });
}

export function rutaEstatica(url) {
  let ruta;
  try {
    ruta = decodeURIComponent(url.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (ruta.includes('\0') || ruta.includes('\\')) return null;
  if (ruta === '/') ruta = '/index.html';
  if (ruta === '/emisor' || ruta === '/emisor/') ruta = '/emisor.html';
  if (ruta.split('/').some((p) => p.startsWith('.'))) return null;
  const completa = path.resolve(PUBLICA, `.${ruta}`);
  return completa.startsWith(PUBLICA) ? completa : null;
}

function servirArchivo(req, res) {
  const archivo = rutaEstatica(req.url);
  const tipo = archivo && TIPOS[path.extname(archivo)];
  if (!tipo) return textoPlano(res, 404, 'No existe.');
  fs.readFile(archivo, (error, datos) => {
    if (error) return textoPlano(res, 404, 'No existe.');
    res.writeHead(200, { 'Content-Type': tipo, 'Content-Length': datos.length, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : datos);
  });
}

function paginaAviso(req, res, puertoHttps) {
  const host = new URL(`http://${req.headers.host}`).hostname;
  const ruta = req.url.startsWith('/emisor') ? '/emisor' : '/';
  const destino = `https://${host}:${puertoHttps}${ruta}`.replace(/[<>"'&]/g, '');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html>
<html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Garita</title>
<style>body{margin:0;background:#1c272d;color:#e8eef0;font:18px/1.5 system-ui,sans-serif;padding:32px 20px}main{max-width:32rem;margin:0 auto}h1{font-size:26px;line-height:1.2}p{color:#a9bac2}b{color:#e8eef0}a{display:block;text-align:center;background:#e8eef0;color:#1c272d;font-weight:600;text-decoration:none;padding:14px;border-radius:12px;margin-top:24px}</style></head>
<body><main><h1>Entrá a Garita por la conexión segura</h1>
<p>Tu navegador va a mostrar un aviso de <b>«La conexión no es privada»</b>. Es normal: el certificado lo generó tu propia PC.</p>
<p>Tocá <b>«Configuración avanzada»</b> y después <b>«Continuar»</b>.</p>
<a href="${destino}">Abrir Garita</a></main></body></html>`);
}

export function crearManejador(ctx) {
  const { auth, camaras, guardar, buscar, hub, motor, conexiones, detector, avisos, eventos, esLocal, puertos, resolver } = ctx;
  let buscando = null;
  let pruebas = 0;

  const vistas = () => camaras.map((c) => conexiones.vista(c));
  const estadoAvisos = () => ({ ...avisos.publico(), disponible: detector.disponible });

  async function conLimite(tarea) {
    if (pruebas >= 3) throw new ErrorUsuario('Hay otras pruebas en curso. Esperá unos segundos.', 429);
    pruebas += 1;
    try {
      return await tarea();
    } finally {
      pruebas -= 1;
    }
  }

  async function apiCamaras(req, res, ruta, metodo) {
    if (metodo === 'GET' && ruta === '/api/camaras') return responder(res, 200, { camaras: vistas() });

    if (metodo === 'POST' && ruta === '/api/camaras') {
      const cam = await construirCamara(await leerJson(req), null, { resolver });
      if (camaras.length >= MAX_CAMARAS) throw new ErrorUsuario(`Ya hay ${MAX_CAMARAS} cámaras guardadas. Eliminá una para agregar otra.`);
      camaras.push(cam);
      guardar();
      conexiones.avisarCamaras();
      return responder(res, 201, { camara: conexiones.vista(cam) });
    }

    const vigilar = /^\/api\/camaras\/([a-f0-9]{8})\/avisos$/.exec(ruta);
    if (vigilar && metodo === 'PUT') {
      const datos = await leerJson(req);
      const cam = buscar(vigilar[1]);
      if (!cam) throw new ErrorUsuario('Esa cámara ya no existe.', 404);
      if (datos.avisar && !detector.disponible) throw new ErrorUsuario('Para detectar movimiento falta ffmpeg en la PC.');
      if ('avisar' in datos) cam.avisar = Boolean(datos.avisar);
      if (SENSIBILIDADES.includes(datos.sensibilidad)) cam.sensibilidad = datos.sensibilidad;
      guardar();
      detector.sincronizar();
      conexiones.avisarCamaras();
      return responder(res, 200, { camara: conexiones.vista(cam) });
    }

    const uno = /^\/api\/camaras\/([a-f0-9]{8})$/.exec(ruta);
    if (uno && (metodo === 'PUT' || metodo === 'DELETE')) {
      const datos = metodo === 'PUT' ? await leerJson(req) : null;
      const anterior = buscar(uno[1]);
      if (!anterior) throw new ErrorUsuario('Esa cámara ya no existe.', 404);
      if (metodo === 'DELETE') {
        detector.quitar(anterior.id);
        await motor.olvidar(anterior.id);
        const i = camaras.indexOf(anterior);
        if (i >= 0) camaras.splice(i, 1);
        guardar();
        hub.eliminar(anterior.id);
        conexiones.olvidarCamara(anterior.id);
        conexiones.avisarCamaras();
        return responder(res, 200, { ok: true });
      }
      const cam = await construirCamara(datos, anterior, { resolver });
      await motor.olvidar(anterior.id);
      const i = camaras.findIndex((c) => c.id === cam.id);
      if (i < 0) throw new ErrorUsuario('Esa cámara ya no existe.', 404);
      camaras[i] = cam;
      guardar();
      // Renombrar no tiene que cortar el video.
      const cambio = cam.tipo !== 'equipo' && (urlActiva(cam) !== urlActiva(anterior) || cam.usuario !== anterior.usuario || cam.clave !== anterior.clave);
      if (cambio || cam.tipo === 'equipo') hub.actualizar(cam.id);
      detector.sincronizar();
      conexiones.avisarCamaras();
      return responder(res, 200, { camara: conexiones.vista(cam) });
    }

    if (metodo === 'POST' && ruta === '/api/probar') {
      const datos = await leerJson(req);
      const anterior = datos.id ? buscar(datos.id) : null;
      const cam = await construirCamara({ ...datos, nombre: datos.nombre || 'Prueba' }, anterior, { resolver });
      if (cam.tipo === 'equipo') throw new ErrorUsuario('La cámara de un equipo se prueba desde ese equipo.');
      const cuadro = await conLimite(() => probarCamara(cam, { resolver }));
      return responder(res, 200, { imagen: `data:image/jpeg;base64,${cuadro.toString('base64')}` });
    }

    if (metodo === 'POST' && ruta === '/api/onvif/detectar') {
      const datos = await leerJson(req);
      const anterior = datos.id ? buscar(datos.id) : null;
      const host = limpiarHost(datos.host);
      let puerto = puertoValido(datos.onvifPuerto, null);
      const usuario = String(datos.usuario ?? '').trim();
      let clave = String(datos.clave ?? '');
      if (!clave && anterior?.clave) {
        // La clave guardada solo vuelve a usarse contra la misma cámara y el mismo puerto.
        const guardado = anterior.onvif?.puerto;
        const mismo = new URL(urlActiva(anterior)).hostname.toLowerCase() === host.toLowerCase();
        if (!mismo || !guardado || (puerto && puerto !== guardado)) throw new ErrorUsuario('Volvé a escribir la clave para detectar la cámara.');
        puerto = guardado;
        clave = anterior.clave;
      }
      return responder(res, 200, await conLimite(() => detectarOnvif({ host, puerto, usuario, clave, resolver })));
    }

    if (metodo === 'POST' && ruta === '/api/onvif/buscar') {
      buscando ??= (ctx.buscarEnRed ?? buscarEnRed)().finally(() => { buscando = null; });
      return responder(res, 200, { camaras: await buscando });
    }
    return false;
  }

  async function apiAvisos(req, res, ruta, metodo) {
    if (ruta === '/api/avisos' && metodo === 'GET') return responder(res, 200, estadoAvisos());
    if (ruta === '/api/avisos' && metodo === 'PUT') {
      avisos.configurar(await leerJson(req));
      conexiones.difundir({ t: 'avisos' });
      return responder(res, 200, estadoAvisos());
    }
    if (ruta === '/api/avisos/probar' && metodo === 'POST') {
      const { canal } = await leerJson(req);
      await conLimite(() => avisos.probar(canal));
      return responder(res, 200, { ok: true });
    }
    if (ruta === '/api/avisos/telegram/chats' && metodo === 'POST') {
      const { token } = await leerJson(req);
      return responder(res, 200, { chats: await conLimite(() => avisos.buscarChats(token)) });
    }
    if (ruta === '/api/avisos/telegram/vincular' && metodo === 'POST') {
      const { chatId } = await leerJson(req);
      avisos.vincular(chatId);
      conexiones.difundir({ t: 'avisos' });
      return responder(res, 200, estadoAvisos());
    }
    if (ruta === '/api/eventos' && metodo === 'GET') {
      eventos.podar();
      return responder(res, 200, { eventos: eventos.recientes() });
    }
    if (ruta === '/api/eventos' && metodo === 'DELETE') {
      eventos.borrarTodo();
      return responder(res, 200, { ok: true });
    }
    const foto = /^\/api\/eventos\/([a-f0-9]{16})\/foto$/.exec(ruta);
    if (foto && metodo === 'GET' && eventos.buscar(foto[1])) {
      const datos = await fs.promises.readFile(eventos.rutaFoto(foto[1])).catch(() => null);
      if (datos) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': datos.length, 'Cache-Control': 'no-store' });
        return res.end(datos);
      }
    }
    return false;
  }

  async function api(req, res, ruta) {
    const local = esLocal(req.socket);
    const token = leerToken(req);
    const sesion = auth.validar(token);
    const seguro = Boolean(req.socket.encrypted);
    const metodo = req.method;

    if (metodo === 'GET' && ruta === '/api/estado') {
      return responder(res, 200, { configurado: auth.configurado, sesion: Boolean(sesion), local });
    }
    if (metodo === 'POST' && ruta === '/api/crear-clave') {
      if (!local) throw new ErrorUsuario('Creá la clave desde la PC donde corre Garita.', 403);
      const { clave } = await leerJson(req);
      await auth.crearClave(clave);
      res.setHeader('Set-Cookie', cookieSesion(auth.crearSesion(), seguro));
      return responder(res, 200, { ok: true });
    }
    if (metodo === 'POST' && ruta === '/api/entrar') {
      const { clave } = await leerJson(req);
      const nuevo = await auth.entrar(clave, req.socket.remoteAddress);
      res.setHeader('Set-Cookie', cookieSesion(nuevo, seguro));
      return responder(res, 200, { ok: true });
    }

    if (!sesion) throw new ErrorUsuario('Tenés que entrar con tu clave.', 401);

    if (metodo === 'POST' && ruta === '/api/salir') {
      auth.cerrar(token);
      conexiones.cerrarSesion(sesion);
      res.setHeader('Set-Cookie', cookieSesion(null, seguro));
      return responder(res, 200, { ok: true });
    }
    if (metodo === 'GET' && ruta === '/api/conectar') {
      const urls = ipsLan().slice(0, 4).map((ip) => `https://${ip}:${puertos.https}`);
      const qr = (u) => QRCode.toString(u, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
      const direcciones = await Promise.all(urls.map(async (u) => ({ url: u, qr: await qr(u), emisor: `${u}/emisor`, qrEmisor: await qr(`${u}/emisor`) })));
      return responder(res, 200, { direcciones });
    }
    if ((await apiCamaras(req, res, ruta, metodo)) !== false) return;
    if ((await apiAvisos(req, res, ruta, metodo)) !== false) return;
    throw new ErrorUsuario('No existe.', 404);
  }

  return async function manejar(req, res) {
    try {
      cabeceras(res);
      if (!hostValido(req.headers.host)) return textoPlano(res, 421, 'Dirección no reconocida. Entrá a Garita por su IP o por localhost.');
      if (!req.socket.encrypted && !esLocal(req.socket)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return textoPlano(res, 403, 'Usá la conexión segura (https).');
        return paginaAviso(req, res, puertos.https);
      }
      const ruta = req.url.split('?')[0];
      const lectura = req.method === 'GET' || req.method === 'HEAD';
      if (!lectura && !origenValido(req)) return responder(res, 403, { error: 'Pedido rechazado: viene de otro sitio.' });
      if (ruta.startsWith('/api/')) return await api(req, res, ruta);
      if (!lectura) return textoPlano(res, 405, 'No permitido.');
      return servirArchivo(req, res);
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof ErrorUsuario) return responder(res, e.status, { error: e.message });
      console.error('Error interno:', ocultarSecretos(e?.stack ?? e));
      return responder(res, 500, { error: 'Algo falló en Garita. Mirá la ventana donde está corriendo.' });
    }
  };
}
