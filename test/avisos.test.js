import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Analizador, ANCHO, ALTO } from '../server/motion.js';
import { Avisos, enHorario, armarCorreo } from '../server/notify.js';
import { Eventos } from '../server/events.js';
import { Almacen } from '../server/store.js';
import { buscarFfmpeg } from '../server/ffmpeg.js';
import { carpetaTemporal, jpeg, esperar, dormir, levantar, sesion, pedir, sumideroSmtp, telegramFalso } from './ayudas.js';

// Escena gris con ruido determinista; opcionalmente un cuadrado que se mueve.
let semilla = 1;
const azar = () => ((semilla = (semilla * 48271) % 2147483647) / 2147483647);
function escena({ brillo = 90, ruido = 8, objeto = null } = {}) {
  const g = Buffer.alloc(ANCHO * ALTO);
  for (let y = 0; y < ALTO; y += 1) {
    for (let x = 0; x < ANCHO; x += 1) {
      let v = brillo + (x % 20) + (azar() - 0.5) * 2 * ruido;
      if (objeto !== null && x >= objeto && x < objeto + 14 && y >= 20 && y < 38) v = brillo + 120;
      g[y * ANCHO + x] = Math.max(0, Math.min(255, v));
    }
  }
  return g;
}
const correr = (a, n, f) => Array.from({ length: n }, (_, i) => a.procesar(f(i)).movimiento);

test('el ruido no dispara', () => {
  const a = new Analizador('alta');
  assert.ok(!correr(a, 120, () => escena({ ruido: 25 })).includes(true));
});

test('un objeto que se mueve dispara', () => {
  const a = new Analizador('media');
  correr(a, 20, () => escena());
  assert.ok(correr(a, 8, (i) => escena({ objeto: 5 + i * 8 })).includes(true));
});

test('un destello de un solo cuadro no dispara', () => {
  const a = new Analizador('media');
  correr(a, 20, () => escena());
  assert.ok(!correr(a, 8, (i) => escena({ objeto: i === 2 ? 40 : null })).includes(true));
});

test('prender la luz o pasar a infrarrojo no es movimiento', () => {
  const a = new Analizador('alta');
  correr(a, 20, () => escena({ brillo: 40 }));
  assert.ok(!correr(a, 30, () => escena({ brillo: 180 })).includes(true));
  assert.ok(!correr(a, 30, () => escena({ brillo: 60 })).includes(true));
});

test('franja horaria, también cruzando la medianoche', () => {
  const a = (h, m = 0) => new Date(2026, 0, 10, h, m);
  const noche = { activo: true, desde: '22:00', hasta: '07:00' };
  assert.deepEqual([a(21, 59), a(22), a(23, 30), a(0), a(6, 59), a(7), a(12)].map((f) => enHorario(noche, f)), [false, true, true, true, true, false, false]);
  const dia = { activo: true, desde: '09:00', hasta: '18:00' };
  assert.deepEqual([a(8), a(9), a(18)].map((f) => enHorario(dia, f)), [false, true, false]);
  assert.equal(enHorario({ ...noche, activo: false }, a(12)), true);
});

function armar(t, opciones = {}) {
  const carpeta = carpetaTemporal();
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  const almacen = new Almacen(carpeta);
  const eventos = new Eventos(almacen);
  const avisos = new Avisos({ almacen, eventos, reintentos: [20, 20], ...opciones });
  t.after(() => avisos.cerrar());
  return { carpeta, almacen, eventos, avisos };
}

test('intervalo mínimo entre avisos por cámara; los movimientos se guardan igual', async (t) => {
  const { eventos, avisos } = armar(t);
  const enviados = [];
  avisos.enviar = async (canal, m) => enviados.push(m.camara);
  avisos.cfg.telegram = { activo: true, token: 't', chat: { id: '1' } };
  const t0 = Date.now();
  const mover = (camId, ms) => avisos.procesar({ camId, camara: camId, fecha: t0 + ms, jpeg: jpeg() });
  mover('a', 0);
  assert.equal(mover('a', 60_000).motivo, 'intervalo');
  mover('b', 60_000);
  mover('a', 301_000);
  await esperar(() => enviados.length === 3);
  assert.equal(eventos.lista.length, 4);
  avisos.cfg.activo = false;
  assert.equal(mover('c', 0).motivo, 'pausa');
});

test('la cola reintenta y al final marca el aviso como fallido', async (t) => {
  const { eventos, avisos } = armar(t);
  let intentos = 0;
  avisos.enviar = async () => { intentos += 1; throw new Error('sin internet'); };
  avisos.cfg.correo = { ...avisos.cfg.correo, activo: true };
  const e = avisos.procesar({ camId: 'a', camara: 'A', fecha: Date.now(), jpeg: jpeg() });
  assert.equal(e.avisos.correo, 'pendiente');
  await esperar(() => eventos.buscar(e.id).avisos.correo === 'fallo');
  assert.equal(intentos, 3);
  assert.ok(avisos.publico().fallos.correo);
});

test('retención: 7 días y un máximo de movimientos, con sus fotos', (t) => {
  const { almacen, carpeta } = armar(t);
  const eventos = new Eventos(almacen, { maximo: 5 });
  const agregar = (dias) => eventos.agregar({ camId: 'a', camara: 'A', fecha: Date.now() - dias * 86_400_000, jpeg: jpeg() });
  agregar(8);
  for (let i = 0; i < 9; i += 1) agregar(0);
  assert.equal(eventos.lista.length, 5);
  assert.equal(fs.readdirSync(path.join(carpeta, 'eventos')).filter((f) => f.endsWith('.jpg')).length, 5);
  eventos.borrarTodo();
  assert.deepEqual(fs.readdirSync(path.join(carpeta, 'eventos')), ['indice.json']);
});

test('secretos de avisos: no vuelven, y al cambiar de cuenta se piden otra vez', (t) => {
  const { avisos, carpeta } = armar(t);
  const correo = { activo: true, preset: 'otro', host: 'mail.example.com', puerto: 587, usuario: 'casa@example.com', clave: 'muy-secreta' };
  const r = avisos.configurar({ correo });
  assert.doesNotMatch(JSON.stringify(r), /muy-secreta/);
  assert.equal(r.correo.tieneClave, true);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(carpeta, 'avisos.json')).mode & 0o777, 0o600);
  avisos.configurar({ correo: { ...correo, clave: '' } });
  assert.equal(avisos.cfg.correo.clave, 'muy-secreta');
  for (const cambio of [{ host: 'otro.example.com' }, { usuario: 'b@example.com' }, { puerto: 465 }]) {
    assert.throws(() => avisos.configurar({ correo: { ...correo, ...cambio, clave: '' } }), /volvé a escribir/);
  }
  assert.throws(() => avisos.configurar({ correo: { ...correo, para: 'a@example.com,b@example.com,c@example.com,d@example.com,e@example.com,f@example.com' } }), /hasta 5/);
  assert.throws(() => avisos.configurar({ correo: { ...correo, usuario: 'a@example.com\r\nBcc: x@example.com' } }));
});

test('un nombre de cámara con saltos de línea no agrega cabeceras', () => {
  const m = armarCorreo({ usuario: 'a@example.com', para: [] }, { camara: 'Patio\r\nBcc: x@example.com', fecha: 0, jpeg: jpeg() });
  assert.doesNotMatch(m.subject, /[\r\n]/);
  assert.deepEqual(m.to, ['a@example.com']);
});

test('correo por STARTTLS: llega con la foto, y los errores se explican', async (t) => {
  const smtp = await sumideroSmtp(t);
  const { avisos } = armar(t, { opcionesSmtp: { tls: { ca: smtp.ca } } });
  const correo = { activo: true, preset: 'otro', host: '127.0.0.1', puerto: smtp.puerto, usuario: smtp.usuario, clave: smtp.clave };
  avisos.configurar({ correo });
  avisos.procesar({ camId: 'a', camara: 'Entrada', fecha: Date.now(), jpeg: jpeg('foto') });
  await esperar(() => smtp.correos.length === 1);
  assert.match(smtp.correos[0], /Subject: Movimiento en Entrada/);
  assert.match(smtp.correos[0], /filename=foto\.jpg/);

  avisos.configurar({ correo: { ...correo, clave: 'equivocada' } });
  await assert.rejects(avisos.probar('correo'), /rechazó el usuario o la clave/);
  avisos.configurar({ correo });
  avisos.opcionesSmtp = {};
  await assert.rejects(avisos.probar('correo'), /certificado/);
  avisos.configurar({ correo: { ...correo, puerto: 1, clave: smtp.clave } });
  await assert.rejects(avisos.probar('correo'), /No pude conectarme/);
});

test('Telegram: vincular el chat y mandar la foto', async (t) => {
  const tg = await telegramFalso(t);
  const { avisos } = armar(t, { apiTelegram: tg.url });
  await assert.rejects(avisos.buscarChats('999:malo'), /token del bot no es correcto/);
  await assert.rejects(avisos.probar('telegram'), /Falta vincular/);
  const chats = await avisos.buscarChats(tg.token);
  assert.deepEqual(chats, [{ id: '42', nombre: 'Ana Prueba' }]);
  assert.doesNotMatch(JSON.stringify(avisos.vincular('42')), /abcDEF/);
  await avisos.probar('telegram');
  assert.equal(tg.enviados[0].metodo, 'sendPhoto');
  assert.match(tg.enviados[0].cuerpo, /name="photo"/);
});

// Cuadros reales generados con ffmpeg: una caja clara que cruza un fondo gris.
function cuadros(carpeta, filtro, n) {
  const r = spawnSync(buscarFfmpeg(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x505050:s=640x360:r=10', '-f', 'lavfi', '-i', 'color=c=white:s=90x120:r=10', '-filter_complex', filtro, '-frames:v', String(n), path.join(carpeta, 'c%03d.jpg')]);
  assert.equal(r.status, 0, String(r.stderr));
  return fs.readdirSync(carpeta).sort().map((f) => fs.readFileSync(path.join(carpeta, f)));
}

test('de punta a punta: detecta sin navegador, avisa y sirve la foto solo con sesión', { skip: !buscarFfmpeg() }, async (t) => {
  const carpeta = carpetaTemporal();
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  const quieto = cuadros(carpeta, '[0][1]overlay=x=-200:y=0', 1)[0];
  fs.rmSync(path.join(carpeta, 'c001.jpg'));
  const moviendo = cuadros(carpeta, '[0][1]overlay=x=n*25:y=100', 20);

  const tg = await telegramFalso(t);
  let fase = 'quieto';
  let fuentes = 0;
  const app = await levantar(t, {
    avisosOpciones: { apiTelegram: tg.url },
    deteccion: { fin: 1000, ventanaFoto: 600 },
    crearFuente: (_cam, { alFrame }) => {
      fuentes += 1;
      let i = 0;
      const reloj = setInterval(() => alFrame(fase === 'quieto' ? quieto : moviendo[i++ % moviendo.length]), 80);
      return { detener: () => clearInterval(reloj) };
    },
  });
  const cookie = await sesion(app);
  const post = (ruta, datos, metodo = 'POST') => pedir(app, ruta, { metodo, cookie, datos });
  await post('/api/avisos/telegram/chats', { token: tg.token });
  await post('/api/avisos/telegram/vincular', { chatId: '42' });
  const { id } = (await post('/api/camaras', { tipo: 'direccion', nombre: 'Patio', url: 'http://192.168.0.9/v' })).json.camara;
  assert.equal(fuentes, 0);
  const r = await post(`/api/camaras/${id}/avisos`, { avisar: true, sensibilidad: 'media' }, 'PUT');
  assert.equal(r.json.camara.avisar, true);
  assert.equal(fuentes, 1, 'queda conectada sin nadie mirando');

  await dormir(5000);
  assert.equal(app.eventos.lista.length, 0, 'sin movimiento no hay avisos');
  fase = 'moviendo';
  await esperar(() => tg.enviados.length === 1, 8000);
  await esperar(() => app.eventos.lista[0].avisos.telegram === 'enviado');

  const lista = await pedir(app, '/api/eventos', { cookie });
  assert.equal(lista.json.eventos[0].camara, 'Patio');
  const foto = `/api/eventos/${lista.json.eventos[0].id}/foto`;
  assert.equal((await pedir(app, foto)).estado, 401);
  assert.equal((await pedir(app, foto, { cookie })).cabeceras['content-type'], 'image/jpeg');
  assert.doesNotMatch((await pedir(app, '/api/avisos', { cookie })).texto, /abcDEF/);
  await post('/api/eventos', {}, 'DELETE');
  assert.equal(app.eventos.lista.length, 0);
});
