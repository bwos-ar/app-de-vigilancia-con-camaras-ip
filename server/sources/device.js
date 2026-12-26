// Cámaras "de este equipo": no hay conexión saliente, los cuadros llegan por el WebSocket.
import { esJpeg } from './jpeg.js';

export const MAX_CUADRO = 2 * 1024 * 1024;

export const mensajeSinEquipo = (cam) => `Sin señal: abrí Garita en ${cam.equipo}.`;

export function cuadroValido(b) {
  return b.length <= MAX_CUADRO && esJpeg(b) && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
}
