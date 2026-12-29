import test from 'node:test';
import assert from 'node:assert/strict';
import { Analizador, ANCHO, ALTO } from '../server/motion.js';
import { levantar, sesion, pedir, abrirWs, esperar, dormir } from './ayudas.js';

test('luz: se valida, llega solo a quien publica y pausa la detección', async (t) => {
  const app = await levantar(t);
  const cookie = await sesion(app);
  const { id } = (await pedir(app, '/api/camaras', { metodo: 'POST', cookie, datos: { tipo: 'equipo', nombre: 'PC', deviceId: 'pc' } })).json.camara;
  const pausas = [];
  app.detector.pausarPorLuz = (camId) => pausas.push(camId);
  await assert.rejects(abrirWs(app, 'garita_s=no'), /401/);
  const [emisor, visor, otro] = [await abrirWs(app, cookie), await abrirWs(app, cookie), await abrirWs(app, cookie)];
  const de = (ws, tipo) => ws.mensajes.filter((m) => m.t === tipo);
  const mandar = (ws, m) => ws.send(JSON.stringify({ camId: id, ...m }));
  const camara = async () => (await pedir(app, '/api/camaras', { cookie })).json.camaras[0];
  const zona = { x: 0.9, y: -3, w: 5, h: 0 };

  mandar(visor, { t: 'luz', modo: 'mirada', zona, ajuste: 0 });
  mandar(emisor, { t: 'publicar', deviceId: 'pc', luz: { modo: 'auto', ajuste: 0, de: '' } });
  await esperar(async () => (await camara()).luz);
  mandar(visor, { t: 'luz', modo: 'raro', zona, ajuste: 0 });
  mandar(visor, { t: 'luz', modo: 'mirada', ajuste: 0 });
  mandar(visor, { t: 'luz', modo: 'mirada', zona, ajuste: 99, de: 'yo', extra: 1 });
  await esperar(() => de(emisor, 'luzOrden').length);
  await dormir(100);
  assert.deepEqual(de(emisor, 'luzOrden'), [{ t: 'luzOrden', camId: id, modo: 'mirada', ajuste: 2, de: 'yo', zona: { x: 0, y: 0, w: 1, h: 0.02 } }]);
  assert.equal(de(visor, 'luzOrden').length + de(otro, 'luzOrden').length, 0);

  // Solo quien publica puede informar el estado o pausar la detección.
  mandar(visor, { t: 'luzCambio' });
  mandar(visor, { t: 'luzEstado', modo: 'mirada', ajuste: 1, de: 'intruso' });
  mandar(emisor, { t: 'luzCambio' });
  mandar(emisor, { t: 'luzEstado', modo: 'mirada', ajuste: 1, de: 'yo' });
  await esperar(async () => (await camara()).luz.modo === 'mirada');
  assert.deepEqual((await camara()).luz, { modo: 'mirada', ajuste: 1, de: 'yo' });
  assert.deepEqual(pausas, [id]);
  mandar(emisor, { t: 'luzEstado', modo: 'auto', ajuste: 1, de: 'yo', error: true });
  await esperar(() => de(otro, 'luzError').length);
  assert.match(de(otro, 'luzError')[0].mensaje, /no dejó cambiar la luz/);
  mandar(emisor, { t: 'dejar' });
  await esperar(async () => (await camara()).luz === null);
  for (const ws of [emisor, visor, otro]) ws.close();
});

test('tras un cambio de luz el detector reaprende en pocas muestras', () => {
  const a = new Analizador('media');
  const gris = Buffer.alloc(ANCHO * ALTO, 90);
  for (let i = 0; i < 20; i += 1) a.procesar(gris);
  a.reiniciar({ rapido: true });
  for (let i = 0; i < 6; i += 1) assert.equal(a.procesar(gris).movimiento, false);
  assert.ok(a.ventana.length > 0, 'ya está mirando de nuevo');
});
