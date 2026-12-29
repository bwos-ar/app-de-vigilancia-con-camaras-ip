// Detección de movimiento en la PC: funciona aunque no haya ningún navegador abierto.
import { lanzarFfmpeg, buscarFfmpeg } from './ffmpeg.js';

export const ANCHO = 96;
export const ALTO = 54;
const PIXELES = ANCHO * ALTO;

// umbral: cuánto tiene que cambiar un punto (0-255). area: qué parte de la imagen tiene que cambiar.
export const NIVELES = {
  baja: { umbral: 30, area: 0.05 },
  media: { umbral: 22, area: 0.02 },
  alta: { umbral: 16, area: 0.007 },
};

function suavizar(src, dst) {
  for (let y = 0; y < ALTO; y += 1) {
    for (let x = 0; x < ANCHO; x += 1) {
      let suma = 0;
      let n = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(ALTO - 1, y + 1); j += 1) {
        for (let i = Math.max(0, x - 1); i <= Math.min(ANCHO - 1, x + 1); i += 1) {
          suma += src[j * ANCHO + i];
          n += 1;
        }
      }
      dst[y * ANCHO + x] = suma / n;
    }
  }
  return dst;
}

export class Analizador {
  constructor(sensibilidad = 'media', { calentamiento = 12 } = {}) {
    this.nivel = NIVELES[sensibilidad] ?? NIVELES.media;
    this.calentamiento = calentamiento;
    this.actual = new Float32Array(PIXELES);
    this.fondo = new Float32Array(PIXELES);
    this.reiniciar();
  }

  // rapido: se reaprende el fondo en pocas muestras.
  reiniciar({ rapido = false } = {}) {
    this.muestras = 0;
    this.ventana = [];
    this.rapido = rapido;
  }

  procesar(gris) {
    const actual = suavizar(gris, this.actual);
    if (this.muestras === 0) {
      this.fondo.set(actual);
      if (this.rapido) this.muestras = Math.max(0, this.calentamiento - 5);
    }
    this.muestras += 1;
    if (this.muestras <= this.calentamiento) {
      for (let i = 0; i < PIXELES; i += 1) this.fondo[i] += 0.3 * (actual[i] - this.fondo[i]);
      return { movimiento: false, area: 0 };
    }
    // La diferencia de brillo promedio se descuenta: la cámara ajustando la exposición no es movimiento.
    let brillo = 0;
    for (let i = 0; i < PIXELES; i += 1) brillo += actual[i] - this.fondo[i];
    brillo /= PIXELES;
    let cambiados = 0;
    let crudos = 0;
    for (let i = 0; i < PIXELES; i += 1) {
      const d = actual[i] - this.fondo[i];
      if (Math.abs(d - brillo) > this.nivel.umbral) cambiados += 1;
      if (Math.abs(d) > this.nivel.umbral) crudos += 1;
    }
    const area = cambiados / PIXELES;
    // Luz que se prende, paso a infrarrojo: cambia casi todo de golpe. Se aprende el fondo nuevo.
    if (area > 0.6 || crudos / PIXELES > 0.7 || Math.abs(brillo) > 35) {
      this.fondo.set(actual);
      this.ventana = [];
      this.muestras = Math.max(1, this.calentamiento - 4);
      return { movimiento: false, area, cambioTotal: true };
    }
    for (let i = 0; i < PIXELES; i += 1) this.fondo[i] += 0.05 * (actual[i] - this.fondo[i]);
    this.ventana.push(area >= this.nivel.area);
    if (this.ventana.length > 4) this.ventana.shift();
    return { movimiento: this.ventana.filter(Boolean).length >= 3, area };
  }
}

const ARGUMENTOS = [
  '-hide_banner', '-loglevel', 'error',
  '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-flags', 'low_delay', '-threads', '1',
  '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', 'pipe:0',
  '-vf', `scale=${ANCHO}:${ALTO},format=gray`,
  '-f', 'rawvideo', 'pipe:1',
];

// Un ffmpeg por cámara vigilada: entran JPEG, salen cuadros grises chiquitos.
export class Decodificador {
  constructor(alGris) {
    this.alGris = alGris;
    this.proceso = null;
    this.cerrado = false;
    this.esperaHasta = 0;
    this.cola = [];
  }

  iniciar() {
    const p = lanzarFfmpeg(ARGUMENTOS, { stdio: ['pipe', 'pipe', 'ignore'] });
    this.proceso = p;
    this.cola = [];
    let resto = Buffer.alloc(0);
    p.stdin.on('error', () => {});
    p.stdout.on('data', (d) => {
      resto = Buffer.concat([resto, d]);
      while (resto.length >= PIXELES) {
        const gris = resto.subarray(0, PIXELES);
        resto = resto.subarray(PIXELES);
        this.alGris(gris, this.cola.shift());
      }
    });
    const caido = () => {
      if (this.proceso !== p) return;
      this.proceso = null;
      this.esperaHasta = Date.now() + 2000;
    };
    p.on('close', caido);
    p.on('error', caido);
  }

  escribir(jpeg) {
    if (this.cerrado) return;
    if (!this.proceso) {
      if (Date.now() < this.esperaHasta) return;
      this.iniciar();
    }
    const entrada = this.proceso.stdin;
    // Si ffmpeg va atrasado el cuadro se descarta: la memoria no crece.
    if (entrada.writableLength > 0 || entrada.writableNeedDrain) return;
    // Si dejó de devolver cuadros se lo reinicia.
    if (this.cola.length > 40) {
      this.proceso.kill('SIGKILL');
      this.proceso = null;
      return;
    }
    this.cola.push(jpeg);
    entrada.write(jpeg);
  }

  cerrar() {
    this.cerrado = true;
    this.proceso?.kill('SIGKILL');
    this.proceso = null;
  }
}

// Sigue una cámara: decide cuándo empieza y termina un evento y qué foto guardar.
class Vigilante {
  constructor(id, sensibilidad, detector) {
    this.id = id;
    this.detector = detector;
    this.sensibilidad = sensibilidad;
    this.analizador = new Analizador(sensibilidad);
    this.decodificador = detector.crearDecodificador((gris, jpeg) => this.muestra(gris, jpeg));
    this.ultimaMuestra = 0;
    this.pausadoHasta = 0;
    this.evento = null;
    this.activo = false;
  }

  // Interfaz de visor del hub.
  cuadro(_id, jpeg) {
    const ahora = this.detector.ahora();
    if (ahora - this.ultimaMuestra < this.detector.cada) return;
    this.ultimaMuestra = ahora;
    if (ahora < this.pausadoHasta) return;
    this.decodificador.escribir(jpeg);
  }

  estado(_id, estado) {
    if (estado !== 'en_vivo') {
      this.analizador.reiniciar();
      this.terminar();
    }
  }

  pausar(ms) {
    this.pausadoHasta = this.detector.ahora() + ms;
    this.analizador.reiniciar();
    this.terminar();
  }

  // La cámara está ajustando la luz. Si ya hay un movimiento en curso, se sigue mirando.
  pausarLuz(ms) {
    if (this.evento) return;
    this.pausadoHasta = Math.max(this.pausadoHasta, this.detector.ahora() + ms);
    this.analizador.reiniciar({ rapido: true });
  }

  muestra(gris, jpeg) {
    const ahora = this.detector.ahora();
    if (ahora < this.pausadoHasta || !jpeg) return;
    const { movimiento, area } = this.analizador.procesar(gris);
    const e = this.evento;
    if (e) {
      if (movimiento) e.ultimo = ahora;
      if (!e.entregado && ahora - e.inicio <= this.detector.ventanaFoto && area > e.area) {
        e.area = area;
        e.jpeg = jpeg;
      }
      if (ahora - e.ultimo >= this.detector.fin) this.terminar();
    } else if (movimiento) {
      const nuevo = { inicio: ahora, ultimo: ahora, area, jpeg, entregado: false };
      this.evento = nuevo;
      this.marcar(true);
      // La foto se manda a los 2 s, sin esperar a que termine el movimiento.
      nuevo.reloj = setTimeout(() => this.entregar(nuevo), this.detector.ventanaFoto);
    }
  }

  entregar(e) {
    if (e.entregado) return;
    e.entregado = true;
    clearTimeout(e.reloj);
    this.detector.alEvento({ camId: this.id, fecha: e.inicio, jpeg: e.jpeg });
  }

  terminar() {
    const e = this.evento;
    if (!e) return;
    this.evento = null;
    this.entregar(e);
    this.marcar(false);
  }

  marcar(activo) {
    this.activo = activo;
    this.detector.alCambiar(this.id, activo);
  }

  // Si la cámara deja de mandar cuadros, el evento igual tiene que terminar.
  revisar() {
    if (this.evento && this.detector.ahora() - this.evento.ultimo >= this.detector.fin) this.terminar();
  }

  cerrar() {
    this.terminar();
    this.decodificador.cerrar();
  }
}

export class Detector {
  constructor({ hub, camaras, alEvento, alCambiar = () => {}, crearDecodificador, ahora = Date.now, cada = 230, fin = 10_000, ventanaFoto = 2000, pausaMotor = 5000 }) {
    Object.assign(this, { hub, camaras, alEvento, alCambiar, ahora, cada, fin, ventanaFoto, pausaMotor });
    this.crearDecodificador = crearDecodificador ?? ((alGris) => new Decodificador(alGris));
    this.disponible = Boolean(crearDecodificador) || Boolean(buscarFfmpeg());
    this.vigilantes = new Map();
    this.reloj = setInterval(() => this.vigilantes.forEach((v) => v.revisar()), 500);
  }

  // Deja un vigilante por cada cámara que tiene el aviso prendido.
  sincronizar() {
    const quiero = new Map(this.disponible ? this.camaras.filter((c) => c.avisar).map((c) => [c.id, c.sensibilidad]) : []);
    for (const [id, v] of this.vigilantes) {
      if (quiero.get(id) !== v.sensibilidad) this.quitar(id);
    }
    for (const [id, sensibilidad] of quiero) {
      if (this.vigilantes.has(id)) continue;
      const v = new Vigilante(id, sensibilidad, this);
      this.vigilantes.set(id, v);
      // Cuenta como un espectador más: la cámara queda conectada.
      this.hub.suscribir(id, v);
    }
  }

  quitar(id) {
    const v = this.vigilantes.get(id);
    if (!v) return;
    this.vigilantes.delete(id);
    this.hub.desuscribir(id, v);
    v.cerrar();
  }

  pausarPorLuz(id) {
    this.vigilantes.get(id)?.pausarLuz(2000);
  }

  pausarPorMotor(id) {
    this.vigilantes.get(id)?.pausar(this.pausaMotor);
  }

  activas() {
    return [...this.vigilantes.values()].filter((v) => v.activo).map((v) => v.id);
  }

  cerrar() {
    clearInterval(this.reloj);
    for (const id of [...this.vigilantes.keys()]) this.quitar(id);
  }
}
