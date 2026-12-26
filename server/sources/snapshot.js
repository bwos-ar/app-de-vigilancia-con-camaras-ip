import { esJpeg } from './jpeg.js';
import { ErrorUsuario } from '../errores.js';

export function leerImagen(res, maximo = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let total = 0;
    res.on('data', (d) => {
      total += d.length;
      if (total > maximo) res.destroy(new Error('imagen demasiado grande'));
      else partes.push(d);
    });
    res.on('end', () => resolve(Buffer.concat(partes)));
    res.on('error', reject);
    res.on('aborted', () => reject(new Error('conexión cortada')));
  });
}

// Pide la foto una y otra vez, unas 4 veces por segundo.
export async function sondear(cliente, url, primera, alFrame, activo, intervalo = 250) {
  let res = primera;
  while (activo()) {
    const inicio = Date.now();
    res ??= await cliente.pedir(url);
    const imagen = await leerImagen(res);
    res = null;
    if (!esJpeg(imagen)) throw new ErrorUsuario('La dirección responde, pero lo que manda no es una imagen.');
    if (activo()) alFrame(imagen);
    await new Promise((r) => setTimeout(r, Math.max(20, intervalo - (Date.now() - inicio))));
  }
}
