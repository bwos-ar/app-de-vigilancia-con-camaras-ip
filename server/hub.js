// Una sola conexión por cámara, repartida entre todos los que la miran.
import { crearFuente, mensajeDeError } from './sources/index.js';
import { mensajeSinEquipo, cuadroValido } from './sources/device.js';

export class Hub {
  constructor({ buscar, crear = crearFuente, resolver, esperaInactiva = 10_000, sinCuadros = 10_000, reintentos = [1000, 2000, 5000, 10_000, 15_000], esperaClave = 60_000 }) {
    Object.assign(this, { buscar, crear, resolver, esperaInactiva, sinCuadros, reintentos, esperaClave });
    this.canales = new Map();
  }

  canal(id) {
    let c = this.canales.get(id);
    if (!c) {
      const cam = this.buscar(id);
      if (!cam) return null;
      c = { id, mirando: new Set(), fuente: null, estado: 'sin_senal', mensaje: '', intento: 0, generacion: 0, publicador: null, ultimo: null };
      if (cam.tipo === 'equipo') c.mensaje = mensajeSinEquipo(cam);
      this.canales.set(id, c);
    }
    return c;
  }

  cambiarEstado(c, estado, mensaje = '') {
    if (c.estado === estado && c.mensaje === mensaje) return;
    c.estado = estado;
    c.mensaje = mensaje;
    for (const v of c.mirando) v.estado(c.id, estado, mensaje);
  }

  suscribir(id, visor) {
    const c = this.canal(id);
    if (!c || c.mirando.has(visor)) return;
    clearTimeout(c.tInactiva);
    c.mirando.add(visor);
    const cam = this.buscar(id);
    if (cam.tipo !== 'equipo' && !c.fuente && !c.tReintento) this.arrancar(c);
    visor.estado(id, c.estado, c.mensaje);
    if (c.ultimo && c.estado === 'en_vivo') visor.cuadro(id, c.ultimo);
  }

  desuscribir(id, visor) {
    const c = this.canales.get(id);
    if (!c || !c.mirando.delete(visor) || c.mirando.size) return;
    clearTimeout(c.tInactiva);
    c.tInactiva = setTimeout(() => {
      if (!c.mirando.size && !c.publicador) this.detener(c);
    }, this.esperaInactiva);
  }

  arrancar(c) {
    const cam = this.buscar(c.id);
    if (!cam) return;
    const generacion = ++c.generacion;
    const vigente = () => c.generacion === generacion;
    this.cambiarEstado(c, 'conectando', c.intento ? c.mensaje : '');
    const cortado = () => this.fallar(c, new Error('sin cuadros'));
    this.vigilar(c, cortado);
    c.fuente = this.crear(cam, {
      resolver: this.resolver,
      alFrame: (cuadro) => vigente() && this.repartir(c, cuadro, cortado),
      alFallar: (e) => vigente() && this.fallar(c, e),
    });
  }

  vigilar(c, accion) {
    clearTimeout(c.tCorte);
    c.tCorte = setTimeout(accion, this.sinCuadros);
  }

  repartir(c, cuadro, alCortarse) {
    c.intento = 0;
    c.ultimo = cuadro;
    this.cambiarEstado(c, 'en_vivo');
    this.vigilar(c, alCortarse);
    for (const v of c.mirando) v.cuadro(c.id, cuadro);
  }

  fallar(c, error) {
    this.cortar(c);
    const cam = this.buscar(c.id);
    if (!cam) return;
    this.cambiarEstado(c, 'sin_senal', mensajeDeError(error, cam));
    if (!c.mirando.size) return;
    let espera = this.reintentos[Math.min(c.intento, this.reintentos.length - 1)];
    // Con la clave mal, insistir seguido hace que muchas cámaras bloqueen el usuario.
    if (error?.estadoHttp === 401 || error?.estadoHttp === 403) espera = Math.max(espera, this.esperaClave);
    c.intento += 1;
    c.tReintento = setTimeout(() => {
      c.tReintento = null;
      this.arrancar(c);
    }, espera);
  }

  cortar(c) {
    c.generacion += 1;
    clearTimeout(c.tCorte);
    clearTimeout(c.tReintento);
    c.tReintento = null;
    c.fuente?.detener();
    c.fuente = null;
    c.ultimo = null;
  }

  detener(c) {
    this.cortar(c);
    c.intento = 0;
    c.estado = 'sin_senal';
    const cam = this.buscar(c.id);
    c.mensaje = cam?.tipo === 'equipo' ? mensajeSinEquipo(cam) : '';
  }

  // Cámara editada: se vuelve a conectar con los datos nuevos.
  actualizar(id) {
    const c = this.canales.get(id);
    const cam = this.buscar(id);
    if (!c || !cam) return;
    if (cam.tipo === 'equipo') {
      if (!c.publicador) this.cambiarEstado(c, 'sin_senal', mensajeSinEquipo(cam));
      return;
    }
    this.cortar(c);
    c.intento = 0;
    if (c.mirando.size) this.arrancar(c);
  }

  eliminar(id) {
    const c = this.canales.get(id);
    if (!c) return;
    this.cortar(c);
    clearTimeout(c.tInactiva);
    this.canales.delete(id);
  }

  publicar(id, publicador) {
    const c = this.canal(id);
    if (!c) return null;
    const anterior = c.publicador;
    c.publicador = publicador;
    if (c.estado !== 'en_vivo') this.cambiarEstado(c, 'conectando');
    this.vigilar(c, () => this.sinEquipo(c));
    return anterior === publicador ? null : anterior;
  }

  sinEquipo(c) {
    const cam = this.buscar(c.id);
    c.ultimo = null;
    if (cam) this.cambiarEstado(c, 'sin_senal', mensajeSinEquipo(cam));
  }

  cuadroDeEquipo(id, publicador, cuadro) {
    const c = this.canales.get(id);
    if (!c || c.publicador !== publicador || !cuadroValido(cuadro)) return false;
    this.repartir(c, cuadro, () => this.sinEquipo(c));
    return true;
  }

  despublicar(id, publicador) {
    const c = this.canales.get(id);
    if (!c || c.publicador !== publicador) return false;
    c.publicador = null;
    clearTimeout(c.tCorte);
    this.sinEquipo(c);
    return true;
  }

  publicadorDe(id) {
    return this.canales.get(id)?.publicador ?? null;
  }

  cerrar() {
    for (const c of this.canales.values()) {
      this.cortar(c);
      clearTimeout(c.tInactiva);
    }
    this.canales.clear();
  }
}
