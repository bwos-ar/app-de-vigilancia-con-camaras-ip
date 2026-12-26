// La cámara de este equipo: la captura y la manda a la PC.
import { guardado } from './util.js';

export function idEquipo() {
  let id = guardado.leer('deviceId', null);
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, '0')).join('');
    guardado.poner('deviceId', id);
  }
  return id;
}

export const esCelular = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
export const nombreEquipo = () => guardado.leer('deviceLabel', null) ?? (esCelular() ? 'Celular' : 'PC');

export function explicarCamara(e) {
  const textos = {
    NotAllowedError: 'No diste permiso para usar la cámara. Tocá el candado junto a la dirección, permití «Cámara» y probá de nuevo.',
    NotFoundError: 'Este equipo no tiene ninguna cámara conectada.',
    NotReadableError: 'La cámara está ocupada por otro programa (Zoom, Meet, la app Cámara). Cerralo y probá de nuevo.',
    OverconstrainedError: 'Esa cámara ya no está disponible. Elegí otra.',
    LenteAusente: 'La cámara que usabas ya no está. Elegí otra.',
    SecurityError: 'El navegador no deja usar la cámara en esta dirección. Entrá por https o por localhost.',
  };
  return textos[e?.name] ?? 'No se pudo abrir la cámara. Cerrá otros programas que la usen y probá de nuevo.';
}

export async function abrirCamara(eleccion = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'SecurityError' });
  const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15 } };
  if (eleccion.videoId) video.deviceId = { exact: eleccion.videoId };
  else if (eleccion.lado) video.facingMode = { ideal: eleccion.lado };
  try {
    // pan/tilt/zoom: solo algunas cámaras; las demás lo ignoran.
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...video, pan: true, tilt: true, zoom: true } });
  } catch (e) {
    if (e.name === 'NotFoundError' || e.name === 'NotReadableError') throw e;
    return navigator.mediaDevices.getUserMedia({ audio: false, video });
  }
}

// Id actual de la cámara con ese nombre; null si no hay exactamente una.
export async function idPorNombre(nombre) {
  if (!nombre) return null;
  const listar = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  let lista = await listar();
  // Sin permiso el navegador no dice los nombres.
  if (!lista.some((d) => d.label)) {
    const temporal = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    lista = await listar();
    temporal.getTracks().forEach((t) => t.stop());
  }
  const iguales = lista.filter((d) => d.label === nombre);
  return iguales.length === 1 ? iguales[0].deviceId : null;
}

// Abre la cámara recordada. Algunos navegadores cambian los ids, por eso también vale el nombre.
// Nunca abre otra distinta sin avisar.
export async function abrirRecordada(eleccion = {}) {
  try {
    return await abrirCamara(eleccion);
  } catch (e) {
    if (!eleccion.videoId || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e;
    const videoId = await idPorNombre(eleccion.label);
    if (!videoId) throw Object.assign(new Error(), { name: 'LenteAusente' });
    return abrirCamara({ videoId });
  }
}

export async function listarCamaras() {
  const lista = await navigator.mediaDevices.enumerateDevices();
  const opciones = esCelular()
    ? [{ valor: 'lado:environment', nombre: 'Cámara trasera' }, { valor: 'lado:user', nombre: 'Cámara frontal' }]
    : [];
  lista.filter((d) => d.kind === 'videoinput' && d.deviceId).forEach((d, i) => {
    opciones.push({ valor: `id:${d.deviceId}`, nombre: d.label || `Cámara ${i + 1}` });
  });
  return opciones;
}

export const leerEleccion = (valor) => (valor?.startsWith('lado:') ? { lado: valor.slice(5) } : valor?.startsWith('id:') ? { videoId: valor.slice(3) } : {});

function ejesDe(track) {
  const c = track.getCapabilities?.() ?? {};
  const s = track.getSettings?.() ?? {};
  const tiene = (k) => Boolean(c[k] && s[k] !== undefined && c[k].max > c[k].min);
  return { pan: tiene('pan'), tilt: tiene('tilt'), zoom: tiene('zoom') };
}

export class Publicador {
  constructor(conexion, alCambiar = () => {}) {
    this.conexion = conexion;
    this.alCambiar = alCambiar;
    this.activas = new Map();
    this.pidiendo = new Set();
    this.candado = null;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.activas.size) this.despierto();
    });
  }

  recordadas() {
    return guardado.leer('publica', {});
  }

  video(camId) {
    return this.activas.get(camId)?.video ?? null;
  }

  async iniciar(camId, eleccion = this.recordadas()[camId] ?? {}) {
    if (this.pidiendo.has(camId)) return;
    this.pidiendo.add(camId);
    try {
      this.soltar(camId);
      const stream = await abrirRecordada(eleccion);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.className = 'oculto';
      video.srcObject = stream;
      document.body.append(video);
      await video.play().catch(() => {});
      const track = stream.getVideoTracks()[0];
      const a = { stream, video, track, lienzo: document.createElement('canvas'), ocupado: false, ejes: ejesDe(track), orden: null };
      a.reloj = new Worker('/js/reloj.js');
      a.reloj.onmessage = () => this.capturar(camId, a);
      a.reloj.postMessage(83);
      track.addEventListener('ended', () => {
        if (this.activas.get(camId) !== a) return;
        this.soltar(camId);
        this.conexion.enviar({ t: 'dejar', camId });
        this.alCambiar();
      });
      this.activas.set(camId, a);
      const usada = eleccion.lado ? eleccion : { videoId: track.getSettings().deviceId, label: track.label };
      guardado.poner('publica', { ...this.recordadas(), [camId]: usada });
      this.anunciar(camId);
      this.despierto();
      this.alCambiar();
    } finally {
      this.pidiendo.delete(camId);
    }
  }

  anunciar(camId) {
    const a = this.activas.get(camId);
    if (a) this.conexion.enviar({ t: 'publicar', camId, deviceId: idEquipo(), ejes: a.ejes });
  }

  reanunciar() {
    for (const id of this.activas.keys()) this.anunciar(id);
  }

  capturar(camId, a) {
    const { videoWidth: w, videoHeight: h } = a.video;
    // Si la red va lenta se saltean cuadros en vez de acumular atraso.
    if (a.ocupado || !w || !this.conexion.abierta || this.conexion.pendiente > 400_000) return;
    const escala = Math.min(1, 1280 / Math.max(w, h), 720 / Math.min(w, h));
    const W = Math.round(w * escala);
    const H = Math.round(h * escala);
    if (a.lienzo.width !== W || a.lienzo.height !== H) {
      a.lienzo.width = W;
      a.lienzo.height = H;
    }
    a.lienzo.getContext('2d').drawImage(a.video, 0, 0, W, H);
    a.ocupado = true;
    a.lienzo.toBlob((blob) => {
      a.ocupado = false;
      if (blob && this.activas.get(camId) === a) this.conexion.enviarCuadro(camId, blob);
    }, 'image/jpeg', 0.7);
  }

  // Orden de motor que llega desde la PC (propia o de otro visor).
  mover(camId, orden) {
    const a = this.activas.get(camId);
    if (!a) return;
    a.orden = orden.pan || orden.tilt || orden.zoom ? { ...orden, hasta: Date.now() + 1200 } : null;
    if (a.orden && !a.motor) a.motor = setInterval(() => this.paso(a), 100);
  }

  paso(a) {
    const o = a.orden;
    if (!o || Date.now() > o.hasta) {
      clearInterval(a.motor);
      a.motor = null;
      a.orden = null;
      return;
    }
    const caps = a.track.getCapabilities();
    const ahora = a.track.getSettings();
    const cambio = {};
    for (const eje of ['pan', 'tilt', 'zoom']) {
      if (!a.ejes[eje] || !o[eje]) continue;
      const { min, max, step } = caps[eje];
      const salto = Math.max((max - min) / 60, step || 0) * o[eje];
      cambio[eje] = Math.min(max, Math.max(min, ahora[eje] + salto));
    }
    if (Object.keys(cambio).length) a.track.applyConstraints({ advanced: [cambio] }).catch(() => {});
  }

  async despierto() {
    try {
      if (!this.candado || this.candado.released) this.candado = await navigator.wakeLock?.request('screen');
    } catch { /* sin batería suficiente o sin soporte */ }
  }

  soltar(camId) {
    const a = this.activas.get(camId);
    if (!a) return;
    this.activas.delete(camId);
    a.reloj.terminate();
    clearInterval(a.motor);
    a.stream.getTracks().forEach((t) => t.stop());
    a.video.remove();
    if (!this.activas.size) this.candado?.release().catch(() => {});
  }

  // Corta sin olvidar la elección, para probar otra cámara.
  pausar(camId) {
    this.soltar(camId);
    this.conexion.enviar({ t: 'dejar', camId });
    this.alCambiar();
  }

  // Parar a pedido de la persona: no se vuelve a activar sola.
  detener(camId) {
    this.soltar(camId);
    const r = this.recordadas();
    delete r[camId];
    guardado.poner('publica', r);
    this.conexion.enviar({ t: 'dejar', camId });
    this.alCambiar();
  }
}
