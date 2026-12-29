// Página liviana para un celular o notebook vieja usados solo como cámara.
import { $, el, api, avisar, guardado } from './util.js';
import { asegurarSesion } from './acceso.js';
import { Conexion } from './conexion.js';
import { Publicador, idEquipo, nombreEquipo, esCelular, abrirCamara, listarCamaras, leerEleccion, explicarCamara } from './publicar.js';

await asegurarSesion();
$('#emisor').hidden = false;

const conexion = new Conexion();
const video = $('#previa');
const selector = $('#elegir');
const nombre = $('#nombre');
const boton = $('#transmitir');
const estado = $('#estado');
const error = $('#error');
let camara = null;
let previa = null;

const publicador = new Publicador(conexion, () => pintar());
const transmitiendo = () => Boolean(camara && publicador.video(camara.id));

function pintar() {
  const si = transmitiendo();
  boton.textContent = si ? 'Dejar de transmitir' : 'Empezar a transmitir';
  estado.textContent = si ? (conexion.abierta ? 'Transmitiendo' : 'Reconectando…') : 'Sin transmitir';
  estado.classList.toggle('vivo', si && conexion.abierta);
  video.srcObject = si ? publicador.video(camara.id).srcObject : previa;
  video.play().catch(() => {});
}

function cerrarPrevia() {
  previa?.getTracks().forEach((t) => t.stop());
  previa = null;
}

async function verPrevia(valor) {
  cerrarPrevia();
  error.textContent = '';
  try {
    previa = await abrirCamara(leerEleccion(valor));
    const opciones = await listarCamaras();
    selector.replaceChildren(...opciones.map((o) => el('option', { value: o.valor, texto: o.nombre })));
    const actual = `id:${previa.getVideoTracks()[0].getSettings().deviceId}`;
    selector.value = opciones.some((o) => o.valor === valor) ? valor : actual;
  } catch (e) {
    error.textContent = explicarCamara(e);
  }
  pintar();
}

async function buscarPropia() {
  const { camaras } = await api('/api/camaras');
  const mias = camaras.filter((c) => c.tipo === 'equipo' && c.deviceId === idEquipo());
  camara = mias.find((c) => c.id === camara?.id) ?? mias[0] ?? null;
  if (camara) nombre.value = camara.nombre;
}

async function empezar() {
  const titulo = nombre.value.trim() || nombreEquipo();
  const valor = selector.value;
  if (!camara) {
    ({ camara } = await api('/api/camaras', { metodo: 'POST', datos: { tipo: 'equipo', nombre: titulo, deviceId: idEquipo(), equipo: titulo } }));
  } else if (camara.nombre !== titulo) {
    ({ camara } = await api(`/api/camaras/${camara.id}`, { metodo: 'PUT', datos: { nombre: titulo, equipo: titulo } }));
  }
  guardado.poner('deviceLabel', titulo);
  cerrarPrevia();
  await publicador.iniciar(camara.id, leerEleccion(valor));
}

boton.addEventListener('click', async () => {
  boton.disabled = true;
  error.textContent = '';
  try {
    if (transmitiendo()) {
      publicador.detener(camara.id);
      await verPrevia(selector.value);
    } else {
      await empezar();
    }
  } catch (e) {
    error.textContent = e.estado ? e.message : explicarCamara(e);
  } finally {
    boton.disabled = false;
    pintar();
  }
});

selector.addEventListener('change', async () => {
  if (transmitiendo()) await publicador.iniciar(camara.id, leerEleccion(selector.value)).catch((e) => { error.textContent = explicarCamara(e); });
  else await verPrevia(selector.value);
  pintar();
});

conexion.addEventListener('abierta', () => {
  publicador.reanunciar();
  pintar();
});
conexion.addEventListener('cortada', pintar);
conexion.addEventListener('sinsesion', () => location.reload());
conexion.addEventListener('mensaje', ({ detail: m }) => {
  if (m.t === 'ptzOrden') publicador.mover(m.camId, m);
  else if (m.t === 'luzOrden') publicador.luz(m.camId, m);
  else if (m.t === 'luzError') avisar(m.mensaje, true);
  else if (m.t === 'camaras') {
    const antes = camara;
    buscarPropia().then(() => {
      // La borraron desde otro equipo: se deja de capturar.
      if (antes && camara?.id !== antes.id) publicador.soltar(antes.id);
      pintar();
    }).catch(() => {});
  } else if (m.t === 'reemplazado') {
    publicador.soltar(m.camId);
    avisar('Esta cámara ahora se transmite desde otra pestaña.');
    pintar();
  }
});

nombre.value = nombreEquipo();
conexion.conectar();
try {
  await buscarPropia();
  const eleccion = camara && publicador.recordadas()[camara.id];
  if (eleccion) {
    await publicador.iniciar(camara.id, eleccion);
    const usada = publicador.recordadas()[camara.id];
    const opciones = await listarCamaras();
    selector.replaceChildren(...opciones.map((o) => el('option', { value: o.valor, texto: o.nombre })));
    const valor = usada.lado ? `lado:${usada.lado}` : `id:${usada.videoId}`;
    if (opciones.some((o) => o.valor === valor)) selector.value = valor;
  } else {
    await verPrevia(esCelular() ? 'lado:environment' : '');
  }
} catch (e) {
  if (e.name === 'LenteAusente') {
    await verPrevia(esCelular() ? 'lado:environment' : '');
    error.textContent = 'La cámara que usabas ya no está. Elegí otra y tocá «Empezar a transmitir».';
  } else error.textContent = e.estado ? e.message : explicarCamara(e);
}
pintar();
