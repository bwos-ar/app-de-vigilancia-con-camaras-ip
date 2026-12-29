// Agregar, editar y listar cámaras; conectar otros equipos.
import { $, $$, el, api, abrir, confirmar, avisar, guardado } from './util.js';
import { icono } from './iconos.js';
import { soporteLuz } from './luz.js';
import { idEquipo, nombreEquipo, esCelular, abrirCamara, idPorNombre, listarCamaras, leerEleccion, explicarCamara } from './publicar.js';

const PUERTOS_APP = { ipwebcam: 8080, droidcam: 4747 };
const TIPOS = { equipo: 'Cámara de un equipo', celular: 'Celular con app de cámara', seguridad: 'Cámara de seguridad', direccion: 'Dirección completa' };

export class Formulario {
  constructor({ publicador, camaras, alGuardar }) {
    Object.assign(this, { publicador, camaras, alGuardar });
    this.d = $('#dlg-camara');
    this.f = $('#form-camara');
    this.vista = $('#previa-video');
    this.previa = null;
    this.previaAjena = false;
    this.pausada = null;
    this.editando = null;
    this.deteccion = null;
    this.f.addEventListener('submit', (e) => {
      e.preventDefault();
      this.guardar();
    });
    for (const r of $$('input[name=tipo]', this.f)) r.addEventListener('change', () => this.mostrarTipo());
    this.f.elements.app.addEventListener('change', () => { this.f.elements.puertoApp.value = PUERTOS_APP[this.f.elements.app.value]; });
    this.f.elements.videoInput.addEventListener('change', () => this.verPrevia(this.f.elements.videoInput.value));
    for (const n of ['host', 'usuario', 'clave', 'onvifPuerto']) this.f.elements[n].addEventListener('input', () => this.olvidarDeteccion());
    this.f.elements.marca.addEventListener('change', () => this.olvidarDeteccion());
    $('#probar').addEventListener('click', () => this.probar());
    $('#detectar').addEventListener('click', () => this.detectar());
    $('#buscar-red').addEventListener('click', () => this.buscarRed());
    this.d.addEventListener('close', () => {
      this.cerrarPrevia();
      // Se cerró sin guardar después de probar otra cámara: vuelve la de antes.
      const id = this.pausada;
      this.pausada = null;
      if (id) this.publicador.iniciar(id).catch((e) => avisar(explicarCamara(e), true));
    });
  }

  get tipo() {
    return $('input[name=tipo]:checked', this.f)?.value ?? '';
  }

  get propia() {
    return this.editando?.tipo === 'equipo' && this.editando.deviceId === idEquipo();
  }

  abrirPara(cam = null, tipo = 'celular') {
    this.f.reset();
    this.editando = cam;
    this.deteccion = null;
    for (const id of ['#resultado', '#encontradas', '#previa-imagen']) $(id).replaceChildren();
    $('#form-error').textContent = '';
    $('#titulo-camara').textContent = cam ? `Editar «${cam.nombre}»` : 'Agregar cámara';
    $('#tipos').hidden = Boolean(cam);
    const elegido = cam?.tipo ?? tipo;
    $(`input[name=tipo][value=${elegido}]`, this.f).checked = true;
    const e = this.f.elements;
    e.puertoApp.value = 8080;
    e.puertoRtsp.value = 554;
    e.clave.placeholder = '';
    if (cam) {
      e.nombre.value = cam.nombre;
      if (cam.tipo === 'celular') {
        e.app.value = cam.app;
        e.host.value = cam.host;
        e.puertoApp.value = cam.puerto ?? 80;
      } else if (cam.tipo === 'seguridad') {
        e.host.value = cam.host;
        e.marca.value = cam.marca;
        e.puertoRtsp.value = cam.puerto ?? 554;
        e.onvifPuerto.value = cam.onvifPuerto ?? '';
        e.calidad.value = cam.calidad;
      } else if (cam.tipo === 'direccion') {
        e.url.value = cam.url;
      }
      e.usuario.value = cam.usuario ?? '';
      if (cam.tieneClave) e.clave.placeholder = 'Guardada';
    }
    abrir(this.d);
    this.mostrarTipo();
    (cam ? e.nombre : $('input[name=tipo]:checked', this.f)).focus();
  }

  mostrarTipo() {
    const tipo = this.tipo;
    for (const n of $$('[data-para]', this.f)) {
      const visible = n.dataset.para.split(' ').includes(tipo);
      n.hidden = !visible;
    }
    $('#ayuda-clave').hidden = !(this.editando?.tieneClave && tipo !== 'equipo');
    // La cámara de otro equipo solo se puede elegir desde ese equipo.
    const elegible = tipo === 'equipo' && (!this.editando || this.propia);
    $('#campos-equipo').hidden = !elegible;
    $('#nota-equipo').hidden = !(tipo === 'equipo' && this.editando && !this.propia);
    this.f.elements.videoInput.replaceChildren();
    if (elegible) {
      if (!this.f.elements.nombre.value) this.f.elements.nombre.value = nombreEquipo();
      this.verPrevia();
    } else {
      this.cerrarPrevia();
    }
  }

  async verPrevia(valor) {
    const turno = (this.turno = (this.turno ?? 0) + 1);
    this.cerrarPrevia(false);
    const error = $('#form-error');
    error.textContent = '';
    const vigente = () => turno === this.turno && this.d.open && this.tipo === 'equipo';
    try {
      const camId = this.propia ? this.editando.id : null;
      const recordada = camId ? this.publicador.recordadas()[camId] : null;
      let inicial = valor || (esCelular() ? 'lado:environment' : '');
      let falta = false;
      if (!valor && recordada?.lado) inicial = `lado:${recordada.lado}`;
      else if (!valor && recordada?.videoId) {
        const lista = await listarCamaras();
        const id = lista.some((o) => o.valor === `id:${recordada.videoId}`) ? recordada.videoId : await idPorNombre(recordada.label);
        falta = !id;
        inicial = id ? `id:${id}` : '';
        if (!vigente()) return;
      }

      const enUso = camId ? this.publicador.video(camId)?.srcObject : null;
      const actualEnUso = enUso?.getVideoTracks()[0].getSettings().deviceId;
      let stream = enUso && (!valor || valor === `id:${actualEnUso}`) ? enUso : null;
      const ajena = Boolean(stream);
      if (!stream) {
        // Muchos celulares no dejan abrir dos cámaras a la vez: se corta la transmisión mientras se prueba.
        if (enUso) {
          this.pausada = camId;
          this.publicador.pausar(camId);
        }
        stream = await abrirCamara(leerEleccion(inicial));
      }
      if (!vigente()) {
        if (!ajena) stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.previa = stream;
      this.previaAjena = ajena;
      this.vista.srcObject = stream;
      this.vista.hidden = false;
      this.vista.play().catch(() => {});
      $('#nota-sin-luz').hidden = !this.propia || Boolean(soporteLuz(stream.getVideoTracks()[0].getCapabilities?.()));
      const opciones = await listarCamaras();
      if (!vigente()) return;
      const select = this.f.elements.videoInput;
      const actual = `id:${stream.getVideoTracks()[0].getSettings().deviceId}`;
      select.replaceChildren(...opciones.map((o) => el('option', { value: o.valor, texto: o.nombre })));
      select.value = opciones.some((o) => o.valor === inicial) ? inicial : actual;
      if (falta) error.textContent = 'La cámara que usabas ya no está. Elegí otra y tocá «Guardar cámara».';
    } catch (e) {
      if (vigente()) error.textContent = explicarCamara(e);
    }
  }

  cerrarPrevia(cancelar = true) {
    if (cancelar) this.turno = (this.turno ?? 0) + 1;
    // El video que está transmitiendo no es nuestro: no se corta.
    if (!this.previaAjena) this.previa?.getTracks().forEach((t) => t.stop());
    this.previa = null;
    this.previaAjena = false;
    this.vista.srcObject = null;
    this.vista.hidden = true;
    $('#nota-sin-luz').hidden = true;
  }

  olvidarDeteccion() {
    if (!this.deteccion) return;
    this.deteccion = null;
    $('#resultado').replaceChildren();
  }

  datos() {
    const e = this.f.elements;
    const tipo = this.tipo;
    const d = { id: this.editando?.id, tipo, nombre: e.nombre.value.trim() };
    if (tipo === 'equipo') return this.editando && !this.propia ? d : { ...d, deviceId: idEquipo(), equipo: d.nombre };
    d.usuario = e.usuario.value.trim();
    d.clave = e.clave.value;
    if (tipo === 'celular') Object.assign(d, { app: e.app.value, host: e.host.value, puerto: e.puertoApp.value });
    if (tipo === 'direccion') d.url = e.url.value;
    if (tipo === 'seguridad') {
      Object.assign(d, { host: e.host.value, marca: e.marca.value, puerto: e.puertoRtsp.value, calidad: e.calidad.value });
      if (this.deteccion) d.onvif = this.deteccion;
    }
    return d;
  }

  async conEspera(boton, texto, tarea) {
    const antes = boton.textContent;
    boton.disabled = true;
    boton.textContent = texto;
    $('#form-error').textContent = '';
    try {
      await tarea();
    } catch (e) {
      $('#form-error').textContent = e.message;
      $('#form-error').scrollIntoView({ block: 'nearest' });
    } finally {
      boton.disabled = false;
      boton.textContent = antes;
    }
  }

  probar() {
    return this.conEspera($('#probar'), 'Probando…', async () => {
      const zona = $('#previa-imagen');
      zona.replaceChildren();
      const d = this.datos();
      const r = await api('/api/probar', { metodo: 'POST', datos: d });
      zona.replaceChildren(el('img', { src: r.imagen, alt: 'Imagen de prueba de la cámara' }), el('p', { texto: 'La cámara responde. Ya la podés guardar.' }));
      zona.scrollIntoView({ block: 'nearest' });
    });
  }

  detectar() {
    return this.conEspera($('#detectar'), 'Detectando…', async () => {
      const e = this.f.elements;
      const r = await api('/api/onvif/detectar', {
        metodo: 'POST',
        datos: { id: this.editando?.id, host: e.host.value, usuario: e.usuario.value, clave: e.clave.value, onvifPuerto: e.onvifPuerto.value },
      });
      this.deteccion = r;
      e.marca.value = 'onvif';
      e.onvifPuerto.value = r.puerto;
      const res = (p) => (p.ancho ? `${p.ancho}×${p.alto}` : 'sin dato de tamaño');
      $('#resultado').replaceChildren(el('p', { texto: `Cámara detectada. Fluida: ${res(r.fluida)}. Alta: ${res(r.alta)}. ${r.ptz ? 'Tiene motor.' : 'No informa motor.'}` }));
    });
  }

  buscarRed() {
    return this.conEspera($('#buscar-red'), 'Buscando…', async () => {
      const zona = $('#encontradas');
      zona.replaceChildren();
      const { camaras } = await api('/api/onvif/buscar', { metodo: 'POST' });
      if (!camaras.length) {
        zona.replaceChildren(el('p', { texto: 'No apareció ninguna. Buscá la IP en el router o en la app de la cámara y escribila abajo.' }));
        return;
      }
      zona.replaceChildren(...camaras.map((c) => el('button', {
        type: 'button',
        clase: 'boton secundario',
        texto: c.nombre ? `${c.ip} (${c.nombre})` : c.ip,
        onclick: () => {
          this.olvidarDeteccion();
          this.f.elements.host.value = c.ip;
          this.f.elements.onvifPuerto.value = c.puerto;
          if (!this.f.elements.nombre.value) this.f.elements.nombre.value = c.nombre || 'Cámara';
          this.f.elements.usuario.focus();
        },
      })));
    });
  }

  guardar() {
    return this.conEspera($('#guardar-camara'), 'Guardando…', async () => {
      const d = this.datos();
      if (!d.nombre) throw new Error('Ponele un nombre a la cámara.');
      const eleccion = leerEleccion(this.f.elements.videoInput.value);
      const nuevoEquipo = d.tipo === 'equipo' && !this.editando;
      if (nuevoEquipo && !this.previa) throw new Error('Primero permití el acceso a la cámara.');
      const { camara } = await api(this.editando ? `/api/camaras/${this.editando.id}` : '/api/camaras', { metodo: this.editando ? 'PUT' : 'POST', datos: d });
      // Sin imagen de prueba no se cambia de cámara: solo se guarda el nombre.
      const transmitir = (nuevoEquipo || this.propia) && this.previa && this.f.elements.videoInput.value;
      if (nuevoEquipo) guardado.poner('deviceLabel', d.nombre);
      if (transmitir) {
        this.pausada = null;
        this.cerrarPrevia();
      }
      this.d.close();
      await this.alGuardar(camara);
      if (transmitir) await this.publicador.iniciar(camara.id, eleccion).catch((e) => avisar(explicarCamara(e), true));
    });
  }
}

export async function eliminarCamara(cam, publicador, despues) {
  const si = await confirmar({
    titulo: 'Eliminar cámara',
    detalle: 'Se borran sus datos de Garita. Las fotos de movimientos anteriores quedan.',
    boton: `Eliminar «${cam.nombre}»`,
  });
  if (!si) return;
  try {
    publicador.soltar(cam.id);
    await api(`/api/camaras/${cam.id}`, { metodo: 'DELETE' });
    await despues();
  } catch (e) {
    avisar(e.message, true);
  }
}

export function listarEnDialogo(camaras, { publicador, formulario, recargar }) {
  const lista = $('#lista-camaras');
  if (!camaras.length) {
    lista.replaceChildren(el('li', { clase: 'vacio', texto: 'Todavía no hay cámaras.' }));
    return;
  }
  lista.replaceChildren(...camaras.map((c) => {
    const detalle = c.tipo === 'equipo' ? `${TIPOS.equipo}: ${c.equipo}` : `${TIPOS[c.tipo]}, ${c.host}`;
    const mia = c.tipo === 'equipo' && c.deviceId === idEquipo();
    const boton = (nombre, rotulo, onclick) => el('button', { type: 'button', clase: 'boton-icono', title: rotulo, 'aria-label': rotulo, onclick }, icono(nombre));
    return el('li', {},
      el('div', { clase: 'dato' }, el('strong', { texto: c.nombre }), el('span', { texto: detalle })),
      mia && publicador.video(c.id) ? el('button', {
        type: 'button', clase: 'boton secundario', texto: 'Apagar',
        onclick: () => {
          publicador.detener(c.id);
          listarEnDialogo(camaras, { publicador, formulario, recargar });
        },
      }) : null,
      boton('editar', `Editar ${c.nombre}`, () => {
        $('#dlg-camaras').close();
        formulario.abrirPara(c);
      }),
      boton('borrar', `Eliminar ${c.nombre}`, () => eliminarCamara(c, publicador, async () => {
        await recargar();
        listarEnDialogo(camaras.filter((x) => x.id !== c.id), { publicador, formulario, recargar });
      })),
    );
  }));
}

const svgComoImagen = (svg, alt) => el('img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt });

export async function mostrarConectar() {
  const d = $('#dlg-conectar');
  const zona = $('#qr');
  zona.replaceChildren(el('p', { texto: 'Buscando la dirección de la PC…' }));
  abrir(d);
  let direcciones;
  try {
    ({ direcciones } = await api('/api/conectar'));
  } catch (e) {
    zona.replaceChildren(el('p', { clase: 'error', texto: e.message }));
    return;
  }
  const pintar = () => {
    const emisor = $('input[name=destino]:checked', d).value === 'camara';
    if (!direcciones.length) {
      zona.replaceChildren(el('p', { texto: 'La PC no está conectada a ninguna red. Conectala al wifi o al router y reiniciá Garita.' }));
      return;
    }
    const [primera, ...otras] = direcciones;
    const url = emisor ? primera.emisor : primera.url;
    zona.replaceChildren(
      svgComoImagen(emisor ? primera.qrEmisor : primera.qr, `Código QR para abrir ${url}`),
      el('p', { clase: 'url', texto: url }),
      ...(otras.length ? [el('p', { texto: `Si no carga, probá con: ${otras.map((o) => (emisor ? o.emisor : o.url)).join(' o ')}` })] : []),
    );
  };
  for (const r of $$('input[name=destino]', d)) r.onchange = pintar;
  pintar();
}
