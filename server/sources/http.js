// Cliente HTTP para cámaras: Basic y Digest, redirecciones solo dentro de la red local.
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { resolverLocal } from '../net.js';
import { ErrorUsuario } from '../errores.js';

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

export function leerDesafio(cabeceras) {
  const lista = [cabeceras ?? []].flat();
  const digest = lista.find((c) => /^\s*digest\s/i.test(c));
  if (digest) {
    const d = { esquema: 'digest' };
    for (const m of digest.replace(/^\s*digest\s+/i, '').matchAll(/([a-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]*))/gi)) {
      d[m[1].toLowerCase()] = m[2] ?? m[3];
    }
    return d;
  }
  return lista.some((c) => /^\s*basic\b/i.test(c)) ? { esquema: 'basic' } : null;
}

export function autorizacion(desafio, { usuario, clave, metodo, ruta, nc = 1, cnonce = crypto.randomBytes(8).toString('hex') }) {
  if (desafio.esquema === 'basic') return `Basic ${Buffer.from(`${usuario}:${clave}`).toString('base64')}`;
  const algoritmo = (desafio.algorithm ?? 'MD5').toUpperCase();
  if (algoritmo !== 'MD5' && algoritmo !== 'MD5-SESS') throw new ErrorUsuario(`La cámara pide una autenticación que Garita no maneja (${algoritmo}).`);
  const { realm = '', nonce = '', opaque } = desafio;
  let ha1 = md5(`${usuario}:${realm}:${clave}`);
  if (algoritmo === 'MD5-SESS') ha1 = md5(`${ha1}:${nonce}:${cnonce}`);
  const ha2 = md5(`${metodo}:${ruta}`);
  const qop = (desafio.qop ?? '').split(',').map((q) => q.trim()).includes('auth') ? 'auth' : '';
  const ncTexto = nc.toString(16).padStart(8, '0');
  const response = qop ? md5(`${ha1}:${nonce}:${ncTexto}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`);
  const esc = (v) => String(v).replace(/["\\]/g, '\\$&');
  let h = `Digest username="${esc(usuario)}", realm="${esc(realm)}", nonce="${esc(nonce)}", uri="${esc(ruta)}", response="${response}"`;
  if (desafio.algorithm) h += `, algorithm=${desafio.algorithm}`;
  if (opaque !== undefined) h += `, opaque="${esc(opaque)}"`;
  if (qop) h += `, qop=auth, nc=${ncTexto}, cnonce="${cnonce}"`;
  return h;
}

export class ClienteCamara {
  constructor({ usuario = '', clave = '', resolver, timeout = 7000 } = {}) {
    Object.assign(this, { usuario, clave, resolver, timeout, desafio: null, nc: 0, abierta: null, cerrado: false });
    this.agentes = {
      'http:': new http.Agent({ keepAlive: true, maxSockets: 2 }),
      'https:': new https.Agent({ keepAlive: true, maxSockets: 2 }),
    };
  }

  enviar(url, ip, desafio) {
    const seguro = url.protocol === 'https:';
    const ruta = url.pathname + url.search;
    const headers = { Host: url.host, Accept: '*/*', 'User-Agent': 'Garita' };
    if (desafio && (this.usuario || this.clave)) {
      this.nc += 1;
      headers.Authorization = autorizacion(desafio, { usuario: this.usuario, clave: this.clave, metodo: 'GET', ruta, nc: this.nc });
    }
    return new Promise((resolve, reject) => {
      if (this.cerrado) return reject(new Error('cerrado'));
      const req = (seguro ? https : http).request({
        host: ip,
        port: url.port || (seguro ? 443 : 80),
        path: ruta,
        headers,
        agent: this.agentes[url.protocol],
        // Las cámaras de una casa usan certificados autofirmados.
        rejectUnauthorized: false,
        servername: /^[\d.]+$|:/.test(url.hostname) ? '' : url.hostname,
        timeout: this.timeout,
      }, resolve);
      req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
      req.on('error', reject);
      req.end();
      this.abierta = req;
    });
  }

  // Devuelve la respuesta 200 ya autenticada.
  async pedir(direccion) {
    let url = new URL(direccion);
    const origen = url.host;
    let propias = true;
    let reintentos = 0;
    for (let salto = 0; salto < 6; salto += 1) {
      const ip = await resolverLocal(url.hostname, this.resolver);
      const usado = propias ? this.desafio : null;
      const res = await this.enviar(url, ip, usado);
      if (res.statusCode === 200) return res;
      res.resume();
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        url = new URL(res.headers.location, url);
        if (!['http:', 'https:'].includes(url.protocol)) throw new ErrorUsuario('La cámara redirige a una dirección que no se puede abrir.');
        // Si redirige a otro lado, las credenciales no viajan.
        propias = url.host === origen;
        continue;
      }
      if (res.statusCode === 401 && propias && reintentos < 2 && (this.usuario || this.clave)) {
        const desafio = leerDesafio(res.headers['www-authenticate']);
        if (desafio && (!usado || desafio.esquema === 'digest')) {
          this.desafio = desafio;
          this.nc = 0;
          reintentos += 1;
          continue;
        }
      }
      throw Object.assign(new Error(`HTTP ${res.statusCode}`), { estadoHttp: res.statusCode });
    }
    throw new ErrorUsuario('La cámara redirige demasiadas veces.');
  }

  cerrar() {
    this.cerrado = true;
    this.abierta?.destroy();
    for (const a of Object.values(this.agentes)) a.destroy();
  }
}
