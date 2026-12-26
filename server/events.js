// Registro de movimientos: foto y datos en datos/eventos, 7 días y 300 como máximo.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIA = 24 * 60 * 60 * 1000;

export class Eventos {
  constructor(almacen, { maximo = 300, dias = 7, ahora = Date.now } = {}) {
    Object.assign(this, { almacen, maximo, dias, ahora });
    fs.mkdirSync(almacen.ruta('eventos'), { recursive: true, mode: 0o700 });
    this.lista = almacen.leer('eventos/indice.json', []);
    // Los avisos que quedaron en cola al cerrar ya no se van a mandar.
    for (const e of this.lista) {
      for (const canal of Object.keys(e.avisos)) if (e.avisos[canal] === 'pendiente') e.avisos[canal] = 'fallo';
    }
    this.podar();
  }

  rutaFoto(id) {
    return this.almacen.ruta(path.join('eventos', `${id}.jpg`));
  }

  agregar({ camId, camara, fecha, jpeg }) {
    const e = { id: crypto.randomBytes(8).toString('hex'), camId, camara, fecha, avisos: {}, motivo: null };
    this.almacen.escribir(path.join('eventos', `${e.id}.jpg`), jpeg);
    this.lista.push(e);
    this.podar();
    return e;
  }

  buscar(id) {
    return this.lista.find((e) => e.id === id);
  }

  podar() {
    const limite = this.ahora() - this.dias * DIA;
    const quedan = this.lista.filter((e) => e.fecha >= limite).slice(-this.maximo);
    const vivos = new Set(quedan.map((e) => `${e.id}.jpg`));
    for (const archivo of fs.readdirSync(this.almacen.ruta('eventos'))) {
      if (archivo.endsWith('.jpg') && !vivos.has(archivo)) fs.rmSync(this.almacen.ruta(path.join('eventos', archivo)), { force: true });
    }
    this.lista = quedan;
    this.guardar();
  }

  guardar() {
    this.almacen.escribir('eventos/indice.json', this.lista);
  }

  borrarTodo() {
    this.lista = [];
    this.podar();
  }

  recientes() {
    return [...this.lista].reverse();
  }
}
