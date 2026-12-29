import { $, $$, api, avisar, abrir } from './util.js';
import { ponerIconos } from './iconos.js';
import { asegurarSesion } from './acceso.js';
import { Conexion } from './conexion.js';
import { Publicador, idEquipo, explicarCamara } from './publicar.js';
import { Mosaico } from './mosaico.js';
import { Panel } from './panel.js';
import { Formulario, listarEnDialogo, mostrarConectar, eliminarCamara } from './dialogos.js';
import { Avisos } from './avisos.js';

ponerIconos();
await asegurarSesion();
$('#app').hidden = false;

const conexion = new Conexion();
let camaras = [];
let reanudado = false;
let panel = null;
let ultimaSuscripcion = '';

const publicador = new Publicador(conexion, () => mosaico.pintar());
const formulario = new Formulario({ publicador, camaras: () => camaras, alGuardar: async (cam) => {
  await recargar();
  const i = mosaico.casilleros.indexOf(cam.id);
  if (i >= 0 && i < mosaico.vista) mosaico.seleccionar(i);
  else mosaico.ponerEnCasillero(mosaico.seleccion, cam.id);
} });
const mosaico = new Mosaico({
  raiz: $('#mosaico'),
  publicador,
  alCambiar: () => {
    panel?.actualizar();
    suscribir();
    marcarVista();
  },
  alActivar: (id) => encender(camaras.find((c) => c.id === id)),
  alAgregar: () => formulario.abrirPara(null),
});
panel = new Panel({ mosaico, conexion });
mosaico.alEncuadrar = (id) => {
  panel.mostrarZoom();
  panel.seguirLuz(id);
};
const avisos = new Avisos({ camaras: () => camaras, recargar });

function encender(cam) {
  return publicador.iniciar(cam.id).catch((e) => {
    // La cámara recordada ya no está: que elija otra viendo la imagen.
    if (e.name === 'LenteAusente' && !$('dialog[open]')) formulario.abrirPara(cam);
    else avisar(`${cam.nombre}: ${explicarCamara(e)}`, true);
  });
}

function suscribir() {
  // Con la página oculta no se baja video; la cámara propia sigue transmitiendo.
  const ids = document.hidden ? [] : mosaico.visibles().filter((id) => !publicador.video(id));
  const firma = ids.join(',');
  if (firma === ultimaSuscripcion || !conexion.abierta) return;
  ultimaSuscripcion = firma;
  conexion.enviar({ t: 'ver', camaras: ids });
}

function marcarVista() {
  for (const b of $$('[data-vista-boton]')) b.setAttribute('aria-pressed', String(Number(b.dataset.vistaBoton) === mosaico.vista));
  $('#bienvenida').hidden = camaras.length > 0;
}

async function recargar() {
  ({ camaras } = await api('/api/camaras'));
  mosaico.ponerCamaras(camaras);
  avisos.pintarInterruptor();
  // Las cámaras de este equipo que estaban prendidas vuelven solas al abrir la página.
  if (reanudado) return;
  reanudado = true;
  const recordadas = publicador.recordadas();
  for (const c of camaras) {
    if (c.tipo === 'equipo' && c.deviceId === idEquipo() && recordadas[c.id]) {
      encender(c);
    }
  }
}

conexion.addEventListener('abierta', () => {
  $('#reconectando').hidden = true;
  ultimaSuscripcion = '';
  publicador.reanunciar();
  recargar().then(suscribir).catch((e) => avisar(e.message, true));
  avisos.cargar(false).catch(() => {});
});
conexion.addEventListener('cortada', () => {
  $('#reconectando').hidden = false;
  panel.soltarTodo();
  for (const c of camaras) mosaico.ponerEstado(c.id, 'conectando', 'Reconectando…');
  for (const id of [...mosaico.enMovimiento]) mosaico.ponerMovimiento(id, false);
});
conexion.addEventListener('sinsesion', () => location.reload());
conexion.addEventListener('cuadro', (e) => mosaico.recibir(e.detail.id, e.detail.blob));
conexion.addEventListener('mensaje', ({ detail: m }) => {
  if (m.t === 'estado') mosaico.ponerEstado(m.camId, m.estado, m.mensaje);
  else if (m.t === 'camaras') recargar().catch(() => {});
  else if (m.t === 'avisos') avisos.cargar(false).catch(() => {});
  else if (m.t === 'ptzOrden') publicador.mover(m.camId, m);
  else if (m.t === 'ptzError' || m.t === 'luzError') avisar(m.mensaje, true);
  else if (m.t === 'luzOrden') publicador.luz(m.camId, m);
  else if (m.t === 'movimiento') mosaico.ponerMovimiento(m.camId, m.activo);
  else if (m.t === 'evento' && $('#dlg-movimientos').open) avisos.listar();
  else if (m.t === 'reemplazado') {
    publicador.soltar(m.camId);
    mosaico.pintar();
    avisar('Esta cámara ahora se transmite desde otra pestaña.');
  }
});

document.addEventListener('visibilitychange', suscribir);

async function pantallaCompleta() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $('#mosaico').requestFullscreen();
  } catch {
    avisar('Este navegador no permite la pantalla completa. Agregá Garita a la pantalla de inicio para verla así.');
  }
}

const acciones = {
  agregar: () => formulario.abrirPara(null),
  camaras: () => {
    listarEnDialogo(camaras, { publicador, formulario, recargar });
    abrir($('#dlg-camaras'));
  },
  conectar: () => mostrarConectar(),
  movimientos: () => avisos.abrirMovimientos(),
  ajustes: () => avisos.abrir(),
  completa: pantallaCompleta,
  salir: async () => {
    await api('/api/salir', { metodo: 'POST' }).catch(() => {});
    location.reload();
  },
  menu: () => abrir($('#dlg-menu')),
  usarEquipo: () => formulario.abrirPara(null, 'equipo'),
  conectarIp: () => formulario.abrirPara(null, 'seguridad'),
  editarActual: () => mosaico.seleccionada && formulario.abrirPara(mosaico.seleccionada),
  controles: () => {
    const abiertos = document.body.classList.toggle('controles-abiertos');
    $('#abrir-controles').setAttribute('aria-expanded', String(abiertos));
  },
};

document.addEventListener('click', (e) => {
  const boton = e.target.closest('[data-accion]');
  if (boton) {
    const menu = boton.closest('#dlg-menu');
    if (menu) menu.close();
    acciones[boton.dataset.accion]?.();
  }
  const cerrar = e.target.closest('[data-cerrar]');
  if (cerrar) cerrar.closest('dialog').close();
});

for (const b of $$('[data-vista-boton]')) b.addEventListener('click', () => mosaico.elegirVista(Number(b.dataset.vistaBoton)));

const teclas = {
  ArrowUp: { y: 1 }, ArrowDown: { y: -1 }, ArrowLeft: { x: -1 }, ArrowRight: { x: 1 }, '+': { z: 1 }, '=': { z: 1 }, '-': { z: -1 },
};
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (e.target.matches('input, select, textarea')) return;
  if (teclas[e.key]) {
    e.preventDefault();
    if (!e.repeat) panel.sostener(e.code, teclas[e.key]);
  } else if (e.key === '0') panel.completa();
  else if (/^[1-4]$/.test(e.key)) mosaico.seleccionar(Number(e.key) - 1);
  else if (e.key.toLowerCase() === 'f') pantallaCompleta();
  else if (e.key === 'Escape' && mosaico.ampliado !== null) mosaico.ampliar(mosaico.ampliado);
});
document.addEventListener('keyup', (e) => panel.soltar(e.code));

recargar().catch((e) => avisar(e.message, true));
conexion.conectar();
