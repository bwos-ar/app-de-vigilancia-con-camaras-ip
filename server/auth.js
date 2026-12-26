import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { ErrorUsuario } from './errores.js';

const scrypt = promisify(crypto.scrypt);
const DURACION = 30 * 24 * 60 * 60 * 1000;
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

export class Auth {
  constructor(almacen, { ahora = Date.now, dormir = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.almacen = almacen;
    this.ahora = ahora;
    this.dormir = dormir;
    this.clave = almacen.leer('clave.json', null);
    this.sesiones = this.clave ? almacen.leer('sesiones.json', {}) : {};
    this.intentos = new Map();
    this.creando = false;
  }

  get configurado() {
    return Boolean(this.clave);
  }

  async crearClave(clave) {
    if (this.clave || this.creando) throw new ErrorUsuario('La clave ya está creada.', 409);
    if (typeof clave !== 'string' || clave.length < 8 || clave.length > 200) {
      throw new ErrorUsuario('La clave tiene que tener al menos 8 caracteres.');
    }
    this.creando = true;
    try {
      const sal = crypto.randomBytes(16);
      const hash = await scrypt(clave, sal, 64);
      this.clave = { sal: sal.toString('hex'), hash: hash.toString('hex') };
      this.almacen.escribir('clave.json', this.clave);
      this.sesiones = {};
      this.guardarSesiones();
    } finally {
      this.creando = false;
    }
  }

  async entrar(clave, ip) {
    if (!this.clave) throw new ErrorUsuario('Todavía no hay una clave creada.', 409);
    let reg = this.intentos.get(ip);
    if (!reg) {
      if (this.intentos.size > 1000) this.intentos.clear();
      reg = { fallos: 0, hasta: 0, ocupado: false };
      this.intentos.set(ip, reg);
    }
    const espera = Math.ceil((reg.hasta - this.ahora()) / 1000);
    if (espera > 0) throw new ErrorUsuario(`Demasiados intentos. Esperá ${espera} segundos y probá de nuevo.`, 429);
    // Un intento a la vez por IP, para que no se salteen el freno mandando muchos juntos.
    if (reg.ocupado) throw new ErrorUsuario('Ya hay un intento en curso. Probá de nuevo en un momento.', 429);
    reg.ocupado = true;
    try {
      if (reg.fallos) await this.dormir(Math.min(reg.fallos * 400, 3000));
      const hash = await scrypt(typeof clave === 'string' ? clave.slice(0, 200) : '', Buffer.from(this.clave.sal, 'hex'), 64);
      if (!crypto.timingSafeEqual(hash, Buffer.from(this.clave.hash, 'hex'))) {
        reg.fallos += 1;
        if (reg.fallos % 5 === 0) reg.hasta = this.ahora() + Math.min(60_000 * 2 ** (reg.fallos / 5 - 1), 15 * 60_000);
        throw new ErrorUsuario('La clave no es correcta.', 401);
      }
      this.intentos.delete(ip);
      return this.crearSesion();
    } finally {
      reg.ocupado = false;
    }
  }

  crearSesion() {
    const token = crypto.randomBytes(32).toString('base64url');
    for (const [h, vence] of Object.entries(this.sesiones)) {
      if (vence < this.ahora()) delete this.sesiones[h];
    }
    this.sesiones[hashToken(token)] = this.ahora() + DURACION;
    this.guardarSesiones();
    return token;
  }

  // Devuelve el hash de la sesión si sigue vigente.
  validar(token) {
    if (!token) return null;
    const h = hashToken(token);
    return Object.hasOwn(this.sesiones, h) && this.sesiones[h] > this.ahora() ? h : null;
  }

  cerrar(token) {
    const h = this.validar(token);
    if (h) {
      delete this.sesiones[h];
      this.guardarSesiones();
    }
    return h;
  }

  guardarSesiones() {
    this.almacen.escribir('sesiones.json', this.sesiones);
  }
}

// Nombres distintos: una cookie Secure no se puede pisar desde http en el mismo host.
export const nombreCookie = (seguro) => (seguro ? 'garita_ss' : 'garita_s');

export function leerToken(req) {
  const nombre = nombreCookie(req.socket.encrypted);
  for (const parte of (req.headers.cookie ?? '').split(';')) {
    const [k, v] = parte.trim().split('=');
    if (k === nombre) return v;
  }
  return null;
}

export function cookieSesion(token, seguro) {
  const maxAge = token ? DURACION / 1000 : 0;
  return `${nombreCookie(seguro)}=${token ?? ''}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${seguro ? '; Secure' : ''}`;
}
