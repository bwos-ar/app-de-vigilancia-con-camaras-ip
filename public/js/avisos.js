// Ajustes de avisos y lista de movimientos.
import { $, $$, el, api, abrir, avisar, confirmar } from './util.js';
import { ponerIconos } from './iconos.js';
import { estadoCampana } from './estados.js';

const SENSIBILIDADES = [['baja', 'Baja'], ['media', 'Media'], ['alta', 'Alta']];

export class Avisos {
  constructor({ camaras, recargar }) {
    this.camaras = camaras;
    this.recargar = recargar;
    this.cfg = null;
    this.d = $('#dlg-avisos');
    this.general = $('#form-avisos');
    this.correo = $('#form-correo');
    this.telegram = $('#form-telegram');
    this.general.addEventListener('change', () => {
      this.pintarHorario();
      this.guardarGeneral();
    });
    this.general.addEventListener('submit', (e) => e.preventDefault());
    this.correo.addEventListener('change', () => this.mostrarPreset());
    this.correo.addEventListener('submit', (e) => {
      e.preventDefault();
      this.intentar(this.correo, async () => {
        await this.guardarCorreo();
        this.resultado(this.correo, 'Correo guardado.');
      });
    });
    $('#probar-correo').addEventListener('click', () => this.intentar(this.correo, async () => {
      await this.guardarCorreo();
      this.resultado(this.correo, 'Mandando la prueba…');
      await api('/api/avisos/probar', { metodo: 'POST', datos: { canal: 'correo' } });
      this.resultado(this.correo, 'Prueba enviada. Revisá la casilla (y el correo no deseado).');
      await this.cargar(false);
    }));
    this.telegram.addEventListener('submit', (e) => {
      e.preventDefault();
      this.intentar(this.telegram, () => this.buscarChat());
    });
    this.telegram.elements.activo.addEventListener('change', () => this.intentar(this.telegram, async () => {
      await this.poner({ telegram: { activo: this.telegram.elements.activo.checked } });
      this.resultado(this.telegram, this.cfg.telegram.activo ? 'Telegram activado.' : 'Telegram desactivado.');
    }));
    $('#probar-telegram').addEventListener('click', () => this.intentar(this.telegram, async () => {
      this.resultado(this.telegram, 'Mandando la prueba…');
      await api('/api/avisos/probar', { metodo: 'POST', datos: { canal: 'telegram' } });
      this.resultado(this.telegram, 'Prueba enviada. Fijate en Telegram.');
      await this.cargar(false);
    }));
    $('#borrar-eventos').addEventListener('click', () => this.borrarTodo());
    $('#interruptor').addEventListener('click', () => this.alternar());
  }

  resultado(form, texto, problema = false) {
    const n = $('.resultado', form);
    n.textContent = texto;
    n.classList.toggle('error', problema);
  }

  async intentar(form, tarea) {
    const botones = $$('button', form);
    botones.forEach((b) => { b.disabled = true; });
    try {
      await tarea();
    } catch (e) {
      this.resultado(form, e.message, true);
      await this.cargar(false).catch(() => {});
    } finally {
      botones.forEach((b) => { b.disabled = false; });
      this.pintarTelegram();
    }
  }

  async cargar(rellenar = true) {
    this.cfg = await api('/api/avisos');
    this.pintarInterruptor();
    if (rellenar) this.rellenar();
    this.pintarFallos();
    this.pintarTelegram();
  }

  async poner(datos) {
    this.cfg = await api('/api/avisos', { metodo: 'PUT', datos });
    this.pintarInterruptor();
  }

  pintarInterruptor() {
    if (!this.cfg) return;
    const { estado, sinCanal } = estadoCampana(this.cfg, this.camaras());
    const [texto, titulo, dibujo] = {
      activos: ['Avisos activados', 'Avisos activados. Tocá para pausarlos.', 'campana'],
      pausa: ['Avisos en pausa', 'Avisos en pausa. Tocá para activarlos.', 'campanaNo'],
      'sin-configurar': ['Avisos sin configurar', 'Avisos sin configurar. Tocá para configurarlos.', 'campanaFalta'],
    }[estado];
    const b = $('#interruptor');
    if (estado === 'sin-configurar') b.removeAttribute('aria-pressed');
    else b.setAttribute('aria-pressed', String(estado === 'activos'));
    b.dataset.estado = estado;
    b.title = titulo;
    b.setAttribute('aria-label', titulo);
    b.dataset.icono = dibujo;
    $('.texto', b).textContent = texto;
    ponerIconos(b.parentElement);
    $('#sin-canal').hidden = !sinCanal;
    this.general.elements.activo.checked = this.cfg.activo;
  }

  pintarHorario() {
    const g = this.general.elements;
    g.desde.disabled = !g.horario.checked;
    g.hasta.disabled = !g.horario.checked;
  }

  async alternar() {
    if (!this.cfg || estadoCampana(this.cfg, this.camaras()).estado === 'sin-configurar') {
      await this.abrir();
      return;
    }
    try {
      await this.poner({ activo: !this.cfg.activo });
      avisar(this.cfg.activo ? 'Avisos activados.' : 'Avisos en pausa. Los movimientos se siguen guardando.');
    } catch (e) {
      avisar(e.message, true);
    }
  }

  async abrir() {
    try {
      for (const f of [this.correo, this.telegram, this.general]) this.resultado(f, '');
      $('#chats').replaceChildren();
      await this.cargar();
      this.pintarCamaras();
      abrir(this.d);
    } catch (e) {
      avisar(e.message, true);
    }
  }

  rellenar() {
    const { cfg } = this;
    const g = this.general.elements;
    g.activo.checked = cfg.activo;
    g.horario.checked = cfg.horario.activo;
    g.desde.value = cfg.horario.desde;
    g.hasta.value = cfg.horario.hasta;
    g.intervalo.value = cfg.intervalo;
    this.pintarHorario();
    $('#falta-ffmpeg').hidden = cfg.disponible;
    const c = this.correo.elements;
    c.activo.checked = cfg.correo.activo;
    c.preset.value = cfg.correo.preset;
    c.host.value = cfg.correo.preset === 'otro' ? cfg.correo.host : '';
    c.puerto.value = cfg.correo.preset === 'otro' ? cfg.correo.puerto : 465;
    c.usuario.value = cfg.correo.usuario;
    c.clave.value = '';
    c.clave.placeholder = cfg.correo.tieneClave ? 'Guardada' : '';
    c.para.value = cfg.correo.para.join(', ');
    this.mostrarPreset();
    this.telegram.elements.token.value = '';
    this.telegram.elements.token.placeholder = cfg.telegram.tieneClave ? 'Guardado' : '';
  }

  mostrarPreset() {
    const gmail = this.correo.elements.preset.value === 'gmail';
    $('#smtp-propio').hidden = gmail;
    $('#ayuda-gmail').hidden = !gmail;
  }

  pintarFallos() {
    for (const canal of ['correo', 'telegram']) {
      const f = this.cfg.fallos[canal];
      $(`#fallo-${canal}`).textContent = f ? `Último aviso que falló (${new Date(f.fecha).toLocaleString('es-AR')}): ${f.mensaje}` : '';
    }
  }

  pintarTelegram() {
    if (!this.cfg) return;
    const t = this.cfg.telegram;
    $('#chat-vinculado').textContent = t.chat ? `Chat vinculado: ${t.chat.nombre}` : 'Todavía no hay un chat vinculado.';
    this.telegram.elements.activo.checked = t.activo;
    this.telegram.elements.activo.disabled = !t.chat;
    $('#probar-telegram').disabled = !t.chat;
  }

  pintarCamaras() {
    const zona = $('#vigiladas');
    const camaras = this.camaras();
    if (!camaras.length) {
      zona.replaceChildren(el('p', { texto: 'Primero agregá una cámara.' }));
      return;
    }
    zona.replaceChildren(...camaras.map((c) => {
      const casilla = el('input', { type: 'checkbox', disabled: !this.cfg.disponible });
      casilla.checked = c.avisar;
      const nivel = el('select', { 'aria-label': `Sensibilidad de ${c.nombre}`, disabled: !this.cfg.disponible },
        ...SENSIBILIDADES.map(([v, t]) => el('option', { value: v, texto: `Sensibilidad ${t.toLowerCase()}` })));
      nivel.value = c.sensibilidad;
      const cambiar = async () => {
        try {
          await api(`/api/camaras/${c.id}/avisos`, { metodo: 'PUT', datos: { avisar: casilla.checked, sensibilidad: nivel.value } });
          await this.recargar();
        } catch (e) {
          avisar(e.message, true);
          casilla.checked = c.avisar;
        }
      };
      casilla.addEventListener('change', cambiar);
      nivel.addEventListener('change', cambiar);
      return el('div', { clase: 'vigilada' }, el('label', { clase: 'casilla' }, casilla, el('span', { texto: `Avisarme si hay movimiento en ${c.nombre}` })), nivel);
    }));
  }

  async guardarGeneral() {
    const g = this.general.elements;
    try {
      await this.poner({
        activo: g.activo.checked,
        intervalo: Number(g.intervalo.value),
        horario: { activo: g.horario.checked, desde: g.desde.value || '22:00', hasta: g.hasta.value || '07:00' },
      });
      this.resultado(this.general, 'Guardado.');
    } catch (e) {
      this.resultado(this.general, e.message, true);
    }
  }

  async guardarCorreo() {
    const c = this.correo.elements;
    await this.poner({
      correo: { activo: c.activo.checked, preset: c.preset.value, host: c.host.value, puerto: c.puerto.value, usuario: c.usuario.value, clave: c.clave.value, para: c.para.value },
    });
    c.clave.value = '';
    c.clave.placeholder = this.cfg.correo.tieneClave ? 'Guardada' : '';
  }

  async buscarChat() {
    const token = this.telegram.elements.token.value.trim();
    this.resultado(this.telegram, 'Buscando…');
    const { chats } = await api('/api/avisos/telegram/chats', { metodo: 'POST', datos: { token } });
    this.telegram.elements.token.value = '';
    await this.cargar(false);
    this.telegram.elements.token.placeholder = 'Guardado';
    this.resultado(this.telegram, chats.length ? 'Elegí cuál es tu chat.' : 'El bot no recibió mensajes. Abrí Telegram, mandale «hola» a tu bot y tocá «Buscar chat» otra vez.');
    $('#chats').replaceChildren(...chats.map((chat) => el('button', {
      type: 'button',
      clase: 'boton secundario',
      texto: `Usar el chat de ${chat.nombre}`,
      onclick: () => this.intentar(this.telegram, async () => {
        this.cfg = await api('/api/avisos/telegram/vincular', { metodo: 'POST', datos: { chatId: chat.id } });
        this.pintarInterruptor();
        $('#chats').replaceChildren();
        this.resultado(this.telegram, 'Chat vinculado. Mandá una prueba.');
      }),
    })));
  }

  async abrirMovimientos() {
    abrir($('#dlg-movimientos'));
    await this.listar();
  }

  async listar() {
    const lista = $('#eventos');
    let eventos;
    try {
      ({ eventos } = await api('/api/eventos'));
    } catch (e) {
      lista.replaceChildren(el('li', { clase: 'vacio error', texto: e.message }));
      return;
    }
    $('#borrar-eventos').hidden = !eventos.length;
    if (!eventos.length) {
      lista.replaceChildren(el('li', { clase: 'vacio', texto: 'No hay movimientos guardados. Activá «Avisarme si hay movimiento» en los ajustes de avisos.' }));
      return;
    }
    lista.replaceChildren(...eventos.map((ev) => {
      const cuando = new Date(ev.fecha).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
      const foto = `/api/eventos/${ev.id}/foto`;
      return el('li', {}, el('button', {
        type: 'button',
        onclick: () => {
          $('#foto-titulo').textContent = `${ev.camara}, ${cuando}`;
          $('#foto').src = foto;
          $('#foto').alt = `Movimiento en ${ev.camara}`;
          abrir($('#dlg-foto'));
        },
      },
      el('img', { src: foto, alt: '', loading: 'lazy' }),
      el('strong', { texto: ev.camara }),
      el('span', { texto: cuando }),
      el('span', { clase: Object.values(ev.avisos).includes('fallo') ? 'error' : '', texto: estadoDelAviso(ev) })));
    }));
  }

  async borrarTodo() {
    const si = await confirmar({ titulo: 'Borrar movimientos', detalle: 'Se borran todas las fotos y el registro. No se puede deshacer.', boton: 'Borrar todos los movimientos' });
    if (!si) return;
    await api('/api/eventos', { metodo: 'DELETE' }).catch((e) => avisar(e.message, true));
    await this.listar();
  }
}

export function estadoDelAviso(ev) {
  const motivos = {
    intervalo: 'Sin aviso: ya te había avisado hace poco',
    pausa: 'Sin aviso: avisos en pausa',
    horario: 'Sin aviso: fuera de horario',
    'sin-canales': 'Sin aviso: no hay correo ni Telegram activados',
  };
  if (ev.motivo) return motivos[ev.motivo] ?? 'Sin aviso';
  const nombres = { correo: 'Correo', telegram: 'Telegram' };
  const estados = { enviado: 'enviado', pendiente: 'en cola', fallo: 'falló', cancelado: 'cancelado' };
  return Object.entries(ev.avisos).map(([c, e]) => `${nombres[c]} ${estados[e] ?? e}`).join('. ');
}
