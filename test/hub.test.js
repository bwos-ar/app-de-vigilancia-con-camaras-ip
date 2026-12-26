import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../server/hub.js';
import { esperar, dormir, jpeg, levantar, sesion, pedir, abrirWs, servidor, onvifFalso } from './ayudas.js';

const visor = () => ({ cuadros: 0, estados: [], cuadro() { this.cuadros += 1; }, estado(_id, e) { this.estados.push(e); } });

function hubFalso(opciones = {}) {
  const fuentes = [];
  const cam = { id: 'a', tipo: 'direccion', url: 'http://192.168.0.2/' };
  const hub = new Hub({
    buscar: () => cam,
    crear: (_cam, eventos) => {
      const f = { ...eventos, detenida: false, detener() { this.detenida = true; } };
      fuentes.push(f);
      return f;
    },
    esperaInactiva: 40,
    sinCuadros: 1000,
    reintentos: [20, 40],
    ...opciones,
  });
  return { hub, fuentes };
}

test('una sola conexión para varios visores, se corta cuando no queda nadie', async (t) => {
  const { hub, fuentes } = hubFalso();
  t.after(() => hub.cerrar());
  const [a, b] = [visor(), visor()];
  hub.suscribir('a', a);
  hub.suscribir('a', b);
  assert.equal(fuentes.length, 1);
  fuentes[0].alFrame(jpeg());
  assert.deepEqual([a.cuadros, b.cuadros], [1, 1]);
  hub.desuscribir('a', a);
  await dormir(60);
  assert.equal(fuentes[0].detenida, false);
  hub.desuscribir('a', b);
  await dormir(80);
  assert.equal(fuentes[0].detenida, true);
});

test('reconecta después de un error y después de quedarse sin cuadros', async (t) => {
  const { hub, fuentes } = hubFalso({ sinCuadros: 60 });
  t.after(() => hub.cerrar());
  const a = visor();
  hub.suscribir('a', a);
  fuentes[0].alFallar(new Error('x'));
  await esperar(() => fuentes.length === 2);
  assert.ok(a.estados.includes('sin_senal'));
  fuentes[0].alFrame(jpeg());
  assert.equal(a.cuadros, 0, 'la fuente vieja ya no cuenta');
  await esperar(() => fuentes.length === 3);
  assert.equal(fuentes[1].detenida, true);
});

test('lo que publica un equipo lo ve otro visor', async (t) => {
  const app = await levantar(t);
  const cookie = await sesion(app);
  const alta = await pedir(app, '/api/camaras', { metodo: 'POST', cookie, datos: { tipo: 'equipo', nombre: 'Celu', deviceId: 'equipo-1' } });
  const { id } = alta.json.camara;
  const emisor = await abrirWs(app, cookie);
  const mirador = await abrirWs(app, cookie);
  mirador.send(JSON.stringify({ t: 'ver', camaras: [id] }));
  await esperar(() => mirador.mensajes.some((m) => m.mensaje === 'Sin señal: abrí Garita en Celu.'));

  const cuadro = (j) => Buffer.concat([Buffer.from([1, id.length]), Buffer.from(id), j]);
  emisor.send(JSON.stringify({ t: 'publicar', camId: id, deviceId: 'otro' }));
  emisor.send(cuadro(jpeg('no')));
  emisor.send(JSON.stringify({ t: 'publicar', camId: id, deviceId: 'equipo-1' }));
  emisor.send(cuadro(Buffer.from('esto no es una imagen')));
  emisor.send(cuadro(jpeg('si')));
  await esperar(() => mirador.cuadros.length);
  assert.equal(mirador.cuadros.length, 1);
  assert.deepEqual(mirador.cuadros[0].jpeg, jpeg('si'));
  emisor.close();
  await esperar(() => mirador.mensajes.filter((m) => m.estado === 'sin_senal').length >= 2);
  mirador.close();
});

test('MJPEG con Digest de punta a punta', async (t) => {
  const { createHash } = await import('node:crypto');
  const md5 = (s) => createHash('md5').update(s).digest('hex');
  const camara = await servidor(t, (req, res) => {
    const h = req.headers.authorization ?? '';
    const v = (k) => new RegExp(`${k}="?([^",]*)`).exec(h)?.[1];
    const esperado = md5([md5('admin:cam:clave-cam'), 'n1', v('nc'), v('cnonce'), 'auth', md5(`GET:${v('uri')}`)].join(':'));
    if (v('response') !== esperado) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="cam", nonce="n1", qop="auth"' });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=f' });
    const reloj = setInterval(() => res.write(Buffer.concat([Buffer.from(`--f\r\nContent-Length: ${jpeg().length}\r\n\r\n`), jpeg(), Buffer.from('\r\n')])), 20);
    res.on('close', () => clearInterval(reloj));
  });
  const app = await levantar(t);
  const cookie = await sesion(app);
  const datos = { tipo: 'direccion', nombre: 'D', url: `${camara.url}/v`, usuario: 'admin', clave: 'clave-cam' };
  const probar = await pedir(app, '/api/probar', { metodo: 'POST', cookie, datos });
  assert.equal(probar.estado, 200, probar.texto);
  const mal = await pedir(app, '/api/probar', { metodo: 'POST', cookie, datos: { ...datos, clave: 'otra' } });
  assert.match(mal.json.error, /Usuario o clave incorrectos/);
});

test('ONVIF: detecta, mueve y frena sola si se corta el aviso', async (t) => {
  const onvif = await onvifFalso(t);
  const app = await levantar(t, { tiempos: { sinSenalMotor: 250 } });
  const cookie = await sesion(app);
  const post = (ruta, datos) => pedir(app, ruta, { metodo: 'POST', cookie, datos });
  const credenciales = { host: '127.0.0.1', usuario: 'admin', clave: 'secreta', onvifPuerto: onvif.puerto };

  const mal = await post('/api/onvif/detectar', { ...credenciales, clave: 'no' });
  assert.match(mal.json.error, /usuario o la clave/);
  const det = await post('/api/onvif/detectar', credenciales);
  assert.equal(det.estado, 200, det.texto);
  assert.equal(det.json.ptz, true);
  assert.equal(det.json.alta.url, 'rtsp://127.0.0.1:8554/main');
  assert.equal(det.json.fluida.url, 'rtsp://127.0.0.1:8554/sub');

  const alta = await post('/api/camaras', { tipo: 'seguridad', nombre: 'PTZ', marca: 'onvif', ...credenciales, onvif: det.json });
  const { id } = alta.json.camara;
  assert.equal(alta.json.camara.ptz, true);

  const ws = await abrirWs(app, cookie);
  ws.send(JSON.stringify({ t: 'mover', camId: id, pan: 1 }));
  await esperar(() => onvif.ordenes.some((o) => o.accion === 'ContinuousMove'));
  // Sin más avisos: la PC tiene que frenar la cámara.
  await esperar(() => onvif.ordenes.some((o) => o.accion === 'Stop'), 3000);

  onvif.ordenes.length = 0;
  ws.send(JSON.stringify({ t: 'mover', camId: id, tilt: -1 }));
  await esperar(() => onvif.ordenes.some((o) => o.accion === 'ContinuousMove'));
  ws.terminate();
  await esperar(() => onvif.ordenes.some((o) => o.accion === 'Stop'), 1000);
  assert.deepEqual(onvif.ordenes.map((o) => o.accion), ['ContinuousMove', 'Stop']);
});
