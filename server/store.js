import fs from 'node:fs';
import path from 'node:path';

export class Almacen {
  constructor(carpeta) {
    this.carpeta = path.resolve(carpeta);
    fs.mkdirSync(this.carpeta, { recursive: true, mode: 0o700 });
  }

  ruta(nombre) {
    return path.join(this.carpeta, nombre);
  }

  leer(nombre, porDefecto) {
    let texto;
    try {
      texto = fs.readFileSync(this.ruta(nombre), 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return porDefecto;
      throw e;
    }
    try {
      return JSON.parse(texto);
    } catch {
      // Un archivo roto no se pisa en silencio: se perdería la clave o las cámaras.
      throw new Error(`El archivo ${this.ruta(nombre)} está dañado. Borralo o restauralo y volvé a abrir Garita.`);
    }
  }

  // tmp + rename: si se corta la luz a mitad de escritura queda el archivo anterior entero.
  escribir(nombre, datos, modo = 0o600) {
    const contenido = typeof datos === 'string' || Buffer.isBuffer(datos) ? datos : JSON.stringify(datos, null, 2);
    const destino = this.ruta(nombre);
    const tmp = `${destino}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, contenido, { mode: modo });
    fs.renameSync(tmp, destino);
  }
}
