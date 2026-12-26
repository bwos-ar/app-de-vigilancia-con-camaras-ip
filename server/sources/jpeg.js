const SOI = Buffer.from([0xff, 0xd8, 0xff]);

export const esJpeg = (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// Corta un flujo de JPEG pegados (salida de ffmpeg) recorriendo los marcadores,
// así un FFD9 dentro de una miniatura EXIF no parte la imagen al medio.
export class SeparadorJpeg {
  constructor(maximo = 8 * 1024 * 1024) {
    this.maximo = maximo;
    this.reiniciar(Buffer.alloc(0));
  }

  reiniciar(resto) {
    this.buf = resto;
    this.pos = 0;
    this.enImagen = false;
    this.enDatos = false;
  }

  agregar(trozo) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, trozo]) : trozo;
    const cuadros = [];
    for (;;) {
      const cuadro = this.siguiente();
      if (!cuadro) break;
      cuadros.push(cuadro);
    }
    if (this.buf.length > this.maximo) this.reiniciar(Buffer.alloc(0));
    return cuadros;
  }

  siguiente() {
    if (!this.enImagen) {
      const i = this.buf.indexOf(SOI);
      if (i < 0) {
        this.buf = Buffer.from(this.buf.subarray(Math.max(0, this.buf.length - 2)));
        return null;
      }
      this.buf = this.buf.subarray(i);
      this.enImagen = true;
      this.pos = 2;
    }
    const b = this.buf;
    for (;;) {
      if (this.enDatos) {
        const i = b.indexOf(0xff, this.pos);
        if (i < 0 || i + 1 >= b.length) {
          this.pos = i < 0 ? b.length : i;
          return null;
        }
        const m = b[i + 1];
        if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) this.pos = i + 2;
        else if (m === 0xff) this.pos = i + 1;
        else {
          this.pos = i;
          this.enDatos = false;
        }
        continue;
      }
      if (this.pos + 2 > b.length) return null;
      if (b[this.pos] !== 0xff) {
        this.reiniciar(b.subarray(2));
        return this.siguiente();
      }
      const m = b[this.pos + 1];
      if (m === 0xff) {
        this.pos += 1;
      } else if (m === 0xd9) {
        const cuadro = Buffer.from(b.subarray(0, this.pos + 2));
        this.reiniciar(b.subarray(this.pos + 2));
        return cuadro;
      } else if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
        this.pos += 2;
      } else {
        if (this.pos + 4 > b.length) return null;
        const largo = b.readUInt16BE(this.pos + 2);
        if (this.pos + 2 + largo > b.length) return null;
        this.pos += 2 + largo;
        if (m === 0xda) this.enDatos = true;
      }
    }
  }
}
