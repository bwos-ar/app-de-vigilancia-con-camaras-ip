// Simuladores y utilidades para las pruebas. Todo corre en 127.0.0.1 y en carpetas temporales.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import { generate } from 'selfsigned';
import { iniciar } from '../server/index.js';

export const CLAVE = 'clave-de-prueba';

export const carpetaTemporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'garita-'));

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

export async function esperar(condicion, ms = 5000) {
  const limite = Date.now() + ms;
  while (!(await condicion())) {
    if (Date.now() > limite) throw new Error('No pasó a tiempo');
    await dormir(20);
  }
}

// JPEG mínimo con marcas válidas; `relleno` distingue un cuadro de otro.
export const jpeg = (relleno = 'x') => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 2 + relleno.length]), Buffer.from(relleno, 'latin1'), Buffer.from([0xff, 0xd9])]);

export async function levantar(t, opciones = {}) {
  const datos = opciones.datos ?? carpetaTemporal();
  const app = await iniciar({ puerto: 0, puertoHttps: 0, datos, ...opciones });
  t.after(async () => {
    await app.cerrar();
    fs.rmSync(datos, { recursive: true, force: true });
  });
  return { ...app, datos, base: `http://127.0.0.1:${app.puertos.http}` };
}

export function pedir(app, ruta, { metodo = 'GET', datos, cookie, cabeceras = {}, host = '127.0.0.1', seguro = false } = {}) {
  const puerto = seguro ? app.puertos.https : app.puertos.http;
  const propio = `${host}:${puerto}`;
  const cuerpo = datos === undefined ? null : JSON.stringify(datos);
  const headers = {
    ...(metodo !== 'GET' && { Origin: `${seguro ? 'https' : 'http'}://${propio}`, 'Content-Type': 'application/json' }),
    ...(cuerpo && { 'Content-Length': Buffer.byteLength(cuerpo) }),
    ...(cookie && { Cookie: cookie }),
    ...cabeceras,
  };
  return new Promise((resolve, reject) => {
    const lib = seguro ? import('node:https') : Promise.resolve(http);
    lib.then((m) => {
      const req = (m.default ?? m).request({ host, port: puerto, path: ruta, method: metodo, headers, rejectUnauthorized: false }, (res) => {
        const partes = [];
        res.on('data', (d) => partes.push(d));
        res.on('end', () => {
          const crudo = Buffer.concat(partes);
          let json = null;
          try {
            json = JSON.parse(crudo);
          } catch { /* no era JSON */ }
          resolve({ estado: res.statusCode, cabeceras: res.headers, texto: crudo.toString(), crudo, json });
        });
      });
      req.on('error', reject);
      req.end(cuerpo);
    });
  });
}

export async function sesion(app) {
  const ruta = app.auth.configurado ? '/api/entrar' : '/api/crear-clave';
  const r = await pedir(app, ruta, { metodo: 'POST', datos: { clave: CLAVE } });
  return r.cabeceras['set-cookie'][0].split(';')[0];
}

export function abrirWs(app, cookie, origen = app.base) {
  const ws = new WebSocket(`ws://127.0.0.1:${app.puertos.http}/ws`, { headers: { Cookie: cookie, Origin: origen } });
  ws.mensajes = [];
  ws.cuadros = [];
  ws.on('message', (d, binario) => {
    if (binario) ws.cuadros.push({ id: d.toString('ascii', 2, 2 + d[1]), jpeg: d.subarray(2 + d[1]) });
    else ws.mensajes.push(JSON.parse(d));
  });
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

export async function servidor(t, manejador) {
  const s = http.createServer(manejador);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => {
    s.close();
    s.closeAllConnections();
  });
  return { puerto: s.address().port, url: `http://127.0.0.1:${s.address().port}`, s };
}

// Cámara ONVIF de mentira: contesta lo justo y anota las órdenes de movimiento.
export async function onvifFalso(t, { usuario = 'admin', clave = 'secreta' } = {}) {
  const ordenes = [];
  const xml = (cuerpo) => `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema"><s:Body>${cuerpo}</s:Body></s:Envelope>`;
  let base;
  const perfil = (token, w, h) => `<trt:Profiles token="${token}" fixed="true"><tt:Name>${token}</tt:Name><tt:VideoSourceConfiguration token="vsc"><tt:Name>v</tt:Name><tt:SourceToken>fuente</tt:SourceToken></tt:VideoSourceConfiguration><tt:VideoEncoderConfiguration token="enc_${token}"><tt:Name>e</tt:Name><tt:Encoding>H264</tt:Encoding><tt:Resolution><tt:Width>${w}</tt:Width><tt:Height>${h}</tt:Height></tt:Resolution></tt:VideoEncoderConfiguration><tt:PTZConfiguration token="ptz"><tt:Name>p</tt:Name><tt:NodeToken>nodo</tt:NodeToken></tt:PTZConfiguration></trt:Profiles>`;
  const srv = await servidor(t, (req, res) => {
    let cuerpo = '';
    req.on('data', (d) => { cuerpo += d; });
    req.on('end', () => {
      const accion = /<(?:\w+:)?Body[^>]*>\s*<(?:\w+:)?(\w+)/.exec(cuerpo)?.[1];
      const responder = (c, estado = 200) => {
        res.writeHead(estado, { 'Content-Type': 'application/soap+xml' });
        res.end(xml(c));
      };
      if (accion !== 'GetSystemDateAndTime') {
        const u = /<(?:\w+:)?Username>([^<]*)</.exec(cuerpo)?.[1];
        const digest = /<(?:\w+:)?Password[^>]*>([^<]*)</.exec(cuerpo)?.[1];
        const nonce = /<(?:\w+:)?Nonce[^>]*>([^<]*)</.exec(cuerpo)?.[1] ?? '';
        const creado = /<(?:\w+:)?Created[^>]*>([^<]*)</.exec(cuerpo)?.[1] ?? '';
        const esperado = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(nonce, 'base64'), Buffer.from(creado), Buffer.from(clave)])).digest('base64');
        if (u !== usuario || digest !== esperado) {
          return responder('<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>ter:NotAuthorized</s:Value></s:Subcode></s:Code><s:Reason><s:Text>Sender not authorized</s:Text></s:Reason></s:Fault>', 400);
        }
      }
      const ahora = new Date();
      const servicio = (ns, ruta) => `<tds:Service><tds:Namespace>${ns}</tds:Namespace><tds:XAddr>http://10.99.99.99/onvif/${ruta}</tds:XAddr></tds:Service>`;
      const respuestas = {
        GetSystemDateAndTime: `<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:DateTimeType>Manual</tt:DateTimeType><tt:UTCDateTime><tt:Time><tt:Hour>${ahora.getUTCHours()}</tt:Hour><tt:Minute>${ahora.getUTCMinutes()}</tt:Minute><tt:Second>${ahora.getUTCSeconds()}</tt:Second></tt:Time><tt:Date><tt:Year>${ahora.getUTCFullYear()}</tt:Year><tt:Month>${ahora.getUTCMonth() + 1}</tt:Month><tt:Day>${ahora.getUTCDate()}</tt:Day></tt:Date></tt:UTCDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>`,
        GetServices: `<tds:GetServicesResponse>${servicio('http://www.onvif.org/ver10/device/wsdl', 'device_service')}${servicio('http://www.onvif.org/ver10/media/wsdl', 'media')}${servicio('http://www.onvif.org/ver20/ptz/wsdl', 'ptz')}</tds:GetServicesResponse>`,
        GetDeviceInformation: '<tds:GetDeviceInformationResponse><tds:Manufacturer>Prueba</tds:Manufacturer><tds:Model>X</tds:Model></tds:GetDeviceInformationResponse>',
        GetProfiles: `<trt:GetProfilesResponse>${perfil('principal', 1920, 1080)}${perfil('secundario', 640, 360)}</trt:GetProfilesResponse>`,
        GetVideoSources: '<trt:GetVideoSourcesResponse><trt:VideoSources token="fuente"><tt:Framerate>15</tt:Framerate><tt:Resolution><tt:Width>1920</tt:Width><tt:Height>1080</tt:Height></tt:Resolution></trt:VideoSources></trt:GetVideoSourcesResponse>',
        GetStreamUri: `<trt:GetStreamUriResponse><trt:MediaUri><tt:Uri>rtsp://0.0.0.0:8554/${/secundario/.test(cuerpo) ? 'sub' : 'main'}</tt:Uri></trt:MediaUri></trt:GetStreamUriResponse>`,
        ContinuousMove: '<tptz:ContinuousMoveResponse/>',
        Stop: '<tptz:StopResponse/>',
      };
      if (accion === 'ContinuousMove' || accion === 'Stop') ordenes.push({ accion, cuerpo, t: Date.now() });
      if (!respuestas[accion]) return responder('<s:Fault><s:Reason><s:Text>no implementado</s:Text></s:Reason></s:Fault>', 500);
      responder(respuestas[accion]);
    });
  });
  base = srv.url;
  return { puerto: srv.puerto, url: base, ordenes };
}

// Servidor SMTP que se queda con los correos. Exige STARTTLS, como uno real en el puerto 587.
export async function sumideroSmtp(t, { usuario = 'casa@example.com', clave = 'secreta-smtp' } = {}) {
  const cert = await generate([{ name: 'commonName', value: 'localhost' }], {
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }],
  });
  const correos = [];
  const atender = (socket, seguro) => {
    let pendiente = '';
    let datos = null;
    let login = null;
    const decir = (s) => socket.write(`${s}\r\n`);
    const entrar = (u, c) => decir(u === usuario && c === clave ? '235 ok' : '535 5.7.8 credenciales incorrectas');
    const alRecibir = (d) => {
      pendiente += d.toString('latin1');
      let i;
      while ((i = pendiente.indexOf('\r\n')) >= 0) {
        const linea = pendiente.slice(0, i);
        pendiente = pendiente.slice(i + 2);
        if (datos !== null) {
          if (linea === '.') {
            correos.push(datos);
            datos = null;
            decir('250 ok');
          } else datos += `${linea}\n`;
        } else if (login) {
          login.push(Buffer.from(linea, 'base64').toString());
          if (login.length === 1) decir('334 UGFzc3dvcmQ6');
          else {
            entrar(...login);
            login = null;
          }
        } else if (/^EHLO/i.test(linea)) decir(seguro ? '250-sumidero\r\n250 AUTH PLAIN LOGIN' : '250-sumidero\r\n250 STARTTLS');
        else if (/^STARTTLS/i.test(linea)) {
          decir('220 adelante');
          socket.removeListener('data', alRecibir);
          const cifrado = new tls.TLSSocket(socket, { isServer: true, key: cert.private, cert: cert.cert });
          cifrado.on('error', () => {});
          atender(cifrado, true);
          return;
        } else if (/^AUTH PLAIN /i.test(linea)) {
          const [, u, c] = Buffer.from(linea.slice(11), 'base64').toString().split('\0');
          entrar(u, c);
        } else if (/^AUTH LOGIN/i.test(linea)) {
          login = [];
          decir('334 VXNlcm5hbWU6');
        } else if (/^DATA/i.test(linea)) {
          datos = '';
          decir('354 mandá');
        } else if (/^QUIT/i.test(linea)) socket.end('221 chau\r\n');
        else decir('250 ok');
      }
    };
    socket.on('data', alRecibir);
  };
  const s = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write('220 sumidero\r\n');
    atender(socket, false);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  return { puerto: s.address().port, ca: cert.cert, correos, usuario, clave };
}

export async function telegramFalso(t, token = '123456:abcDEF') {
  const enviados = [];
  const srv = await servidor(t, (req, res) => {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const m = /^\/bot([^/]+)\/(\w+)/.exec(req.url);
      const responder = (estado, cuerpo) => {
        res.writeHead(estado, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(cuerpo));
      };
      if (m?.[1] !== token) return responder(401, { ok: false, description: 'Unauthorized' });
      if (m[2] === 'getUpdates') return responder(200, { ok: true, result: [{ message: { chat: { id: 42, first_name: 'Ana', last_name: 'Prueba' } } }] });
      enviados.push({ metodo: m[2], cuerpo: Buffer.concat(partes).toString('latin1') });
      responder(200, { ok: true, result: {} });
    });
  });
  return { url: srv.url, token, enviados };
}
