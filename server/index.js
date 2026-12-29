import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { Almacen } from './store.js';
import { Auth, leerToken } from './auth.js';
import { obtenerCertificado } from './cert.js';
import { Hub } from './hub.js';
import { Motor } from './ptz.js';
import { Detector } from './motion.js';
import { Eventos } from './events.js';
import { Avisos } from './notify.js';
import { Conexiones } from './ws.js';
import { crearManejador } from './app.js';
import { ipsLan, esLoopback, hostValido, origenValido } from './net.js';
import { buscarFfmpeg, matarHijos } from './ffmpeg.js';

function escuchar(servidor, puerto, variable) {
  return new Promise((resolve, reject) => {
    servidor.once('error', (e) => {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') return reject(e);
      reject(Object.assign(new Error(
        `No se puede usar el puerto ${puerto}: ya lo está usando otro programa (¿Garita ya está abierta?).\n`
        + `Cerralo, o elegí otro puerto con la variable ${variable}.\n`
        + `  Windows:    set ${variable}=9000 && npm start\n`
        + `  Mac/Linux:  ${variable}=9000 npm start`,
      ), { code: e.code }));
    });
    servidor.listen(puerto, '0.0.0.0', () => resolve(servidor.address().port));
  });
}

export async function iniciar({
  puerto = 8080,
  puertoHttps = 8443,
  datos = './datos',
  // Las opciones que siguen son para las pruebas. Por defecto decide la dirección real del socket.
  esLocal = (socket) => esLoopback(socket.remoteAddress),
  resolver,
  crearFuente,
  tiempos = {},
  deteccion = {},
  avisosOpciones = {},
  buscarEnRed,
} = {}) {
  const almacen = new Almacen(datos);
  const auth = new Auth(almacen);
  const camaras = almacen.leer('camaras.json', []);
  const buscar = (id) => camaras.find((c) => c.id === id);
  const guardar = () => almacen.escribir('camaras.json', camaras);
  const hub = new Hub({ buscar, resolver, ...(crearFuente && { crear: crearFuente }), ...tiempos });
  const eventos = new Eventos(almacen);
  const avisos = new Avisos({ almacen, eventos, ...avisosOpciones });
  let conexiones = null;
  const detector = new Detector({
    hub,
    camaras,
    alEvento: ({ camId, fecha, jpeg }) => {
      const cam = buscar(camId);
      if (!cam) return;
      try {
        avisos.procesar({ camId, camara: cam.nombre, fecha, jpeg });
        conexiones.difundir({ t: 'evento' });
      } catch (e) {
        console.error('No se pudo guardar el movimiento:', e.message);
      }
    },
    alCambiar: (camId, activo) => conexiones?.difundir({ t: 'movimiento', camId, activo }),
    ...deteccion,
  });
  const motor = new Motor({
    buscar,
    hub,
    resolver,
    avisar: (camId, mensaje) => conexiones.difundir({ t: 'ptzError', camId, mensaje }),
    alMover: (camId) => detector.pausarPorMotor(camId),
    ...(tiempos.sinSenalMotor && { sinSenal: tiempos.sinSenalMotor }),
  });
  conexiones = new Conexiones({
    hub,
    motor,
    buscar,
    movimientos: () => detector.activas(),
    cambioDeLuz: (camId) => detector.pausarPorLuz(camId),
    sigueValida: (h) => auth.sesiones[h] > Date.now(),
  });

  const puertos = { http: puerto, https: puertoHttps };
  const manejar = crearManejador({ auth, camaras, guardar, buscar, hub, motor, conexiones, detector, avisos, eventos, esLocal, puertos, resolver, buscarEnRed });
  const certificado = await obtenerCertificado(almacen, ipsLan());
  const servidorHttp = http.createServer(manejar);
  const servidorHttps = https.createServer(certificado, manejar);

  for (const servidor of [servidorHttp, servidorHttps]) {
    servidor.on('upgrade', (req, socket, head) => {
      const rechazar = (estado) => socket.end(`HTTP/1.1 ${estado}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.on('error', () => {});
      if (req.url !== '/ws' || !hostValido(req.headers.host)) return rechazar('404 Not Found');
      if (!socket.encrypted && !esLocal(socket)) return rechazar('403 Forbidden');
      if (!origenValido(req)) return rechazar('403 Forbidden');
      const sesion = auth.validar(leerToken(req));
      if (!sesion) return rechazar('401 Unauthorized');
      conexiones.aceptar(req, socket, head, sesion);
    });
  }

  async function cerrar() {
    detector.cerrar();
    avisos.cerrar();
    await Promise.race([motor.cerrar(), new Promise((r) => setTimeout(r, 1500).unref())]);
    hub.cerrar();
    matarHijos();
    conexiones.cerrar();
    for (const s of [servidorHttp, servidorHttps]) {
      s.close();
      s.closeAllConnections?.();
    }
  }

  try {
    puertos.http = await escuchar(servidorHttp, puerto, 'PUERTO');
    puertos.https = await escuchar(servidorHttps, puertoHttps, 'PUERTO_HTTPS');
  } catch (e) {
    await cerrar();
    throw e;
  }
  detector.sincronizar();
  return { puertos, cerrar, hub, motor, detector, avisos, eventos, auth, camaras, almacen };
}

function cartel({ puertos, auth, almacen }) {
  const ips = ipsLan();
  const lineas = [
    '',
    '  Garita está funcionando.',
    '',
    `  En esta PC:          http://localhost:${puertos.http}`,
    ...(ips.length
      ? ips.map((ip, i) => `  ${i ? '                 ' : 'En otros equipos:'}    https://${ip}:${puertos.https}`)
      : ['  En otros equipos:    no encontré ninguna red. Conectá la PC al wifi o al router y reiniciá.']),
    '',
    ...(auth.configurado ? [] : ['  Primer paso: abrí Garita en esta PC y creá tu clave.', '']),
    ...(buscarFfmpeg() ? [] : ['  Aviso: no encontré ffmpeg. No se van a ver las cámaras RTSP ni habrá avisos de movimiento.', '']),
    `  Datos guardados en:  ${almacen.carpeta}`,
    '  Para cerrar Garita: Ctrl + C o cerrá esta ventana.',
    '',
  ];
  console.log(lineas.join('\n'));
}

// Solo abre el navegador; si no se puede, la dirección igual queda en la consola.
function abrirNavegador(url) {
  const [programa, args] = { win32: ['cmd', ['/c', 'start', '""', url]], darwin: ['open', [url]] }[process.platform] ?? ['xdg-open', [url]];
  const hijo = spawn(programa, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: true });
  hijo.on('error', () => {});
  hijo.unref();
}

async function principal() {
  const garita = await iniciar({
    puerto: Number(process.env.PUERTO) || 8080,
    puertoHttps: Number(process.env.PUERTO_HTTPS) || 8443,
    datos: process.env.GARITA_DATOS || './datos',
  });
  cartel(garita);
  if (process.argv.includes('--abrir')) abrirNavegador(`http://localhost:${garita.puertos.http}`);
  let saliendo = false;
  const salir = async () => {
    if (saliendo) return;
    saliendo = true;
    await garita.cerrar();
    process.exit(0);
  };
  // SIGHUP es lo que llega en Windows al cerrar la ventana.
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, salir);
  process.on('exit', matarHijos);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  principal().catch((e) => {
    console.error(`\n${e.message}\n`);
    process.exit(1);
  });
}
