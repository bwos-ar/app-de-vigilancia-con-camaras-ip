// Avisos por correo y Telegram, con cola de reintentos para que nada frene el video.
import nodemailer from 'nodemailer';
import { ErrorUsuario, ocultarSecretos } from './errores.js';
import { texto, puertoValido } from './camaras.js';

const IMAGEN_PRUEBA = Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgQEBMQExYWFhYWFhoYGhsbGxoaGhobGxsdHR0iIiIdHR0bGx0dICAiIiUmJSMjIiMmJigoKDAwLi44ODpFRVP/xABNAAEBAAAAAAAAAAAAAAAAAAAABwEBAQEAAAAAAAAAAAAAAAAAAAMEEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAtAFAAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AmACzOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//9k=', 'base64');
const CORREO = /^[^\s@<>(),;:"\[\]\\]+@[^\s@<>(),;:"\[\]\\]+\.[^\s@<>(),;:"\[\]\\]+$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export const INTERVALOS = [1, 5, 15, 30];

const INICIAL = () => ({
  activo: true,
  horario: { activo: false, desde: '22:00', hasta: '07:00' },
  intervalo: 5,
  correo: { activo: false, preset: 'gmail', host: 'smtp.gmail.com', puerto: 465, usuario: '', clave: '', para: [] },
  telegram: { activo: false, token: '', chat: null },
});

// Vale también para franjas que cruzan la medianoche (22:00 a 07:00).
export function enHorario(horario, fecha) {
  if (!horario?.activo || horario.desde === horario.hasta) return true;
  const minutos = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  const t = fecha.getHours() * 60 + fecha.getMinutes();
  const desde = minutos(horario.desde);
  const hasta = minutos(horario.hasta);
  return desde < hasta ? t >= desde && t < hasta : t >= desde || t < hasta;
}

export function fechaLegible(ms) {
  const f = new Date(ms);
  const dos = (n) => String(n).padStart(2, '0');
  return `${dos(f.getDate())}/${dos(f.getMonth() + 1)}/${f.getFullYear()} a las ${dos(f.getHours())}:${dos(f.getMinutes())}:${dos(f.getSeconds())}`;
}

export function armarCorreo(cfg, { camara, fecha, jpeg, prueba }) {
  const nombre = texto(camara, 40);
  const asunto = prueba ? 'Prueba de avisos de Garita' : `Movimiento en ${nombre}`;
  const cuerpo = prueba
    ? 'Si te llegó este correo, los avisos de Garita funcionan.'
    : `Garita detectó movimiento en ${nombre} el ${fechaLegible(fecha)}.`;
  return {
    from: cfg.usuario,
    to: cfg.para.length ? cfg.para : [cfg.usuario],
    subject: asunto,
    text: cuerpo,
    attachments: [{ filename: 'foto.jpg', content: jpeg, contentType: 'image/jpeg' }],
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

export function explicarCorreo(e, cfg) {
  const detalle = `${e?.code ?? ''} ${e?.message ?? ''}`;
  if (/certificate|self.signed|CERT_|altnames|UNABLE_TO_VERIFY/i.test(detalle)) {
    return `El certificado de ${cfg.host} no es válido, así que no mandé la clave. Revisá el nombre del servidor de correo.`;
  }
  if (e?.code === 'EAUTH') {
    return cfg.preset === 'gmail'
      ? 'Gmail rechazó el usuario o la clave. Tiene que ser una contraseña de aplicación, no la clave de siempre.'
      : 'El servidor de correo rechazó el usuario o la clave.';
  }
  if (e?.code === 'ETLS' || /STARTTLS/i.test(detalle)) return `${cfg.host} no ofrece conexión cifrada en el puerto ${cfg.puerto}. Probá con 465 o 587.`;
  if (e?.code === 'EENVELOPE') return 'El servidor no aceptó alguna de las direcciones. Revisalas.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND'].includes(e?.code)) {
    return `No pude conectarme con ${cfg.host}:${cfg.puerto}. Revisá el servidor, el puerto e internet.`;
  }
  return 'El servidor de correo no aceptó el mensaje.';
}

export class Avisos {
  constructor({ almacen, eventos, ahora = Date.now, reintentos = [60_000, 300_000, 900_000], opcionesSmtp = {}, apiTelegram = process.env.GARITA_TELEGRAM_API || 'https://api.telegram.org' }) {
    Object.assign(this, { almacen, eventos, ahora, reintentos, opcionesSmtp, apiTelegram: apiTelegram.replace(/\/$/, '') });
    const guardado = almacen.leer('avisos.json', {});
    const base = INICIAL();
    this.cfg = { ...base, ...guardado, horario: { ...base.horario, ...guardado.horario }, correo: { ...base.correo, ...guardado.correo }, telegram: { ...base.telegram, ...guardado.telegram } };
    this.ultimoAviso = new Map();
    this.fallos = { correo: null, telegram: null };
    this.colas = { correo: [], telegram: [] };
    this.enviando = { correo: false, telegram: false };
    this.relojes = {};
    this.chatsVistos = new Map();
    this.cerrado = false;
  }

  publico() {
    const { clave, ...correo } = this.cfg.correo;
    const { token, ...telegram } = this.cfg.telegram;
    return {
      activo: this.cfg.activo,
      horario: this.cfg.horario,
      intervalo: this.cfg.intervalo,
      correo: { ...correo, tieneClave: Boolean(clave) },
      telegram: { ...telegram, tieneClave: Boolean(token) },
      fallos: this.fallos,
    };
  }

  // Cambia solo las secciones que vienen en el pedido.
  configurar(datos) {
    const cfg = structuredClone(this.cfg);
    if ('activo' in datos) cfg.activo = Boolean(datos.activo);
    if ('intervalo' in datos) {
      if (!INTERVALOS.includes(Number(datos.intervalo))) throw new ErrorUsuario('El intervalo puede ser de 1, 5, 15 o 30 minutos.');
      cfg.intervalo = Number(datos.intervalo);
    }
    if (datos.horario) {
      const { activo, desde, hasta } = datos.horario;
      if (!HORA.test(desde) || !HORA.test(hasta)) throw new ErrorUsuario('Escribí las horas como 22:00.');
      cfg.horario = { activo: Boolean(activo), desde, hasta };
    }
    if (datos.correo) cfg.correo = this.correoNuevo(datos.correo);
    if (datos.telegram) cfg.telegram = this.telegramNuevo(datos.telegram);
    this.cfg = cfg;
    this.guardar();
    return this.publico();
  }

  correoNuevo(d) {
    const antes = this.cfg.correo;
    const preset = d.preset === 'otro' ? 'otro' : 'gmail';
    const host = preset === 'gmail' ? 'smtp.gmail.com' : texto(d.host, 253);
    const puerto = preset === 'gmail' ? 465 : puertoValido(d.puerto, 465);
    const usuario = texto(d.usuario, 200);
    const para = [d.para ?? []].flat().join(',').split(/[,;\s]+/).filter(Boolean);
    const activo = Boolean(d.activo);
    if (para.length > 5) throw new ErrorUsuario('Podés poner hasta 5 destinatarios.');
    if (!para.every((p) => CORREO.test(p))) throw new ErrorUsuario('Alguna dirección de destino no es válida. Ejemplo: nombre@example.com');
    if (usuario && !CORREO.test(usuario)) throw new ErrorUsuario('El correo de la cuenta no es válido. Ejemplo: nombre@example.com');
    if (host && !/^[a-z0-9.-]+$|^[0-9a-f:]+$/i.test(host)) throw new ErrorUsuario('El nombre del servidor de correo no es válido.');
    let clave = typeof d.clave === 'string' ? d.clave.slice(0, 200) : '';
    // La contraseña de aplicación de Google se copia con espacios.
    if (preset === 'gmail') clave = clave.replace(/\s+/g, '');
    if (!clave && antes.clave) {
      if (antes.host !== host || antes.puerto !== puerto || antes.usuario !== usuario) {
        if (activo) throw new ErrorUsuario('Cambiaste la cuenta o el servidor: volvé a escribir la contraseña.');
      } else {
        clave = antes.clave;
      }
    }
    if (activo && (!host || !usuario || !clave)) throw new ErrorUsuario('Para activar el correo completá el servidor, la cuenta y la contraseña.');
    return { activo, preset, host, puerto, usuario, clave, para };
  }

  telegramNuevo(d) {
    const antes = this.cfg.telegram;
    let { token, chat } = antes;
    const nuevo = texto(d.token, 120);
    if (nuevo && nuevo !== token) {
      if (!/^\d+:[\w-]+$/.test(nuevo)) throw new ErrorUsuario('Ese token no tiene la forma que entrega @BotFather (números, dos puntos y letras).');
      token = nuevo;
      chat = null;
    }
    const activo = Boolean(d.activo);
    if (activo && (!token || !chat)) throw new ErrorUsuario('Para activar Telegram, primero vinculá el chat.');
    return { activo, token, chat };
  }

  guardar() {
    this.almacen.escribir('avisos.json', this.cfg);
  }

  async telegram(metodo, token, cuerpo) {
    let res;
    try {
      res = await fetch(`${this.apiTelegram}/bot${token}/${metodo}`, { method: cuerpo ? 'POST' : 'GET', body: cuerpo, signal: AbortSignal.timeout(20_000), redirect: 'error' });
    } catch (e) {
      // El error original puede traer la dirección con el token: no se propaga.
      const cert = /certificate|CERT_/i.test(`${e?.cause?.code} ${e?.cause?.message}`);
      throw new ErrorUsuario(cert ? 'El certificado de Telegram no es válido. Revisá la fecha de la PC o el antivirus.' : 'No pude conectarme con Telegram. Revisá que la PC tenga internet.', 502);
    }
    const datos = await res.json().catch(() => null);
    if (res.ok && datos?.ok) return datos.result;
    if (res.status === 401 || res.status === 404) throw new ErrorUsuario('El token del bot no es correcto. Copialo de nuevo desde @BotFather.', 422);
    if (res.status === 403 || /chat not found/i.test(datos?.description ?? '')) throw new ErrorUsuario('El bot no puede escribirle a ese chat. Mandale un mensaje al bot y vinculalo de nuevo.', 422);
    if (res.status === 409) throw new ErrorUsuario('Ese bot está conectado a otro programa (tiene un webhook). Creá un bot nuevo para Garita.', 422);
    throw new ErrorUsuario(`Telegram contestó con un error (${res.status}).`, 502);
  }

  async buscarChats(tokenNuevo) {
    const nuevo = texto(tokenNuevo, 120);
    if (nuevo && !/^\d+:[\w-]+$/.test(nuevo)) throw new ErrorUsuario('Ese token no tiene la forma que entrega @BotFather.');
    const token = nuevo || this.cfg.telegram.token;
    if (!token) throw new ErrorUsuario('Pegá el token que te dio @BotFather.');
    const novedades = await this.telegram('getUpdates', token);
    const chats = new Map();
    for (const n of novedades ?? []) {
      const c = (n.message ?? n.channel_post ?? n.my_chat_member)?.chat;
      if (c?.id !== undefined) {
        chats.set(String(c.id), { id: String(c.id), nombre: texto(c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id), 60) });
      }
    }
    if (nuevo && nuevo !== this.cfg.telegram.token) {
      this.cfg.telegram = { activo: false, token: nuevo, chat: null };
      this.guardar();
    }
    this.chatsVistos = chats;
    return [...chats.values()];
  }

  vincular(chatId) {
    const chat = this.chatsVistos.get(String(chatId));
    if (!chat) throw new ErrorUsuario('Ese chat ya no está en la lista. Buscalo de nuevo.');
    this.cfg.telegram = { ...this.cfg.telegram, chat, activo: true };
    this.guardar();
    return this.publico();
  }

  async enviar(canal, mensaje) {
    if (canal === 'telegram') {
      const { token, chat } = this.cfg.telegram;
      if (!token || !chat) throw new ErrorUsuario('Falta vincular el chat de Telegram.');
      const form = new FormData();
      form.set('chat_id', chat.id);
      form.set('caption', mensaje.prueba ? 'Prueba de avisos de Garita' : `Movimiento en ${texto(mensaje.camara, 40)}\n${fechaLegible(mensaje.fecha)}`);
      form.set('photo', new Blob([mensaje.jpeg], { type: 'image/jpeg' }), 'foto.jpg');
      await this.telegram('sendPhoto', token, form);
      return;
    }
    const cfg = this.cfg.correo;
    if (!cfg.host || !cfg.usuario || !cfg.clave) throw new ErrorUsuario('Falta completar los datos del correo.');
    const transporte = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.puerto,
      secure: cfg.puerto === 465,
      requireTLS: cfg.puerto !== 465,
      auth: { user: cfg.usuario, pass: cfg.clave },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      ...this.opcionesSmtp,
      tls: { minVersion: 'TLSv1.2', ...this.opcionesSmtp.tls, rejectUnauthorized: true },
    });
    try {
      await transporte.sendMail(armarCorreo(cfg, mensaje));
    } catch (e) {
      if (process.env.GARITA_DEBUG) console.error(ocultarSecretos(e.message));
      throw new ErrorUsuario(explicarCorreo(e, cfg), 422);
    } finally {
      transporte.close();
    }
  }

  async probar(canal) {
    if (canal !== 'correo' && canal !== 'telegram') throw new ErrorUsuario('Canal desconocido.');
    await this.enviar(canal, { prueba: true, camara: 'Prueba', fecha: this.ahora(), jpeg: IMAGEN_PRUEBA });
    this.fallos[canal] = null;
  }

  // Registra el movimiento y decide si corresponde avisar. No espera al envío.
  procesar({ camId, camara, fecha, jpeg }) {
    const e = this.eventos.agregar({ camId, camara, fecha, jpeg });
    const canales = ['correo', 'telegram'].filter((c) => this.cfg[c].activo);
    const anterior = this.ultimoAviso.get(camId) ?? -Infinity;
    if (!this.cfg.activo) e.motivo = 'pausa';
    else if (!enHorario(this.cfg.horario, new Date(fecha))) e.motivo = 'horario';
    else if (!canales.length) e.motivo = 'sin-canales';
    else if (fecha - anterior < this.cfg.intervalo * 60_000) e.motivo = 'intervalo';
    else {
      this.ultimoAviso.set(camId, fecha);
      for (const canal of canales) {
        e.avisos[canal] = 'pendiente';
        // Con internet caída la cola no crece sin fin.
        if (this.colas[canal].length >= 50) this.terminar(canal, this.colas[canal].shift(), 'fallo');
        this.colas[canal].push({ id: e.id, mensaje: { camara, fecha, jpeg }, intentos: 0 });
        this.despachar(canal);
      }
    }
    this.eventos.guardar();
    return e;
  }

  terminar(canal, item, resultado) {
    const e = this.eventos.buscar(item.id);
    if (!e) return;
    e.avisos[canal] = resultado;
    this.eventos.guardar();
  }

  async despachar(canal) {
    if (this.enviando[canal] || this.cerrado || this.relojes[canal]) return;
    this.enviando[canal] = true;
    while (this.colas[canal].length && !this.cerrado) {
      const item = this.colas[canal][0];
      if (!this.cfg[canal].activo || !this.cfg.activo) {
        this.colas[canal].shift();
        this.terminar(canal, item, 'cancelado');
        continue;
      }
      try {
        await this.enviar(canal, item.mensaje);
        this.colas[canal].shift();
        this.fallos[canal] = null;
        this.terminar(canal, item, 'enviado');
      } catch (error) {
        this.fallos[canal] = { mensaje: error instanceof ErrorUsuario ? error.message : 'No se pudo enviar el aviso.', fecha: this.ahora() };
        const espera = this.reintentos[item.intentos];
        item.intentos += 1;
        if (espera === undefined) {
          this.colas[canal].shift();
          this.terminar(canal, item, 'fallo');
          continue;
        }
        this.relojes[canal] = setTimeout(() => {
          this.relojes[canal] = null;
          this.despachar(canal);
        }, espera);
        break;
      }
    }
    this.enviando[canal] = false;
  }

  cerrar() {
    this.cerrado = true;
    for (const r of Object.values(this.relojes)) clearTimeout(r);
  }
}
