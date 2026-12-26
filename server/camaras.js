// Modelo de cámara: validación de lo que manda el navegador y vista pública sin secretos.
import crypto from 'node:crypto';
import { ErrorUsuario, ocultarSecretos } from './errores.js';
import { resolverLocal } from './net.js';

export const MAX_CAMARAS = 16;
export const SENSIBILIDADES = ['baja', 'media', 'alta'];

export const MARCAS = {
  hikvision: { fluida: '/Streaming/Channels/102', alta: '/Streaming/Channels/101' },
  dahua: { fluida: '/cam/realmonitor?channel=1&subtype=1', alta: '/cam/realmonitor?channel=1&subtype=0' },
  tapo: { fluida: '/stream2', alta: '/stream1' },
  reolink: { fluida: '/h264Preview_01_sub', alta: '/h264Preview_01_main' },
};

export const APPS = {
  ipwebcam: { puerto: 8080, ruta: '/video' },
  droidcam: { puerto: 4747, ruta: '/video' },
};

// Sin saltos de línea ni caracteres de control: los nombres van a archivos, carteles y correos.
export const texto = (v, max = 120) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim().slice(0, max) : '');

export function puertoValido(v, porDefecto) {
  if (v === undefined || v === null || v === '') return porDefecto;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ErrorUsuario('El puerto tiene que ser un número entre 1 y 65535.');
  return n;
}

export function limpiarHost(v) {
  const h = texto(v, 253).replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  if (!h) throw new ErrorUsuario('Escribí la dirección IP de la cámara.');
  // IPv6 escrita sin corchetes.
  if ((h.match(/:/g) ?? []).length > 1 && !h.startsWith('[')) return `[${h}]`;
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)$/i.test(h)) throw new ErrorUsuario('Esa dirección IP no es válida. Ejemplo: 192.168.1.50');
  return h;
}

export function analizarUrl(entrada) {
  let s = texto(entrada, 1000);
  if (!s) throw new ErrorUsuario('Escribí la dirección de la cámara.');
  if (!s.includes('://')) s = `http://${s}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new ErrorUsuario('Esa dirección no es válida. Ejemplo: http://192.168.1.50:8080/video');
  }
  if (!['http:', 'https:', 'rtsp:'].includes(u.protocol)) throw new ErrorUsuario('La dirección tiene que empezar con http://, https:// o rtsp://');
  if (!u.hostname) throw new ErrorUsuario('A esa dirección le falta la IP de la cámara.');
  return u;
}

export function urlActiva(cam) {
  if (cam.tipo === 'seguridad') return cam.streams[cam.calidad] ?? cam.streams.fluida;
  return cam.url;
}

// Identifica a quién se le mandan las credenciales.
export function destino(cam) {
  const u = new URL(urlActiva(cam));
  const puerto = u.port || { 'http:': 80, 'https:': 443, 'rtsp:': 554 }[u.protocol];
  return `${u.protocol}//${u.hostname.toLowerCase()}:${puerto}|${cam.onvif?.puerto ?? ''}`;
}

function resolverClave(clave, anterior, usuario, nueva) {
  if (clave) return clave.slice(0, 200);
  if (!anterior?.clave || (anterior.usuario && !usuario)) return '';
  if (destino(anterior) !== destino(nueva)) {
    throw new ErrorUsuario('Cambiaste la dirección de la cámara: volvé a escribir la clave.');
  }
  return anterior.clave;
}

export async function construirCamara(datos, anterior = null, { resolver } = {}) {
  if (!datos || typeof datos !== 'object') throw new ErrorUsuario('Faltan los datos de la cámara.');
  const tipo = anterior?.tipo === 'equipo' ? 'equipo' : texto(datos.tipo);
  if (anterior && anterior.tipo !== 'equipo' && tipo === 'equipo') throw new ErrorUsuario('No se puede convertir esta cámara en la de un equipo.');
  const nombre = texto(datos.nombre, 40) || anterior?.nombre;
  if (!nombre) throw new ErrorUsuario('Ponele un nombre a la cámara.');
  const cam = {
    id: anterior?.id ?? crypto.randomBytes(4).toString('hex'),
    nombre,
    tipo,
    avisar: Boolean(anterior?.avisar),
    sensibilidad: anterior?.sensibilidad ?? 'media',
  };

  if (tipo === 'equipo') {
    cam.deviceId = anterior?.deviceId ?? texto(datos.deviceId, 80);
    if (!cam.deviceId) throw new ErrorUsuario('Falta identificar el equipo.');
    cam.equipo = texto(datos.equipo, 40) || anterior?.equipo || nombre;
    return cam;
  }

  let usuario = texto(datos.usuario, 120);
  let claveEnUrl = '';

  if (tipo === 'celular') {
    const app = Object.hasOwn(APPS, datos.app) ? datos.app : 'ipwebcam';
    const host = limpiarHost(datos.host);
    const puerto = puertoValido(datos.puerto, APPS[app].puerto);
    cam.app = app;
    cam.url = new URL(`http://${host}:${puerto}${APPS[app].ruta}`).href;
  } else if (tipo === 'seguridad') {
    const host = limpiarHost(datos.host);
    cam.marca = Object.hasOwn(MARCAS, datos.marca) || datos.marca === 'onvif' ? datos.marca : 'hikvision';
    cam.calidad = datos.calidad === 'alta' ? 'alta' : 'fluida';
    const det = datos.onvif && typeof datos.onvif === 'object' ? datos.onvif : null;
    if (det) {
      cam.streams = {};
      for (const k of ['fluida', 'alta']) {
        const u = analizarUrl(det[k]?.url);
        if (u.protocol !== 'rtsp:') throw new ErrorUsuario('La cámara informó una dirección de video que no es RTSP.');
        // Siempre la IP que escribió la persona: la que informa la cámara suele venir mal.
        u.hostname = host;
        u.username = '';
        u.password = '';
        cam.streams[k] = u.href;
      }
      cam.onvif = {
        puerto: puertoValido(det.puerto, 80),
        ptz: Boolean(det.ptz),
        tokenFluida: det.fluida.token,
        tokenAlta: det.alta.token,
      };
    } else if (cam.marca === 'onvif') {
      if (!anterior?.streams) throw new ErrorUsuario('Primero tocá «Detectar automáticamente» o elegí la marca.');
      cam.streams = {};
      for (const k of ['fluida', 'alta']) {
        const u = new URL(anterior.streams[k]);
        u.hostname = host;
        cam.streams[k] = u.href;
      }
      cam.onvif = anterior.onvif;
    } else {
      const puerto = puertoValido(datos.puerto, 554);
      const m = MARCAS[cam.marca];
      cam.streams = { fluida: `rtsp://${host}:${puerto}${m.fluida}`, alta: `rtsp://${host}:${puerto}${m.alta}` };
    }
  } else if (tipo === 'direccion') {
    const entrada = texto(datos.url, 1000);
    // La dirección que vuelve al navegador tiene los secretos tapados; si no la tocó, sigue la guardada.
    const u = analizarUrl(anterior?.url && entrada === ocultarSecretos(anterior.url) ? anterior.url : entrada);
    if (u.username) usuario ||= decodeURIComponent(u.username);
    claveEnUrl = decodeURIComponent(u.password);
    u.username = '';
    u.password = '';
    cam.url = u.href;
  } else {
    throw new ErrorUsuario('Elegí qué tipo de cámara es.');
  }

  cam.usuario = usuario;
  cam.clave = resolverClave((typeof datos.clave === 'string' && datos.clave) || claveEnUrl, anterior, usuario, cam);
  await resolverLocal(new URL(urlActiva(cam)).hostname, resolver);
  return cam;
}

export function vistaPublica(cam, capsEquipo) {
  const v = { id: cam.id, nombre: cam.nombre, tipo: cam.tipo, avisar: Boolean(cam.avisar), sensibilidad: cam.sensibilidad ?? 'media' };
  if (cam.tipo === 'equipo') {
    return { ...v, deviceId: cam.deviceId, equipo: cam.equipo, ptz: Boolean(capsEquipo && Object.values(capsEquipo).some(Boolean)), ejes: capsEquipo ?? null };
  }
  const u = new URL(urlActiva(cam));
  return {
    ...v,
    host: u.hostname,
    puerto: u.port ? Number(u.port) : null,
    usuario: cam.usuario,
    tieneClave: Boolean(cam.clave),
    app: cam.app,
    marca: cam.marca,
    calidad: cam.calidad,
    url: cam.tipo === 'direccion' ? ocultarSecretos(cam.url) : undefined,
    onvifPuerto: cam.onvif?.puerto,
    ptz: Boolean(cam.onvif?.ptz),
    ejes: cam.onvif?.ptz ? { pan: true, tilt: true, zoom: true } : null,
  };
}
