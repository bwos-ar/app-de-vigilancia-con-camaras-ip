import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { esIpLocal, esLoopback, resolverLocal, hostValido } from '../server/net.js';
import { autorizacion, leerDesafio, ClienteCamara } from '../server/sources/http.js';
import { ocultarSecretos } from '../server/errores.js';
import { servidor, jpeg } from './ayudas.js';

test('rangos privados', () => {
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.0.2']) assert.ok(esIpLocal(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '100.128.0.1', '0.0.0.0', '::', '2001:db8::1', '::ffff:8.8.8.8', 'hola']) assert.ok(!esIpLocal(ip), ip);
  assert.ok(esLoopback('::ffff:127.0.0.1') && !esLoopback('192.168.0.1'));
});

test('rechaza nombres que apuntan afuera, aunque sea en parte', async () => {
  const mezcla = async () => [{ address: '192.168.1.5' }, { address: '93.184.216.34' }];
  await assert.rejects(resolverLocal('camara.example.com', mezcla), /no es de tu red local/);
  await assert.rejects(resolverLocal('8.8.8.8'), /no es de tu red local/);
  assert.equal(await resolverLocal('camara.local', async () => [{ address: '192.168.1.9' }]), '192.168.1.9');
});

test('cabecera Host: solo localhost, IPs y el nombre de la máquina', () => {
  for (const h of ['localhost:8080', '127.0.0.1', '192.168.1.4:8443', '[::1]:8080']) assert.ok(hostValido(h), h);
  for (const h of ['atacante.example.com', 'localhost.example.com', 'a@localhost', '', undefined]) assert.ok(!hostValido(h), String(h));
});

test('Digest: MD5 con qop=auth, como define el RFC 2617', () => {
  const md5 = (x) => createHash('md5').update(x).digest('hex');
  const desafio = leerDesafio('Digest realm="camara@example.com", qop="auth,auth-int", nonce="abc123", opaque="zzz"');
  const h = autorizacion(desafio, { usuario: 'ana', clave: 'una clave', metodo: 'GET', ruta: '/dir/index.html', nc: 1, cnonce: '0a4f113b' });
  const esperado = md5(`${md5('ana:camara@example.com:una clave')}:abc123:00000001:0a4f113b:auth:${md5('GET:/dir/index.html')}`);
  assert.ok(h.includes(`response="${esperado}"`), h);
  assert.ok(h.includes('opaque="zzz"'), h);
});

test('cliente: sigue redirecciones locales sin llevar la clave y frena las externas', async (t) => {
  const vistas = [];
  const otra = await servidor(t, (req, res) => {
    vistas.push(req.headers.authorization);
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    res.end(jpeg());
  });
  const srv = await servidor(t, (req, res) => {
    if (!req.headers.authorization) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' });
      return res.end();
    }
    res.writeHead(302, { Location: req.url === '/fuera' ? 'http://93.184.216.34/' : `${otra.url}/` });
    res.end();
  });
  const c = new ClienteCamara({ usuario: 'a', clave: 'b' });
  t.after(() => c.cerrar());
  (await c.pedir(`${srv.url}/dentro`)).resume();
  assert.deepEqual(vistas, [undefined]);
  await assert.rejects(c.pedir(`${srv.url}/fuera`), /no es de tu red local/);
});

test('oculta claves en direcciones y registros', () => {
  const s = ocultarSecretos('rtsp://admin:s3cr3to@10.0.0.2/x http://10.0.0.2/v?user=a&pwd=s3cr3to https://api.example.com/bot123:AbC/sendPhoto');
  assert.ok(!/s3cr3to|AbC/.test(s), s);
});
