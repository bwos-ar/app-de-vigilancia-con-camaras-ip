// Un solo WebSocket por página para todas las cámaras.
export class Conexion extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.intentos = 0;
    this.cerrada = false;
  }

  emitir(tipo, detalle) {
    this.dispatchEvent(new CustomEvent(tipo, { detail: detalle }));
  }

  get abierta() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  get pendiente() {
    return this.ws?.bufferedAmount ?? 0;
  }

  conectar() {
    if (this.cerrada) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.intentos = 0;
      this.emitir('abierta');
    };
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        this.emitir('mensaje', JSON.parse(e.data));
        return;
      }
      const b = new Uint8Array(e.data);
      const id = String.fromCharCode(...b.subarray(2, 2 + b[1]));
      this.emitir('cuadro', { id, blob: new Blob([b.subarray(2 + b[1])], { type: 'image/jpeg' }) });
    };
    ws.onclose = async (e) => {
      if (this.cerrada) return;
      this.emitir('cortada');
      if (e.code === 4401) return this.emitir('sinsesion');
      // Si el servidor anda pero la sesión ya no vale, no tiene sentido reintentar.
      try {
        const estado = await (await fetch('/api/estado')).json();
        if (!estado.sesion) return this.emitir('sinsesion');
      } catch { /* la PC no responde: se reintenta */ }
      const espera = Math.min(500 * 2 ** this.intentos, 5000);
      this.intentos += 1;
      setTimeout(() => this.conectar(), espera);
    };
  }

  enviar(msg) {
    if (this.abierta) this.ws.send(JSON.stringify(msg));
  }

  enviarCuadro(id, jpeg) {
    if (!this.abierta) return;
    const cabecera = new Uint8Array([1, id.length, ...[...id].map((c) => c.charCodeAt(0))]);
    this.ws.send(new Blob([cabecera, jpeg]));
  }

  cerrar() {
    this.cerrada = true;
    this.ws?.close();
  }
}
