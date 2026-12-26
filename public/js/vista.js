// Matemática del encuadre digital. v = { z: zoom, cx, cy: centro en la imagen (0 a 1) }
export const ZOOM_MAX = 8;
export const completa = () => ({ z: 1, cx: 0.5, cy: 0.5 });

const entre = (n, a, b) => Math.min(b, Math.max(a, n));

// W,H: lienzo; iw,ih: imagen. A 1x la imagen entra entera.
export function geometria(v, W, H, iw, ih) {
  const s = Math.min(W / iw, H / ih) * v.z;
  const dw = iw * s;
  const dh = ih * s;
  return { s, dw, dh, x0: W / 2 - v.cx * dw, y0: H / 2 - v.cy * dh };
}

// Nunca se puede pasar de los bordes: si la imagen es más chica que el hueco, queda centrada.
export function limitar(v, W, H, iw, ih) {
  const z = entre(Number(v.z) || 1, 1, ZOOM_MAX);
  if (!W || !H || !iw || !ih) return { z, cx: entre(v.cx ?? 0.5, 0, 1), cy: entre(v.cy ?? 0.5, 0, 1) };
  const { dw, dh } = geometria({ z, cx: 0.5, cy: 0.5 }, W, H, iw, ih);
  const eje = (c, hueco, tamano) => (tamano <= hueco + 0.01 ? 0.5 : entre(c, hueco / 2 / tamano, 1 - hueco / 2 / tamano));
  return { z, cx: eje(v.cx, W, dw), cy: eje(v.cy, H, dh) };
}

// El punto de la imagen que está bajo (px, py) queda en el mismo lugar al cambiar el zoom.
export function zoomEn(v, z, px, py, W, H, iw, ih) {
  const nuevo = entre(z, 1, ZOOM_MAX);
  const g = geometria(v, W, H, iw, ih);
  const u = (px - g.x0) / g.dw;
  const w = (py - g.y0) / g.dh;
  const n = geometria({ z: nuevo, cx: 0.5, cy: 0.5 }, W, H, iw, ih);
  return limitar({ z: nuevo, cx: u - (px - W / 2) / n.dw, cy: w - (py - H / 2) / n.dh }, W, H, iw, ih);
}

// Arrastrar la imagen dx,dy puntos del lienzo.
export function arrastrar(v, dx, dy, W, H, iw, ih) {
  const g = geometria(v, W, H, iw, ih);
  return limitar({ z: v.z, cx: v.cx - dx / g.dw, cy: v.cy - dy / g.dh }, W, H, iw, ih);
}

// Qué parte de la imagen completa se está viendo (0 a 1).
export function visible(v, W, H, iw, ih) {
  const g = geometria(v, W, H, iw, ih);
  const x = entre(-g.x0 / g.dw, 0, 1);
  const y = entre(-g.y0 / g.dh, 0, 1);
  return { x, y, w: entre((W - g.x0) / g.dw, 0, 1) - x, h: entre((H - g.y0) / g.dh, 0, 1) - y };
}
