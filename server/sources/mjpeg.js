import { SeparadorJpeg, esJpeg } from './jpeg.js';

const FIN_CABECERA = Buffer.from('\r\n\r\n');

export function limiteDe(contentType) {
  const m = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '');
  return m ? (m[1] ?? m[2]).replace(/^-+/, '') : '';
}

// multipart/x-mixed-replace: usa Content-Length si está; si no, el separador;
// y si el separador declarado no aparece nunca, corta por marcas JPEG.
export class LectorMjpeg {
  constructor(contentType, maximo = 8 * 1024 * 1024) {
    const limite = limiteDe(contentType);
    this.limite = limite ? Buffer.from(limite) : null;
    this.maximo = maximo;
    this.buf = Buffer.alloc(0);
    this.visto = false;
    this.respaldo = this.limite ? null : new SeparadorJpeg(maximo);
  }

  agregar(trozo) {
    if (this.respaldo) return this.respaldo.agregar(trozo);
    this.buf = Buffer.concat([this.buf, trozo]);
    const cuadros = [];
    for (;;) {
      const inicio = this.buf.indexOf(this.limite);
      if (inicio < 0) {
        if (!this.visto && this.buf.length > 256 * 1024) {
          this.respaldo = new SeparadorJpeg(this.maximo);
          return this.respaldo.agregar(this.buf);
        }
        break;
      }
      this.visto = true;
      const finCab = this.buf.indexOf(FIN_CABECERA, inicio + this.limite.length);
      if (finCab < 0) break;
      const cabecera = this.buf.toString('latin1', inicio, finCab);
      const largo = Number(/content-length\s*:\s*(\d+)/i.exec(cabecera)?.[1] ?? 0);
      const desde = finCab + FIN_CABECERA.length;
      let hasta;
      if (largo > 0 && largo <= this.maximo) {
        hasta = desde + largo;
        if (this.buf.length < hasta) break;
      } else {
        hasta = this.buf.indexOf(this.limite, desde);
        if (hasta < 0) break;
        while (hasta > desde && this.buf[hasta - 1] === 0x2d) hasta -= 1;
        while (hasta > desde && (this.buf[hasta - 1] === 0x0a || this.buf[hasta - 1] === 0x0d)) hasta -= 1;
      }
      const cuadro = this.buf.subarray(desde, hasta);
      if (esJpeg(cuadro)) cuadros.push(Buffer.from(cuadro));
      this.buf = this.buf.subarray(hasta);
    }
    if (this.buf.length > this.maximo) this.buf = Buffer.alloc(0);
    return cuadros;
  }
}
