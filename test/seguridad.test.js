import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Auth } from '../server/auth.js';
import { Almacen } from '../server/store.js';
import { rutaEstatica } from '../server/app.js';
import { ipsLan } from '../server/net.js';
import { levantar, pedir, sesion, abrirWs, carpetaTemporal, CLAVE } from './ayudas.js';

test('la clave solo se crea desde la propia PC', async (t) => {
  const app = await levantar(t, { esLocal: () => false });
  const r = await pedir(app, '/api/crear-clave', { metodo: 'POST', datos: { clave: CLAVE }, seguro: true });
  assert.equal(r.estado, 403);
  assert.match(r.json.error, /desde la PC/);
  assert.equal(app.auth.configurado, false);
});

test('desde otro equipo, HTTP solo muestra la explicación (dirección real del socket)', async (t) => {
  const [ip] = ipsLan();
  if (!ip) return t.skip('esta máquina no tiene una IP de red');
  const app = await levantar(t);
  for (const ruta of ['/', '/api/estado', '/js/app.js']) {
    const r = await pedir(app, ruta, { host: ip, cabeceras: { 'X-Forwarded-For': '127.0.0.1' } });
    assert.match(r.texto, /La conexión no es privada/);
    assert.ok(r.texto.includes(`https://${ip}:${app.puertos.https}/`));
  }
  assert.equal((await pedir(app, '/api/crear-clave', { host: ip, metodo: 'POST', datos: { clave: CLAVE } })).estado, 403);
  const seguro = await pedir(app, '/api/crear-clave', { host: ip, seguro: true, metodo: 'POST', datos: { clave: CLAVE } });
  assert.equal(seguro.estado, 403);
  assert.equal((await pedir(app, '/api/estado', { host: ip, seguro: true })).json.local, false);
});

test('cookies, sesión persistente y salida', async (t) => {
  const app = await levantar(t);
  assert.equal((await pedir(app, '/api/camaras')).estado, 401);
  const alta = await pedir(app, '/api/crear-clave', { metodo: 'POST', datos: { clave: CLAVE } });
  const [cruda] = alta.cabeceras['set-cookie'];
  for (const parte of [/HttpOnly/, /SameSite=Strict/, /Path=\//, /Max-Age=2592000/]) assert.match(cruda, parte);
  assert.doesNotMatch(cruda, /Secure/);
  const seguro = await pedir(app, '/api/entrar', { metodo: 'POST', datos: { clave: CLAVE }, seguro: true });
  assert.match(seguro.cabeceras['set-cookie'][0], /Secure/);

  const cookie = cruda.split(';')[0];
  const token = cookie.split('=')[1];
  const guardado = fs.readFileSync(path.join(app.datos, 'sesiones.json'), 'utf8');
  assert.ok(!guardado.includes(token), 'en disco solo va el hash');
  assert.ok(!fs.readFileSync(path.join(app.datos, 'clave.json'), 'utf8').includes(CLAVE));
  assert.ok(new Auth(new Almacen(app.datos)).validar(token), 'sobrevive a un reinicio');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(app.datos, 'clave.json')).mode & 0o777, 0o600);

  assert.equal((await pedir(app, '/api/camaras', { cookie })).estado, 200);
  await pedir(app, '/api/salir', { metodo: 'POST', cookie, datos: {} });
  assert.equal((await pedir(app, '/api/camaras', { cookie })).estado, 401);
});

test('frena los intentos repetidos', async (t) => {
  let ahora = 1_000_000;
  const carpeta = carpetaTemporal();
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  const auth = new Auth(new Almacen(carpeta), { ahora: () => ahora, dormir: async () => {} });
  await auth.crearClave(CLAVE);
  for (let i = 0; i < 5; i += 1) await assert.rejects(auth.entrar('mal', 'x'), { status: 401 });
  await assert.rejects(auth.entrar(CLAVE, 'x'), { status: 429 });
  assert.ok(await auth.entrar(CLAVE, 'otra-ip'));
  ahora += 61_000;
  assert.ok(await auth.entrar(CLAVE, 'x'));
  const [a, b] = await Promise.allSettled([auth.entrar('mal', 'y'), auth.entrar('mal', 'y')]);
  assert.equal(b.reason.status, 429);
  assert.equal(a.reason.status, 401);
});

test('Origin y Host ajenos se rechazan, también en el WebSocket', async (t) => {
  const app = await levantar(t);
  const cookie = await sesion(app);
  const ajeno = { Origin: 'http://atacante.example.com' };
  const r = await pedir(app, '/api/camaras', { metodo: 'POST', cookie, datos: {}, cabeceras: ajeno });
  assert.equal(r.estado, 403);
  assert.equal((await pedir(app, '/api/camaras', { cookie, cabeceras: { Host: 'atacante.example.com' } })).estado, 421);
  await assert.rejects(abrirWs(app, cookie, 'http://atacante.example.com'), /403/);
  await assert.rejects(abrirWs(app, 'garita_s=inventada'), /401/);
  const ws = await abrirWs(app, cookie);
  const cerrado = new Promise((res) => ws.on('close', res));
  await pedir(app, '/api/salir', { metodo: 'POST', cookie, datos: {} });
  assert.equal(await cerrado, 4401);
});

test('no se puede salir de la carpeta pública', async (t) => {
  for (const u of ['/../server/index.js', '/%2e%2e/%2e%2e/package.json', '/..%2fpackage.json', '/css/../../package.json', '/%00', '/.git/config', '/..\\package.json']) {
    const ruta = rutaEstatica(u);
    assert.ok(ruta === null || ruta.includes(`${path.sep}public${path.sep}`), u);
  }
  const app = await levantar(t);
  for (const u of ['/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e%2fserver%2findex.js']) {
    assert.equal((await pedir(app, u)).estado, 404, u);
  }
  const r = await pedir(app, '/');
  assert.equal(r.estado, 200);
  assert.match(r.cabeceras['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(r.cabeceras['x-content-type-options'], 'nosniff');
});

test('las credenciales de cámara no vuelven y no se redirigen a otro equipo', async (t) => {
  const app = await levantar(t);
  const cookie = await sesion(app);
  const post = (ruta, datos, metodo = 'POST') => pedir(app, ruta, { metodo, cookie, datos });
  const alta = await post('/api/camaras', { tipo: 'seguridad', nombre: 'Patio', marca: 'tapo', host: '192.168.50.2', usuario: 'yo', clave: 'muy-secreta' });
  assert.equal(alta.estado, 201);
  assert.equal(alta.json.camara.tieneClave, true);
  const { id } = alta.json.camara;
  const conUrl = await post('/api/camaras', { tipo: 'direccion', nombre: 'B', url: 'http://u:en-la-url@192.168.50.3/v?pwd=en-la-consulta' });
  for (const r of [alta, conUrl, await pedir(app, '/api/camaras', { cookie })]) assert.doesNotMatch(r.texto, /muy-secreta|en-la-url|en-la-consulta/);

  const base = { tipo: 'seguridad', nombre: 'Patio', marca: 'tapo', host: '192.168.50.2', usuario: 'yo', clave: '' };
  assert.equal((await post(`/api/camaras/${id}`, { ...base, nombre: 'Fondo' }, 'PUT')).estado, 200);
  assert.equal(app.camaras[0].clave, 'muy-secreta');
  for (const cambio of [{ host: '192.168.50.99' }, { puerto: 9999 }]) {
    const r = await post(`/api/camaras/${id}`, { ...base, ...cambio }, 'PUT');
    assert.match(r.json.error, /volvé a escribir la clave/);
    assert.match((await post('/api/probar', { ...base, ...cambio, id })).json.error, /volvé a escribir la clave/);
  }
  assert.match((await post('/api/onvif/detectar', { id, host: '192.168.50.99', usuario: 'yo', clave: '' })).json.error, /Volvé a escribir/);

  const fuera = await post('/api/camaras', { tipo: 'direccion', nombre: 'C', url: 'http://93.184.216.34/video' });
  assert.match(fuera.json.error, /no es de tu red local/);
  assert.equal((await post('/api/camaras', { tipo: 'direccion', nombre: 'C', url: 'file:///etc/passwd' })).estado, 400);
});
