import test from 'node:test';
import assert from 'node:assert/strict';
import { SeparadorJpeg } from '../server/sources/jpeg.js';
import { LectorMjpeg, limiteDe } from '../server/sources/mjpeg.js';
import { empaquetar, desempaquetar } from '../server/ws.js';
import * as V from '../public/js/vista.js';
import { jpeg } from './ayudas.js';

const enTrozos = (parser, datos, n) => {
  const salida = [];
  for (let i = 0; i < datos.length; i += n) salida.push(...parser.agregar(datos.subarray(i, i + n)));
  return salida;
};

test('separa JPEG pegados con basura y cortes en cualquier byte', () => {
  const a = jpeg('uno');
  const b = jpeg('dos');
  const flujo = Buffer.concat([Buffer.from('basura\xff\x00'), a, Buffer.from('mas basura'), b]);
  for (const n of [1, 2, 3, 7, 1000]) assert.deepEqual(enTrozos(new SeparadorJpeg(), flujo, n), [a, b], `trozos de ${n}`);
});

test('un FFD9 dentro de un segmento (miniatura) no corta la imagen', () => {
  const conMiniatura = jpeg('\xff\xd8\xff\xd9 miniatura');
  assert.deepEqual(enTrozos(new SeparadorJpeg(), conMiniatura, 1), [conMiniatura]);
});

test('el separador no acumula sin límite', () => {
  const p = new SeparadorJpeg(1000);
  p.agregar(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff]), Buffer.alloc(5000)]));
  assert.ok(p.buf.length <= 1000);
});

const parte = (img, conLargo) => Buffer.concat([
  Buffer.from(`--cuadro\r\nContent-Type: image/jpeg\r\n${conLargo ? `Content-Length: ${img.length}\r\n` : ''}\r\n`), img, Buffer.from('\r\n'),
]);

test('MJPEG con Content-Length', () => {
  const a = jpeg('a');
  const b = jpeg('--cuadro adentro');
  const flujo = Buffer.concat([parte(a, true), parte(b, true)]);
  for (const n of [1, 5, 999]) assert.deepEqual(enTrozos(new LectorMjpeg('multipart/x-mixed-replace; boundary=--cuadro'), flujo, n), [a, b]);
});

test('MJPEG sin Content-Length corta por el separador', () => {
  const a = jpeg('a');
  const b = jpeg('b');
  const flujo = Buffer.concat([parte(a), parte(b), Buffer.from('--cuadro\r\n')]);
  for (const n of [1, 3, 999]) assert.deepEqual(enTrozos(new LectorMjpeg('multipart/x-mixed-replace;boundary="cuadro"'), flujo, n), [a, b]);
});

test('MJPEG sin separador declarado y con basura', () => {
  const a = jpeg('a');
  const lector = new LectorMjpeg('multipart/x-mixed-replace');
  assert.deepEqual(enTrozos(lector, Buffer.concat([Buffer.from('xx'), a, Buffer.from('yy')]), 4), [a]);
  assert.equal(limiteDe('multipart/x-mixed-replace; boundary=--abc'), 'abc');
});

test('cabecera binaria del WebSocket', () => {
  const p = desempaquetar(empaquetar('abcd1234', jpeg()));
  assert.equal(p.id, 'abcd1234');
  assert.deepEqual(p.jpeg, jpeg());
  assert.equal(desempaquetar(Buffer.from([9, 9])), null);
});

test('el encuadre digital nunca se sale de la imagen', () => {
  const [W, H, iw, ih] = [800, 800, 1920, 1080];
  let v = V.completa();
  assert.deepEqual(V.limitar(v, W, H, iw, ih), v);
  v = V.zoomEn(v, 4, 0, 0, W, H, iw, ih);
  v = V.arrastrar(v, 99999, 99999, W, H, iw, ih);
  const r = V.visible(v, W, H, iw, ih);
  assert.ok(Math.abs(r.x) < 1e-9 && Math.abs(r.y) < 1e-9);
  assert.ok(r.w > 0 && r.w < 1);
  assert.equal(V.zoomEn(v, 100, 0, 0, W, H, iw, ih).z, V.ZOOM_MAX);
});

test('el zoom hacia el cursor deja fijo el punto', () => {
  const [W, H, iw, ih] = [1600, 900, 1600, 900];
  const v = V.zoomEn(V.completa(), 2, 400, 300, W, H, iw, ih);
  const g = V.geometria(v, W, H, iw, ih);
  assert.ok(Math.abs((400 - g.x0) / g.dw - 0.25) < 1e-9);
});
