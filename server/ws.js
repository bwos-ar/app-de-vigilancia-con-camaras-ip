import { WebSocketServer } from 'ws';
import { MAX_CUADRO } from './sources/device.js';
import { vistaPublica } from './camaras.js';

// Cabecera binaria: [1][largo del id][id][JPEG]
export function empaquetar(id, jpeg) {
  const nombre = Buffer.from(id, 'ascii');
  return Buffer.concat([Buffer.from([1, nombre.length]), nombre, jpeg]);
}

export function desempaquetar(datos) {
  if (datos.length < 3 || datos[0] !== 1 || datos.length < 2 + datos[1]) return null;
  return { id: datos.toString('ascii', 2, 2 + datos[1]), jpeg: datos.subarray(2 + datos[1]) };
}

export class Conexiones {
  constructor({ hub, motor, buscar, sigueValida, movimientos = () => [] }) {
    Object.assign(this, { hub, motor, buscar, movimientos });
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CUADRO + 64, perMessageDeflate: false });
    this.clientes = new Set();
    this.capsEquipos = new Map();
    this.paquetes = new WeakMap();
    this.latido = setInterval(() => {
      for (const c of this.clientes) {
        if (!c.vivo) c.ws.terminate();
        else if (sigueValida && !sigueValida(c.sesion)) c.ws.close(4401, 'sesión vencida');
        else {
          c.vivo = false;
          c.ws.ping();
        }
      }
    }, 15_000);
  }

  aceptar(req, socket, head, sesion) {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.conectar(ws, sesion));
  }

  conectar(ws, sesion) {
    const enVuelo = new Set();
    const pendientes = new Map();
    const cliente = {
      ws,
      sesion,
      vivo: true,
      viendo: new Set(),
      publicando: new Set(),
      enviar: (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg)),
      estado: (camId, estado, mensaje) => cliente.enviar({ t: 'estado', camId, estado, mensaje }),
      // Si el visor va atrasado se descartan cuadros y sale siempre el último.
      cuadro: (id, jpeg) => {
        if (ws.readyState !== ws.OPEN) return;
        if (enVuelo.has(id) || ws.bufferedAmount > 4 * 1024 * 1024) {
          pendientes.set(id, jpeg);
          return;
        }
        let paquete = this.paquetes.get(jpeg);
        if (!paquete) this.paquetes.set(jpeg, (paquete = empaquetar(id, jpeg)));
        enVuelo.add(id);
        ws.send(paquete, (error) => {
          enVuelo.delete(id);
          const siguiente = pendientes.get(id);
          pendientes.delete(id);
          if (!error && siguiente && cliente.viendo.has(id)) cliente.cuadro(id, siguiente);
        });
      },
    };
    this.clientes.add(cliente);
    for (const camId of this.movimientos()) cliente.enviar({ t: 'movimiento', camId, activo: true });
    ws.on('pong', () => { cliente.vivo = true; });
    ws.on('error', () => {});
    ws.on('message', (datos, binario) => {
      try {
        if (binario) {
          const p = desempaquetar(datos);
          if (p && cliente.publicando.has(p.id)) this.hub.cuadroDeEquipo(p.id, cliente, Buffer.from(p.jpeg));
        } else {
          this.mensaje(cliente, JSON.parse(datos.toString()));
        }
      } catch {
        ws.close(1003, 'mensaje no válido');
      }
    });
    ws.on('close', () => {
      this.clientes.delete(cliente);
      for (const id of cliente.viendo) this.hub.desuscribir(id, cliente);
      for (const id of cliente.publicando) this.dejar(cliente, id);
      this.motor.soltar(cliente);
    });
  }

  mensaje(cliente, m) {
    if (m.t === 'ver' && Array.isArray(m.camaras)) {
      const nuevas = new Set(m.camaras.slice(0, 16).filter((id) => typeof id === 'string' && this.buscar(id)));
      for (const id of cliente.viendo) if (!nuevas.has(id)) this.hub.desuscribir(id, cliente);
      const antes = cliente.viendo;
      cliente.viendo = nuevas;
      for (const id of nuevas) if (!antes.has(id)) this.hub.suscribir(id, cliente);
      return;
    }
    const cam = typeof m.camId === 'string' ? this.buscar(m.camId) : null;
    if (!cam) return;
    if (m.t === 'publicar') {
      if (cam.tipo !== 'equipo' || m.deviceId !== cam.deviceId) return;
      const anterior = this.hub.publicar(cam.id, cliente);
      if (anterior) {
        anterior.publicando.delete(cam.id);
        anterior.enviar({ t: 'reemplazado', camId: cam.id });
      }
      cliente.publicando.add(cam.id);
      this.capsEquipos.set(cam.id, { pan: Boolean(m.ejes?.pan), tilt: Boolean(m.ejes?.tilt), zoom: Boolean(m.ejes?.zoom) });
      this.avisarCamaras();
    } else if (m.t === 'dejar') {
      this.dejar(cliente, cam.id);
    } else if (m.t === 'mover') {
      this.motor.mover(cam.id, m, cliente);
    } else if (m.t === 'parar') {
      this.motor.parar(cam.id);
    }
  }

  dejar(cliente, id) {
    cliente.publicando.delete(id);
    if (this.hub.despublicar(id, cliente)) {
      this.capsEquipos.delete(id);
      this.avisarCamaras();
    }
  }

  vista(cam) {
    return vistaPublica(cam, this.capsEquipos.get(cam.id));
  }

  difundir(msg) {
    for (const c of this.clientes) c.enviar(msg);
  }

  avisarCamaras() {
    this.difundir({ t: 'camaras' });
  }

  olvidarCamara(id) {
    this.capsEquipos.delete(id);
    for (const c of this.clientes) {
      c.viendo.delete(id);
      c.publicando.delete(id);
    }
  }

  cerrarSesion(sesion) {
    for (const c of this.clientes) if (c.sesion === sesion) c.ws.close(4401, 'sesión cerrada');
  }

  cerrar() {
    clearInterval(this.latido);
    for (const c of this.clientes) c.ws.terminate();
    this.wss.close();
  }
}
