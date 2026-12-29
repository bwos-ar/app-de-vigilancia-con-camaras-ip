// El control de luz y el detector de movimiento juntos, con reloj simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlLuz, soporteLuz, medir } from '../public/js/luz.js';
import { Detector, ANCHO, ALTO } from '../server/motion.js';

const CAPS = { exposureMode: ['continuous', 'manual'], exposureTime: { min: 1, max: 2500, step: 1 } };
const VENTANA = { x: 38, y: 19, w: 20, h: 16 };
const ZONA = { x: 42, y: 23, w: 12, h: 7 }; // lo que se mira con el zoom sobre la ventana
const DIA = () => 1;

let semilla = 11;
const azar = () => ((semilla = (semilla * 48271) % 2147483647) / 2147483647) - 0.5;

// Luz que llega a cada punto. persona: { desde, dura, luz, queda } cruza la ventana de izquierda a derecha.
function luzEn(x, y, t, persona, dia) {
  const enVentana = x >= VENTANA.x && x < VENTANA.x + VENTANA.w && y >= VENTANA.y && y < VENTANA.y + VENTANA.h;
  if (enVentana && persona && t >= persona.desde) {
    const avance = (t - persona.desde) / persona.dura;
    if (avance <= 1 || persona.queda) {
      const izq = VENTANA.x - 8 + Math.min(avance, persona.queda ? 0.5 : 1) * (VENTANA.w + 8);
      if (x >= izq && x < izq + 8 && y >= VENTANA.y + 2) return persona.luz * dia(t);
    }
  }
  if (!enVentana) return 0.04 * dia(t);
  return (y >= 28 ? 1.5 : 5) * dia(t);
}

function simular({ persona, dia = DIA, segundos = 30, potencias = true, desfase = 0 }) {
  let t = 0;
  const eventos = [];
  const detector = new Detector({
    hub: { suscribir() {}, desuscribir() {} },
    camaras: [{ id: 'c', avisar: true, sensibilidad: 'media' }],
    alEvento: (e) => eventos.push(e.fecha),
    crearDecodificador: (alGris) => ({ escribir: (gris) => alGris(gris, gris), cerrar() {} }),
    ahora: () => t,
  });
  detector.sincronizar();
  const vigilante = detector.vigilantes.get('c');
  const control = new ControlLuz(soporteLuz(CAPS), { exposureTime: 40 });
  let real = potencias ? 32 : 40;
  let pendiente = null;
  const cambios = [];
  const punto = (x, y) => Math.max(0, Math.min(255, 255 * Math.min(1, (luzEn(x, y, t, persona, dia) * real) / 100) ** (1 / 2.2) + azar() * 8));
  for (; t < segundos * 1000; t += 1) {
    if (pendiente && t >= pendiente.en) {
      real = potencias ? 2 ** Math.round(Math.log2(pendiente.exposureTime)) : pendiente.exposureTime;
      pendiente = null;
    }
    if (t % 230 === 0) {
      const gris = Buffer.alloc(ANCHO * ALTO);
      for (let i = 0; i < gris.length; i += 1) gris[i] = punto(i % ANCHO, Math.floor(i / ANCHO));
      vigilante.cuadro('c', gris);
    }
    if (t % 333 === desfase) {
      const pixeles = [];
      for (let y = ZONA.y; y < ZONA.y + ZONA.h; y += 1) {
        for (let x = ZONA.x; x < ZONA.x + ZONA.w; x += 1) {
          const v = punto(x, y);
          pixeles.push(v, v, v, 255);
        }
      }
      const r = control.paso(medir(pixeles), t);
      if (r?.cambio) {
        cambios.push(t);
        detector.pausarPorLuz('c');
        pendiente = { ...r.cambio, en: t + 200 }; // la cámara tarda unos 3 cuadros
      }
    }
  }
  detector.cerrar();
  return { eventos, cambios };
}

const ASENTADO = 10_000;
const despues = (lista) => lista.filter((t) => t >= ASENTADO);

for (const [nombre, luz] of [['oscura', 0.3], ['que quema', 30]]) {
  test(`persona ${nombre}: pasadas cortas sin tocar la cámara y siempre registradas`, () => {
    for (const dura of [1500, 2300, 2500]) {
      for (const desfase of [0, 100, 200]) {
        const { eventos, cambios } = simular({ persona: { desde: 12_000, dura, luz }, desfase });
        assert.deepEqual(despues(cambios), [], `cambió la luz con ${dura} ms`);
        assert.equal(despues(eventos).length, 1, `eventos con ${dura} ms: ${eventos}`);
      }
    }
  });

  test(`persona ${nombre}: queda registrada aunque tarde o se quede`, () => {
    for (const persona of [{ dura: 6000 }, { dura: 12_000 }, { dura: 8000, queda: true }]) {
      for (const potencias of [true, false]) {
        const { eventos } = simular({ persona: { desde: 12_000, luz, ...persona }, potencias });
        assert.ok(despues(eventos).length >= 1, `sin registro: ${JSON.stringify(persona)}`);
        assert.ok(eventos[0] < 12_000 + persona.dura, 'registrado mientras pasaba');
      }
    }
  });
}

test('un cambio de luz legítimo solo no registra movimiento', () => {
  // Uno y dos pasos, hacia cada lado, de golpe.
  for (const factor of [0.5, 0.25, 2, 4]) {
    for (const potencias of [true, false]) {
      const { eventos, cambios } = simular({ dia: (t) => (t < 12_000 ? 1 : factor), potencias });
      // La mitad de luz todavía entra en la tolerancia: puede no corregirse.
      if (factor !== 0.5) assert.ok(despues(cambios).length >= 1, `no corrigió ${factor}`);
      assert.ok((despues(cambios)[0] ?? Infinity) >= 15_000, `corrigió antes de 3 s: ${despues(cambios)[0]}`);
      // El salto de la escena sí puede registrarse una vez; la corrección no agrega otro.
      assert.ok(eventos.filter((t) => t >= 14_000).length === 0, `falso aviso con ${factor}: ${eventos}`);
    }
  }
});
