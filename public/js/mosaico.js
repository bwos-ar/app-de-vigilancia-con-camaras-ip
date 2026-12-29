// La pared de monitores: casilleros, dibujo y gestos.
import { $, el, guardado } from './util.js';
import { icono } from './iconos.js';
import * as V from './vista.js';
import { idEquipo } from './publicar.js';

const ESTADOS = { en_vivo: 'En vivo', conectando: 'Conectando', sin_senal: 'Sin señal' };

export class Mosaico {
  constructor({ raiz, publicador, alCambiar, alActivar, alAgregar }) {
    Object.assign(this, { raiz, publicador, alCambiar, alActivar, alAgregar });
    this.camaras = [];
    this.estados = new Map();
    this.imagenes = new Map();
    this.encuadres = new Map();
    this.enMovimiento = new Set();
    this.vistaElegida = guardado.leer('vista', null);
    // El encuadre se guarda con demora; si se cierra la página antes, se guarda ahí mismo.
    addEventListener('pagehide', () => this.encuadres.forEach((v, id) => guardado.poner(`encuadre.${id}`, v)));
    this.casilleros = guardado.leer('casilleros', [null, null, null, null]);
    this.conocidas = guardado.leer('conocidas', []);
    this.seleccion = 0;
    this.ampliado = null;
    this.visores = [];
    new ResizeObserver(() => this.forma()).observe(raiz);
    for (let i = 0; i < 4; i += 1) this.visores.push(this.crearCasillero(i));
    const dibujar = () => {
      for (const v of this.visores) if (!v.nodo.hidden) this.dibujar(v);
      this.alDibujar?.();
      requestAnimationFrame(dibujar);
    };
    requestAnimationFrame(dibujar);
  }

  get vista() {
    return this.vistaElegida ?? Math.min(Math.max(this.camaras.length, 1), 4);
  }

  camara(id) {
    return this.camaras.find((c) => c.id === id) ?? null;
  }

  get seleccionada() {
    return this.camara(this.casilleros[this.seleccion]);
  }

  visibles() {
    const indices = this.ampliado !== null ? [this.ampliado] : [...Array(this.vista).keys()];
    return indices.map((i) => this.casilleros[i]).filter(Boolean);
  }

  ponerCamaras(lista) {
    this.camaras = lista;
    const existe = new Set(lista.map((c) => c.id));
    this.casilleros = this.casilleros.map((id) => (existe.has(id) ? id : null));
    // Las cámaras nuevas ocupan los casilleros libres; las que alguien sacó a propósito no vuelven solas.
    for (const c of lista) {
      if (this.conocidas.includes(c.id) || this.casilleros.includes(c.id)) continue;
      const libre = this.casilleros.indexOf(null);
      if (libre >= 0) this.casilleros[libre] = c.id;
    }
    if (lista.length && this.casilleros.every((id) => !id)) this.casilleros[0] = lista[0].id;
    this.conocidas = [...existe];
    for (const id of this.imagenes.keys()) if (!existe.has(id)) this.imagenes.delete(id);
    this.persistir();
    this.pintar();
  }

  persistir() {
    guardado.poner('casilleros', this.casilleros);
    guardado.poner('conocidas', this.conocidas);
  }

  elegirVista(n) {
    this.vistaElegida = n;
    this.ampliado = null;
    guardado.poner('vista', n);
    if (this.seleccion >= n) this.seleccion = 0;
    this.pintar();
  }

  ponerEnCasillero(i, id) {
    const otro = this.casilleros.indexOf(id);
    if (id && otro >= 0 && otro !== i) this.casilleros[otro] = this.casilleros[i];
    this.casilleros[i] = id || null;
    this.seleccion = i;
    this.persistir();
    this.pintar();
  }

  seleccionar(i) {
    if (i < 0 || i >= this.vista) return;
    if (this.ampliado !== null) this.ampliado = i;
    this.seleccion = i;
    this.pintar();
  }

  ampliar(i) {
    this.ampliado = this.ampliado === null ? i : null;
    this.seleccion = i;
    this.pintar();
  }

  crearCasillero(i) {
    const selector = el('select', { clase: 'nombre', 'aria-label': `Cámara del casillero ${i + 1}` });
    const estado = el('span', { clase: 'estado' }, el('span', { clase: 'punto' }), el('span', { clase: 'rotulo' }));
    const boton = el('button', { type: 'button', clase: 'boton-icono' });
    const lienzo = el('canvas', { role: 'img' });
    const mensaje = el('div', { clase: 'mensaje' });
    const movimiento = el('span', { clase: 'movimiento', texto: 'Movimiento', hidden: true });
    const pantalla = el('div', { clase: 'pantalla' }, lienzo, mensaje, movimiento);
    const nodo = el('section', { clase: 'casillero', 'data-indice': i }, el('header', {}, selector, estado, boton), pantalla);
    this.raiz.append(nodo);
    const v = { i, nodo, selector, estado, boton, lienzo, mensaje, movimiento, pantalla, clave: '' };
    selector.addEventListener('change', () => this.ponerEnCasillero(i, selector.value));
    boton.addEventListener('click', (e) => {
      e.stopPropagation();
      this.ampliar(i);
    });
    nodo.addEventListener('pointerdown', () => {
      if (this.seleccion !== i) this.seleccionar(i);
    });
    nodo.addEventListener('focusin', () => {
      if (this.seleccion !== i) this.seleccionar(i);
    });
    new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      lienzo.width = Math.round(pantalla.clientWidth * dpr);
      lienzo.height = Math.round(pantalla.clientHeight * dpr);
      v.clave = '';
    }).observe(pantalla);
    this.gestos(v);
    return v;
  }

  forma() {
    const r = this.raiz.clientWidth / Math.max(1, this.raiz.clientHeight);
    this.raiz.dataset.forma = r < (this.vista === 2 ? 1.6 : 1.5) ? 'alta' : 'ancha';
  }

  pintar() {
    const n = this.vista;
    this.raiz.dataset.vista = this.ampliado !== null ? 1 : n;
    this.forma();
    for (const v of this.visores) {
      v.nodo.hidden = this.ampliado !== null ? v.i !== this.ampliado : v.i >= n;
      const id = this.casilleros[v.i];
      v.selector.replaceChildren(
        el('option', { value: '', texto: this.camaras.length ? 'Elegí una cámara' : 'Sin cámaras' }),
        ...this.camaras.map((c) => el('option', { value: c.id, texto: c.nombre })),
      );
      v.selector.value = id ?? '';
      const ampliado = this.ampliado === v.i;
      const rotulo = ampliado ? 'Volver a todas las cámaras' : 'Ver esta cámara sola';
      v.boton.replaceChildren(icono(ampliado ? 'volver' : 'ampliar'));
      v.boton.title = rotulo;
      v.boton.setAttribute('aria-label', rotulo);
      v.boton.hidden = !id || (n === 1 && !ampliado);
      v.nodo.classList.toggle('elegido', v.i === this.seleccion && n > 1 && this.ampliado === null);
      v.nodo.setAttribute('aria-label', `Casillero ${v.i + 1}${id ? `: ${this.camara(id)?.nombre}` : ', vacío'}`);
      this.pintarEstado(v);
    }
    this.alCambiar();
  }

  pintarEstado(v) {
    const id = this.casilleros[v.i];
    const cam = this.camara(id);
    const propio = cam && this.publicador.video(id);
    const { estado, mensaje } = propio ? { estado: 'en_vivo', mensaje: '' } : this.estados.get(id) ?? { estado: cam ? 'conectando' : '', mensaje: '' };
    v.nodo.dataset.estado = estado;
    $('.rotulo', v.estado).textContent = ESTADOS[estado] ?? '';
    v.estado.hidden = !cam;
    v.estado.title = ESTADOS[estado] ?? '';
    v.movimiento.hidden = !cam || !this.enMovimiento.has(id);
    v.lienzo.setAttribute('aria-label', cam ? `Imagen de ${cam.nombre}` : 'Casillero vacío');
    v.lienzo.hidden = !cam;

    let contenido = [];
    if (!cam) {
      contenido = [el('p', { texto: this.camaras.length ? 'Elegí una cámara' : 'Agregá una cámara' })];
      if (!this.camaras.length || this.camaras.every((c) => this.casilleros.includes(c.id))) {
        contenido.push(el('button', { type: 'button', clase: 'boton', texto: 'Agregar cámara', onclick: () => this.alAgregar() }));
      }
    } else if (cam.tipo === 'equipo' && cam.deviceId === idEquipo() && !propio && estado !== 'en_vivo') {
      contenido = [
        el('p', { texto: 'La cámara de este equipo está apagada.' }),
        el('button', { type: 'button', clase: 'boton', texto: 'Activar cámara', onclick: () => this.alActivar(cam.id) }),
      ];
    } else if (estado !== 'en_vivo') {
      contenido = [el('p', { texto: mensaje || (estado === 'conectando' ? 'Conectando…' : 'Sin señal') })];
    }
    v.mensaje.replaceChildren(...contenido);
    v.mensaje.hidden = !contenido.length;
    v.clave = '';
  }

  ponerEstado(camId, estado, mensaje) {
    this.estados.set(camId, { estado, mensaje });
    for (const v of this.visores) if (this.casilleros[v.i] === camId) this.pintarEstado(v);
  }

  ponerMovimiento(camId, activo) {
    if (activo) this.enMovimiento.add(camId);
    else this.enMovimiento.delete(camId);
    for (const v of this.visores) v.movimiento.hidden = !this.enMovimiento.has(this.casilleros[v.i]);
  }

  // Si la decodificación va atrasada se salta directo al cuadro más nuevo.
  async recibir(id, blob) {
    let m = this.imagenes.get(id);
    if (!m) this.imagenes.set(id, (m = { bitmap: null, serie: 0, ocupado: false, siguiente: null }));
    if (m.ocupado) {
      m.siguiente = blob;
      return;
    }
    m.ocupado = true;
    let actual = blob;
    while (actual) {
      try {
        const bitmap = await createImageBitmap(actual);
        m.bitmap?.close();
        m.bitmap = bitmap;
        m.serie += 1;
      } catch { /* cuadro roto: se ignora */ }
      actual = m.siguiente;
      m.siguiente = null;
    }
    m.ocupado = false;
  }

  // Imagen actual de una cámara: el video local o el último cuadro recibido.
  imagen(id) {
    const video = this.publicador.video(id);
    if (video) {
      return video.videoWidth ? { fuente: video, iw: video.videoWidth, ih: video.videoHeight, serie: video.currentTime } : null;
    }
    const m = this.imagenes.get(id);
    return m?.bitmap ? { fuente: m.bitmap, iw: m.bitmap.width, ih: m.bitmap.height, serie: m.serie } : null;
  }

  encuadre(id) {
    let v = this.encuadres.get(id);
    if (!v) this.encuadres.set(id, (v = { ...V.completa(), ...guardado.leer(`encuadre.${id}`, {}) }));
    return v;
  }

  ponerEncuadre(id, v) {
    this.encuadres.set(id, v);
    clearTimeout(this.guardando?.[id]);
    this.guardando ??= {};
    this.guardando[id] = setTimeout(() => guardado.poner(`encuadre.${id}`, this.encuadres.get(id)), 250);
    this.alEncuadrar?.(id);
  }

  // Datos para calcular el encuadre de una cámara sobre su casillero.
  medidas(id) {
    const v = this.visores.find((x) => !x.nodo.hidden && this.casilleros[x.i] === id);
    const img = this.imagen(id);
    if (!v || !img || !v.lienzo.width) return null;
    return { v, W: v.lienzo.width, H: v.lienzo.height, iw: img.iw, ih: img.ih };
  }

  dibujar(v) {
    const id = this.casilleros[v.i];
    const img = id && this.imagen(id);
    const vigente = this.publicador.video(id) || this.estados.get(id)?.estado === 'en_vivo';
    const { width: W, height: H } = v.lienzo;
    const enc = id ? this.encuadre(id) : null;
    v.pantalla.classList.toggle('acercado', Boolean(enc && enc.z > 1.001));
    const clave = img ? `${id}|${img.serie}|${enc.z}|${enc.cx}|${enc.cy}|${W}x${H}|${vigente}` : `vacio|${id}|${W}x${H}`;
    if (clave === v.clave || !W) return;
    v.clave = clave;
    const ctx = v.lienzo.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    if (!img) return;
    const e = V.limitar(enc, W, H, img.iw, img.ih);
    const g = V.geometria(e, W, H, img.iw, img.ih);
    const sx = Math.max(0, -g.x0) / g.s;
    const sy = Math.max(0, -g.y0) / g.s;
    const sw = Math.min(img.iw - sx, (Math.min(W, g.x0 + g.dw) - Math.max(0, g.x0)) / g.s);
    const sh = Math.min(img.ih - sy, (Math.min(H, g.y0 + g.dh) - Math.max(0, g.y0)) / g.s);
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = vigente ? 1 : 0.35;
    ctx.drawImage(img.fuente, sx, sy, sw, sh, Math.max(0, g.x0), Math.max(0, g.y0), sw * g.s, sh * g.s);
    ctx.globalAlpha = 1;
  }

  gestos(v) {
    const punteros = new Map();
    let inicio = null;
    let ultimoToque = { t: 0, x: 0, y: 0 };
    const punto = (e) => {
      const r = v.lienzo.getBoundingClientRect();
      const k = v.lienzo.width / Math.max(1, r.width);
      return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k, cx: e.clientX, cy: e.clientY };
    };
    const con = (fn) => {
      const id = this.casilleros[v.i];
      const m = id && this.medidas(id);
      if (!m) return;
      const actual = V.limitar(this.encuadre(id), m.W, m.H, m.iw, m.ih);
      this.ponerEncuadre(id, fn(actual, m));
    };

    v.pantalla.addEventListener('wheel', (e) => {
      if (!this.casilleros[v.i]) return;
      e.preventDefault();
      if (this.seleccion !== v.i) this.seleccionar(v.i);
      const p = punto(e);
      const paso = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
      con((a, m) => V.zoomEn(a, a.z * Math.exp(-paso * (e.ctrlKey ? 0.01 : 0.0018)), p.x, p.y, m.W, m.H, m.iw, m.ih));
    }, { passive: false });

    v.pantalla.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      try {
        v.pantalla.setPointerCapture(e.pointerId);
      } catch { /* el puntero ya no existe */ }
      punteros.set(e.pointerId, punto(e));
      inicio = punteros.size === 1 ? { ...punto(e), t: e.timeStamp } : null;
    });
    v.pantalla.addEventListener('pointermove', (e) => {
      if (!punteros.has(e.pointerId)) return;
      const antes = [...punteros.values()];
      const anterior = punteros.get(e.pointerId);
      const p = punto(e);
      punteros.set(e.pointerId, p);
      const ahora = [...punteros.values()];
      if (ahora.length === 1) {
        con((a, m) => V.arrastrar(a, p.x - anterior.x, p.y - anterior.y, m.W, m.H, m.iw, m.ih));
        return;
      }
      const centro = (l) => ({ x: (l[0].x + l[1].x) / 2, y: (l[0].y + l[1].y) / 2, d: Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y) });
      const c0 = centro(antes);
      const c1 = centro(ahora);
      con((a, m) => {
        const z = V.zoomEn(a, a.z * (c1.d / Math.max(1, c0.d)), c0.x, c0.y, m.W, m.H, m.iw, m.ih);
        return V.arrastrar(z, c1.x - c0.x, c1.y - c0.y, m.W, m.H, m.iw, m.ih);
      });
    });
    const soltar = (e) => {
      if (!punteros.delete(e.pointerId)) return;
      const tocado = e.type === 'pointerup' && inicio && e.timeStamp - inicio.t < 300 && Math.hypot(e.clientX - inicio.cx, e.clientY - inicio.cy) < 10;
      inicio = null;
      if (!tocado) return;
      const p = punto(e);
      if (e.timeStamp - ultimoToque.t < 350 && Math.hypot(e.clientX - ultimoToque.x, e.clientY - ultimoToque.y) < 40) {
        ultimoToque = { t: 0, x: 0, y: 0 };
        con((a, m) => (a.z > 1.01 ? V.completa() : V.zoomEn(a, 2.5, p.x, p.y, m.W, m.H, m.iw, m.ih)));
      } else {
        ultimoToque = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      }
    };
    v.pantalla.addEventListener('pointerup', soltar);
    v.pantalla.addEventListener('pointercancel', soltar);
  }
}
