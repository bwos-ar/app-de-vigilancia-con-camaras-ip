// Movimiento por motor. Regla de oro: ninguna cámara queda girando sola.
import { Onvif, Discovery } from 'onvif';
import { resolverLocal } from './net.js';
import { ErrorUsuario } from './errores.js';
import { urlActiva } from './camaras.js';

export const PUERTOS_ONVIF = [80, 8000, 8080, 2020, 8899];
const esErrorDeClave = (e) => /auth|401|credential|not ?authorized/i.test(`${e?.name} ${e?.message} ${e?.faultSubcode ?? ''}`);
const limitar = (n) => (Number.isFinite(Number(n)) ? Math.max(-1, Math.min(1, Number(n))) : 0);

async function abrirOnvif({ ip, puerto, usuario, clave, timeout = 4000 }) {
  const onvif = new Onvif({
    hostname: ip,
    port: puerto,
    username: usuario || undefined,
    password: clave || undefined,
    timeout,
    // Las direcciones que informa la cámara se reescriben a la IP validada.
    preserveAddress: true,
  });
  onvif.on('error', () => {});
  onvif.on('warn', () => {});
  await onvif.connect();
  return onvif;
}

export async function detectarOnvif({ host, puerto, usuario, clave, resolver }) {
  const ip = await resolverLocal(host, resolver);
  const puertos = puerto ? [puerto] : PUERTOS_ONVIF;
  let claveMala = false;
  for (const p of puertos) {
    let onvif;
    try {
      onvif = await abrirOnvif({ ip, puerto: p, usuario, clave });
      await onvif.device.getDeviceInformation();
      const perfiles = await onvif.media.getProfiles();
      const conVideo = [];
      for (const perfil of perfiles.slice(0, 8)) {
        const { uri } = await onvif.media.getStreamUri({ profileToken: perfil.token, protocol: 'RTSP' });
        const url = new URL(String(uri));
        url.hostname = host;
        url.username = '';
        url.password = '';
        const res = perfil.videoEncoderConfiguration?.resolution;
        conVideo.push({ token: perfil.token, url: url.href, ancho: res?.width ?? 0, alto: res?.height ?? 0, ptz: Boolean(perfil.PTZConfiguration) });
      }
      if (!conVideo.length) throw new ErrorUsuario('La cámara contesta por ONVIF pero no ofrece video. Elegí la marca y probá a mano.', 422);
      conVideo.sort((a, b) => b.ancho - a.ancho);
      const alta = conVideo[0];
      const fluida = conVideo.filter((c) => !c.ancho || c.ancho >= 320).at(-1) ?? alta;
      const recortar = ({ token, url, ancho, alto }) => ({ token, url, ancho, alto });
      return { puerto: p, ptz: conVideo.some((c) => c.ptz) && Boolean(onvif.uri.ptz), alta: recortar(alta), fluida: recortar(fluida) };
    } catch (e) {
      if (e instanceof ErrorUsuario) throw e;
      if (esErrorDeClave(e)) {
        claveMala = true;
        break;
      }
    } finally {
      await onvif?.close().catch(() => {});
    }
  }
  if (claveMala) throw new ErrorUsuario('La cámara respondió, pero el usuario o la clave no son correctos.', 422);
  throw new ErrorUsuario(`No encontré ONVIF en ${host} (probé ${puertos.length > 1 ? 'los puertos' : 'el puerto'} ${puertos.join(', ')}). Revisá la IP, activá ONVIF en la cámara o elegí la marca y cargala a mano.`, 422);
}

export async function buscarEnRed(espera = 4000) {
  const halladas = new Map();
  const anotar = (datos, info) => {
    const match = datos?.probeMatches?.probeMatch;
    const direcciones = String(match?.XAddrs ?? '').split(/\s+/).filter(Boolean);
    let puerto = 80;
    try {
      const u = new URL(direcciones.find((d) => d.includes(info.address)) ?? direcciones[0]);
      puerto = Number(u.port || 80);
    } catch { /* sin dirección utilizable */ }
    const nombre = /onvif:\/\/www\.onvif\.org\/(?:name|hardware)\/([^\s,]+)/i.exec(String(match?.scopes ?? match?.Scopes ?? ''))?.[1];
    let legible = '';
    try {
      legible = decodeURIComponent(nombre ?? '').slice(0, 40);
    } catch { /* nombre mal codificado */ }
    halladas.set(info.address, { ip: info.address, puerto, nombre: legible });
  };
  const nada = () => {};
  Discovery.on('device', anotar);
  Discovery.on('error', nada);
  try {
    await Discovery.probe({ timeout: espera, resolve: false });
  } finally {
    Discovery.off('device', anotar);
    Discovery.off('error', nada);
  }
  return [...halladas.values()];
}

export class Motor {
  constructor({ buscar, hub, resolver, avisar = () => {}, alMover = () => {}, sinSenal = 1000, refresco = 2000 }) {
    Object.assign(this, { buscar, hub, resolver, avisar, alMover, sinSenal, refresco });
    this.activos = new Map();
    this.clientes = new Map();
  }

  cliente(cam) {
    let c = this.clientes.get(cam.id);
    if (!c) {
      c = (async () => {
        const ip = await resolverLocal(new URL(urlActiva(cam)).hostname, this.resolver);
        return abrirOnvif({ ip, puerto: cam.onvif.puerto, usuario: cam.usuario, clave: cam.clave });
      })();
      c.catch(() => this.clientes.delete(cam.id));
      this.clientes.set(cam.id, c);
    }
    return c;
  }

  // Las órdenes a una cámara van en fila: el «parar» nunca puede adelantarse al «mover».
  encolar(estado, cam, tarea) {
    estado.fila = estado.fila.then(async () => tarea(await this.cliente(cam))).catch((e) => {
      this.clientes.delete(cam.id);
      this.avisar(cam.id, e instanceof ErrorUsuario ? e.message : 'La cámara no respondió a la orden de movimiento.');
    });
    return estado.fila;
  }

  mover(id, orden, dueno) {
    const cam = this.buscar(id);
    if (!cam) return;
    const v = { pan: limitar(orden.pan), tilt: limitar(orden.tilt), zoom: limitar(orden.zoom) };
    if (!v.pan && !v.tilt && !v.zoom) return this.parar(id);
    let estado = this.activos.get(id);
    if (!estado) {
      estado = { fila: Promise.resolve(), firma: '', enviado: 0 };
      this.activos.set(id, estado);
    }
    estado.dueno = dueno;
    estado.moviendo = true;
    clearTimeout(estado.reloj);
    estado.reloj = setTimeout(() => this.parar(id), this.sinSenal);
    this.alMover(id);

    if (cam.tipo === 'equipo') {
      this.hub.publicadorDe(id)?.enviar({ t: 'ptzOrden', camId: id, ...v });
      return;
    }
    if (!cam.onvif?.ptz) return;
    const firma = `${v.pan},${v.tilt},${v.zoom}`;
    if (firma === estado.firma && Date.now() - estado.enviado < this.refresco) return;
    estado.firma = firma;
    estado.enviado = Date.now();
    const profileToken = cam.calidad === 'alta' ? cam.onvif.tokenAlta : cam.onvif.tokenFluida;
    return this.encolar(estado, cam, (o) => o.ptz.continuousMove({
      profileToken,
      velocity: { panTilt: { x: v.pan, y: v.tilt }, zoom: { x: v.zoom } },
      // Segunda red de seguridad, dentro de la propia cámara.
      timeout: 5000,
    }));
  }

  parar(id) {
    const estado = this.activos.get(id);
    if (!estado?.moviendo) return estado?.fila ?? Promise.resolve();
    estado.moviendo = false;
    estado.firma = '';
    clearTimeout(estado.reloj);
    const cam = this.buscar(id);
    if (!cam) return Promise.resolve();
    this.alMover(id);
    if (cam.tipo === 'equipo') {
      this.hub.publicadorDe(id)?.enviar({ t: 'ptzOrden', camId: id, pan: 0, tilt: 0, zoom: 0 });
      return Promise.resolve();
    }
    if (!cam.onvif?.ptz) return Promise.resolve();
    const profileToken = cam.calidad === 'alta' ? cam.onvif.tokenAlta : cam.onvif.tokenFluida;
    const orden = (o) => o.ptz.stop({ profileToken, panTilt: true, zoom: true });
    return this.encolar(estado, cam, async (o) => {
      try {
        await orden(o);
      } catch {
        await orden(o);
      }
    });
  }

  soltar(dueno) {
    for (const [id, estado] of this.activos) if (estado.dueno === dueno) this.parar(id);
  }

  async olvidar(id) {
    await this.parar(id);
    const c = this.clientes.get(id);
    this.clientes.delete(id);
    this.activos.delete(id);
    c?.then((o) => o.close()).catch(() => {});
  }

  async cerrar() {
    await Promise.all([...this.activos.keys()].map((id) => this.olvidar(id)));
  }
}
