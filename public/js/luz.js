// Exposición «según lo que miro»: mide la zona elegida y ajusta la cámara. Sin DOM, para poder probarlo.

const entre = (v, min, max) => Math.min(max, Math.max(min, v));
// Ya estable, un desvío tiene que durar esto para que se toque la cámara: alguien que pasa no la mueve.
const PACIENCIA = 3000;
const LENTO = 667; // 1/15 s en unidades de 100 µs: más largo que eso arruina la fluidez.

export function soporteLuz(c = {}) {
  if (!c.exposureMode?.includes('manual')) return null;
  const rango = (k) => (c[k] && c[k].max > c[k].min ? c[k] : null);
  const s = {
    tiempo: rango('exposureTime'),
    compensacion: rango('exposureCompensation'),
    brillo: rango('brightness'),
    continuo: c.exposureMode.includes('continuous'),
  };
  return s.tiempo || s.compensacion || s.brillo ? s : null;
}

// Brillo medio (0 a 1) y parte de la zona que está quemada, a partir de píxeles RGBA.
export function medir(datos) {
  let suma = 0;
  let quemados = 0;
  const n = datos.length / 4;
  for (let i = 0; i < datos.length; i += 4) {
    const y = 0.2126 * datos[i] + 0.7152 * datos[i + 1] + 0.0722 * datos[i + 2];
    suma += y;
    if (y >= 250) quemados += 1;
  }
  return { media: suma / n / 255, quemado: quemados / n };
}

export const objetivo = (ajuste) => entre(0.45 + 0.13 * ajuste, 0.18, 0.72);

export class ControlLuz {
  constructor(soporte, actuales = {}, ajuste = 0) {
    this.s = soporte;
    this.ajuste = ajuste;
    const t = soporte.tiempo;
    if (t) this.tiempo = entre(actuales.exposureTime || Math.sqrt(Math.max(1, t.min) * t.max), t.min, Math.min(t.max, LENTO));
    this.base = { compensacion: actuales.exposureCompensation, brillo: actuales.brightness };
    this.valor = {};
    for (const k of ['compensacion', 'brillo']) {
      if (!soporte[k]) continue;
      this.base[k] ??= (soporte[k].min + soporte[k].max) / 2;
      this.valor[k] = this.base[k];
    }
    this.iniciado = false;
    this.listo = 0;
    this.reiniciar(ajuste);
  }

  // Cambió la zona o la preferencia: lo aprendido sobre la escena ya no vale.
  reiniciar(ajuste = this.ajuste) {
    this.ajuste = ajuste;
    this.techo = null;
    this.sonda = null;
    this.desvio = null;
    this.quieto = false;
    // Recién cambiado se apunta con más precisión; ya estable, con más tolerancia para no «respirar».
    this.tolerancia = 0.15;
  }

  // Cuánto habría que corregir, en pasos de luz (cada paso duplica o divide por dos).
  correccion({ media, quemado }) {
    const limite = 0.03 + 0.06 * Math.max(0, this.ajuste);
    const error = entre(1.54 * Math.log2(objetivo(this.ajuste) / Math.max(media, 0.01)), -1.5, 1.5);
    if (quemado > limite) {
      // Con la imagen quemada el promedio engaña: se baja fuerte.
      let d = -0.5;
      if (quemado > 0.25) d = -1;
      if (quemado > 0.6) d = -1.5;
      return Math.min(d, error);
    }
    if (error < -this.tolerancia) return error;
    if (error > this.tolerancia && quemado < limite / 2) return error;
    return 0;
  }

  // No hay nada que corregir (o no se puede): queda estable.
  asentar() {
    this.quieto = true;
    this.desvio = null;
    this.tolerancia = 0.4;
    return null;
  }

  // Devuelve null (nada que hacer), { cambio } para la cámara o { falla: true }.
  paso(medida, ahora) {
    if (ahora < this.listo) return null;
    if (!this.iniciado) {
      this.iniciado = true;
      return this.ordenar({}, ahora);
    }
    const { media, quemado } = medida;
    if (this.sonda && (Math.abs(media - this.sonda.media) > 0.02 || Math.abs(quemado - this.sonda.quemado) > 0.02)) this.sonda = null;
    if (this.techo) this.techo.referencia ??= media;

    let d = this.correccion(medida);
    if (!d) return this.asentar();
    if (this.quieto) {
      if (this.desvio?.signo !== Math.sign(d)) this.desvio = { signo: Math.sign(d), desde: ahora };
      if (ahora - this.desvio.desde < PACIENCIA) return null;
    }
    if (d > 0 && this.techo) {
      // No se vuelve a un nivel que ya se vio demasiado claro, salvo que haya oscurecido.
      if (media < this.techo.referencia * 0.72) this.techo = null;
      else {
        d = Math.min(d, Math.log2(this.techo.tiempo / 2 / this.tiempo));
        if (d < 0.15) return this.asentar();
      }
    }
    if (this.sonda?.signo !== Math.sign(d)) this.sonda = null;
    const sinRespuesta = () => this.sonda && !(media < 0.02 && d > 0);
    if (sinRespuesta() && this.sonda.total >= 6) return { falla: true };

    const antes = this.tiempo;
    const cambio = this.mover(d, media);
    if (!cambio) return sinRespuesta() && this.sonda.total >= 1.5 ? { falla: true } : this.asentar();
    if (d < 0 && this.s.tiempo && this.tiempo < antes) this.techo = { tiempo: antes, referencia: null };
    this.sonda ??= { media, quemado, total: 0, signo: Math.sign(d) };
    this.sonda.total += Math.abs(d);
    // Corrección en marcha: los pasos que sigan son inmediatos.
    this.quieto = false;
    this.desvio = null;
    return this.ordenar(cambio, ahora);
  }

  ordenar(cambio, ahora) {
    const t = this.s.tiempo;
    const orden = { exposureMode: 'manual', ...cambio };
    if (t) {
      orden.exposureTime = this.redondear(t, this.tiempo);
      // Si el redondeo deja el mismo valor, se avanza un escalón.
      if (cambio.sentido && orden.exposureTime === this.enviado) orden.exposureTime = entre(this.enviado + cambio.sentido * (t.step || 0), t.min, t.max);
      this.enviado = orden.exposureTime;
    }
    delete orden.sentido;
    this.listo = ahora + Math.max(600, (this.tiempo ?? 0) * 0.8);
    return { cambio: orden };
  }

  redondear({ min, max, step }, v) {
    return entre(step ? min + Math.round((v - min) / step) * step : v, min, max);
  }

  // Primero el tiempo de exposición; la compensación y el brillo solo cuando no alcanza.
  mover(d, media) {
    const t = this.s.tiempo;
    const signo = Math.sign(d);
    const extra = (haciaBase) => {
      for (const [k, nombre] of [['compensacion', 'exposureCompensation'], ['brillo', 'brightness']]) {
        const r = this.s[k];
        if (!r) continue;
        const actual = this.valor[k];
        if (haciaBase && (this.base[k] - actual) * signo <= 0) continue;
        const salto = Math.max((r.max - r.min) * Math.abs(d) / 8, r.step || 0) * signo;
        let nuevo = this.redondear(r, actual + salto);
        if (haciaBase) nuevo = signo > 0 ? Math.min(nuevo, this.base[k]) : Math.max(nuevo, this.base[k]);
        if (nuevo === actual) continue;
        this.valor[k] = nuevo;
        return { [nombre]: nuevo };
      }
      return null;
    };
    const exponer = (tope) => {
      if (!t) return null;
      const nuevo = signo > 0 ? Math.min(tope, this.tiempo * 2 ** d) : Math.max(t.min, this.tiempo * 2 ** d);
      if ((nuevo - this.tiempo) * signo <= 1e-9) return null;
      this.tiempo = nuevo;
      return { sentido: signo };
    };
    return extra(true)
      ?? exponer(Math.min(t?.max, LENTO))
      ?? extra(false)
      ?? (signo > 0 && media < 0.15 ? exponer(t?.max) : null);
  }
}
