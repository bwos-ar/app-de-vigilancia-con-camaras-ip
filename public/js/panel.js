// Controles de la cámara elegida: Encuadre, pad, zoom y motor.
import { $, $$, guardado, abrir } from './util.js';
import { idEquipo } from './publicar.js';
import * as V from './vista.js';

export class Panel {
  constructor({ mosaico, conexion }) {
    this.mosaico = mosaico;
    this.conexion = conexion;
    this.raiz = $('#panel');
    this.mini = $('#encuadre');
    this.zoom = $('#zoom');
    this.sosteniendo = new Map();
    this.motorActivo = null;
    this.claveMini = '';
    mosaico.alDibujar = () => this.dibujarMini();
    this.armarPad();
    this.armarMini();
    this.armarLuz();
    this.zoom.addEventListener('input', () => this.zoomear(V.ZOOM_MAX ** (this.zoom.value / 100)));
    $('#ver-completa').addEventListener('click', () => this.completa());
    for (const r of $$('input[name=modo]', this.raiz)) {
      r.addEventListener('change', () => {
        this.soltarTodo();
        const cam = this.mosaico.seleccionada;
        if (cam) guardado.poner(`modo.${cam.id}`, r.value);
        this.actualizar();
      });
    }
    window.addEventListener('blur', () => this.soltarTodo());
    document.addEventListener('visibilitychange', () => this.soltarTodo());
    // Los navegadores no siempre avisan el pointerup si aparece un menú del sistema.
    window.addEventListener('contextmenu', () => this.soltarTodo());
  }

  get modo() {
    const cam = this.mosaico.seleccionada;
    return cam?.ptz && guardado.leer(`modo.${cam.id}`, 'digital') === 'motor' ? 'motor' : 'digital';
  }

  actualizar() {
    const cam = this.mosaico.seleccionada;
    if (this.motorActivo && this.motorActivo.camId !== cam?.id) this.soltarTodo();
    $('#panel-nombre').textContent = cam?.nombre ?? 'Ninguna cámara';
    $('#modo').hidden = !cam?.ptz;
    const modo = this.modo;
    for (const r of $$('input[name=modo]', this.raiz)) r.checked = r.value === modo;
    this.raiz.dataset.modo = modo;
    this.raiz.classList.toggle('sin-camara', !cam);
    for (const b of $$('[data-dir], [data-z], #ver-completa', this.raiz)) b.disabled = !cam;
    if (cam && modo === 'motor') {
      const ejes = cam.ejes ?? {};
      for (const b of $$('[data-dir]', this.raiz)) {
        const [x, y] = b.dataset.dir.split(',').map(Number);
        b.disabled = (x && !ejes.pan) || (y && !ejes.tilt);
      }
      for (const b of $$('[data-z]', this.raiz)) b.disabled = !ejes.zoom;
    }
    this.zoom.disabled = !cam || modo === 'motor';
    $('.zoom', this.raiz).classList.toggle('motor', modo === 'motor');
    $('#editar-actual').disabled = !cam;
    this.claveMini = '';
    this.mostrarZoom();
    this.pintarLuz();
  }

  armarLuz() {
    const grupo = $('#luz');
    const hoja = $('#dlg-luz');
    this.luzEsperas = new Map();
    // En pantallas chicas los controles viven en una ventana; en grandes, en la columna.
    $('#abrir-luz').addEventListener('click', () => {
      $('#luz-hoja').append(grupo);
      abrir(hoja);
    });
    hoja.addEventListener('close', () => $('.panel-pie', this.raiz).before(grupo));
    for (const r of $$('input[name=luz]', grupo)) r.addEventListener('change', () => this.mandarLuz(this.mosaico.seleccionada, { modo: r.value }));
    $('#luz-ajuste').addEventListener('input', (e) => this.mandarLuz(this.mosaico.seleccionada, { ajuste: Number(e.target.value) }));
  }

  pintarLuz() {
    const l = this.mosaico.seleccionada?.luz;
    $('#luz').hidden = !l;
    $('#abrir-luz').hidden = !l;
    if (!l) {
      if ($('#dlg-luz').open) $('#dlg-luz').close();
      return;
    }
    for (const r of $$('input[name=luz]')) r.checked = r.value === l.modo;
    $('#luz-ajuste').value = l.ajuste;
    $('#luz-ajuste').disabled = l.modo !== 'mirada';
  }

  // La zona que se mide es la que este visor está viendo de esa cámara.
  mandarLuz(cam, cambios) {
    if (!cam?.luz) return;
    cam.luz = { ...cam.luz, ...cambios, de: idEquipo() };
    const m = this.mosaico.medidas(cam.id);
    const zona = m ? V.visible(V.limitar(this.mosaico.encuadre(cam.id), m.W, m.H, m.iw, m.ih), m.W, m.H, m.iw, m.ih) : { x: 0, y: 0, w: 1, h: 1 };
    this.conexion.enviar({ t: 'luz', camId: cam.id, modo: cam.luz.modo, ajuste: cam.luz.ajuste, de: cam.luz.de, zona });
    this.pintarLuz();
  }

  // Al moverse o acercarse, la luz sigue a quien la configuró.
  seguirLuz(camId) {
    clearTimeout(this.luzEsperas.get(camId));
    this.luzEsperas.set(camId, setTimeout(() => {
      const cam = this.mosaico.camaras.find((c) => c.id === camId);
      if (cam?.luz?.modo === 'mirada' && cam.luz.de === idEquipo()) this.mandarLuz(cam, {});
    }, 400));
  }

  mostrarZoom() {
    const cam = this.mosaico.seleccionada;
    const z = cam ? this.mosaico.encuadre(cam.id).z : 1;
    this.zoom.value = Math.round((Math.log(z) / Math.log(V.ZOOM_MAX)) * 100);
    const texto = `${z.toFixed(1).replace('.', ',')}×`;
    $('#zoom-valor').textContent = texto;
    this.zoom.setAttribute('aria-valuetext', texto);
  }

  aplicar(fn) {
    const cam = this.mosaico.seleccionada;
    const m = cam && this.mosaico.medidas(cam.id);
    if (!m) return;
    const actual = V.limitar(this.mosaico.encuadre(cam.id), m.W, m.H, m.iw, m.ih);
    this.mosaico.ponerEncuadre(cam.id, fn(actual, m));
  }

  zoomear(z) {
    this.aplicar((a, m) => V.zoomEn(a, z, m.W / 2, m.H / 2, m.W, m.H, m.iw, m.ih));
  }

  completa() {
    const cam = this.mosaico.seleccionada;
    if (cam) this.mosaico.ponerEncuadre(cam.id, V.completa());
  }

  // Un paso digital: dx, dy en fracciones de lo que se ve; dz en "duplicaciones" de zoom.
  paso(dx, dy, dz) {
    this.aplicar((a, m) => {
      let v = dz ? V.zoomEn(a, a.z * 2 ** dz, m.W / 2, m.H / 2, m.W, m.H, m.iw, m.ih) : a;
      if (dx || dy) v = V.arrastrar(v, -dx * m.W, -dy * m.H, m.W, m.H, m.iw, m.ih);
      return v;
    });
  }

  // fuente: tecla o botón apretado. y positivo es hacia arriba.
  sostener(fuente, orden) {
    if (this.sosteniendo.has(fuente) || !this.mosaico.seleccionada) return;
    const primera = !this.sosteniendo.size;
    this.sosteniendo.set(fuente, { x: 0, y: 0, z: 0, ...orden });
    if (this.modo === 'motor') {
      this.mandarMotor();
      if (primera) this.motorReloj = setInterval(() => this.mandarMotor(), 300);
      return;
    }
    const { x = 0, y = 0, z = 0 } = orden;
    this.paso(x * 0.08, -y * 0.08, z * 0.25);
    if (!primera) return;
    const desde = performance.now() + 220;
    let antes = desde;
    const cuadro = (ahora) => {
      if (!this.sosteniendo.size) return;
      if (ahora > desde) {
        const dt = Math.min(0.05, (ahora - antes) / 1000);
        antes = ahora;
        const s = this.suma();
        this.paso(s.x * 0.7 * dt, -s.y * 0.7 * dt, s.z * 1.5 * dt);
      }
      this.animacion = requestAnimationFrame(cuadro);
    };
    this.animacion = requestAnimationFrame(cuadro);
  }

  suma() {
    const s = { x: 0, y: 0, z: 0 };
    for (const o of this.sosteniendo.values()) {
      s.x += o.x;
      s.y += o.y;
      s.z += o.z;
    }
    for (const k of Object.keys(s)) s[k] = Math.max(-1, Math.min(1, s[k]));
    return s;
  }

  mandarMotor() {
    const cam = this.mosaico.seleccionada;
    if (!cam?.ptz) return;
    const s = this.suma();
    this.motorActivo = { camId: cam.id };
    this.conexion.enviar({ t: 'mover', camId: cam.id, pan: s.x * 0.6, tilt: s.y * 0.6, zoom: s.z * 0.6 });
  }

  soltar(fuente) {
    if (!this.sosteniendo.delete(fuente)) return;
    if (this.sosteniendo.size) {
      if (this.motorActivo) this.mandarMotor();
      return;
    }
    this.detener();
  }

  soltarTodo() {
    if (!this.sosteniendo.size) return;
    this.sosteniendo.clear();
    this.detener();
  }

  detener() {
    clearInterval(this.motorReloj);
    cancelAnimationFrame(this.animacion);
    if (this.motorActivo) this.conexion.enviar({ t: 'parar', camId: this.motorActivo.camId });
    this.motorActivo = null;
  }

  armarPad() {
    for (const b of $$('[data-dir], [data-z]', this.raiz)) {
      const [x, y] = (b.dataset.dir ?? '0,0').split(',').map(Number);
      const orden = { x, y, z: Number(b.dataset.z ?? 0) };
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        try {
          b.setPointerCapture(e.pointerId);
        } catch { /* el puntero ya no existe */ }
        this.sostener(b, orden);
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) b.addEventListener(t, () => this.soltar(b));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (!e.repeat) this.sostener(b, orden);
      });
      b.addEventListener('keyup', (e) => {
        if (e.key === 'Enter' || e.key === ' ') this.soltar(b);
      });
      // Lectores de pantalla: activan con "click" sin eventos de puntero ni teclas.
      b.addEventListener('click', (e) => {
        if (e.detail !== 0 || this.sosteniendo.has(b)) return;
        this.sostener(b, orden);
        setTimeout(() => this.soltar(b), 200);
      });
    }
  }

  // Encuadre: miniatura de la imagen entera con un rectángulo arrastrable.
  armarMini() {
    let agarre = null;
    const punto = (e) => {
      const r = this.mini.getBoundingClientRect();
      const i = this.areaMini;
      const k = this.mini.width / r.width;
      return i && { u: ((e.clientX - r.left) * k - i.x) / i.w, v: ((e.clientY - r.top) * k - i.y) / i.h };
    };
    const centrar = (u, v) => this.aplicar((a, m) => V.limitar({ z: a.z, cx: u, cy: v }, m.W, m.H, m.iw, m.ih));
    this.mini.addEventListener('pointerdown', (e) => {
      const cam = this.mosaico.seleccionada;
      const m = cam && this.mosaico.medidas(cam.id);
      const p = m && punto(e);
      if (!p) return;
      this.mini.setPointerCapture(e.pointerId);
      const enc = V.limitar(this.mosaico.encuadre(cam.id), m.W, m.H, m.iw, m.ih);
      const r = V.visible(enc, m.W, m.H, m.iw, m.ih);
      const dentro = p.u >= r.x && p.u <= r.x + r.w && p.v >= r.y && p.v <= r.y + r.h;
      // Dentro del rectángulo se arrastra desde donde se tomó; afuera, salta ahí.
      agarre = dentro ? { du: enc.cx - p.u, dv: enc.cy - p.v } : { du: 0, dv: 0 };
      centrar(p.u + agarre.du, p.v + agarre.dv);
    });
    this.mini.addEventListener('pointermove', (e) => {
      if (!agarre) return;
      const p = punto(e);
      if (p) centrar(p.u + agarre.du, p.v + agarre.dv);
    });
    for (const t of ['pointerup', 'pointercancel']) this.mini.addEventListener(t, () => { agarre = null; });
  }

  dibujarMini() {
    const cam = this.mosaico.seleccionada;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(this.mini.clientWidth * dpr);
    const H = Math.round(this.mini.clientHeight * dpr);
    const img = cam && this.mosaico.imagen(cam.id);
    const m = cam && this.mosaico.medidas(cam.id);
    const enc = cam && this.mosaico.encuadre(cam.id);
    const clave = `${cam?.id}|${img?.serie}|${enc?.z}|${enc?.cx}|${enc?.cy}|${W}x${H}|${m?.W}x${m?.H}`;
    if (clave === this.claveMini) return;
    this.claveMini = clave;
    this.mostrarZoom();
    this.mini.width = W;
    this.mini.height = H;
    const ctx = this.mini.getContext('2d');
    this.areaMini = null;
    if (!img || !W) return;
    const k = Math.min(W / img.iw, H / img.ih);
    const a = { w: img.iw * k, h: img.ih * k };
    a.x = (W - a.w) / 2;
    a.y = (H - a.h) / 2;
    this.areaMini = a;
    ctx.drawImage(img.fuente, a.x, a.y, a.w, a.h);
    if (!m) return;
    const r = V.visible(V.limitar(enc, m.W, m.H, m.iw, m.ih), m.W, m.H, m.iw, m.ih);
    const x = a.x + r.x * a.w;
    const y = a.y + r.y * a.h;
    const w = r.w * a.w;
    const h = r.h * a.h;
    ctx.fillStyle = 'rgba(28,39,45,0.62)';
    ctx.beginPath();
    ctx.rect(a.x, a.y, a.w, a.h);
    ctx.rect(x, y, w, h);
    ctx.fill('evenodd');
    ctx.strokeStyle = '#ffb347';
    ctx.lineWidth = 2 * dpr;
    ctx.strokeRect(x + dpr, y + dpr, w - 2 * dpr, h - 2 * dpr);
  }
}
