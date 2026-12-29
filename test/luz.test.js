import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlLuz, soporteLuz, medir } from '../public/js/luz.js';

const CAPS = { exposureMode: ['continuous', 'manual'], exposureTime: { min: 1, max: 2500, step: 1 }, brightness: { min: 0, max: 255, step: 1 } };

// Cada zona es [parte de la imagen, luz que le llega]. Con exposición 100, luz 1 satura justo.
const CUARTO_CON_VENTANA = [[0.85, 0.06], [0.15, 6]];
const VENTANA_A_8X = [[0.75, 5], [0.25, 0.5]];

let semilla = 7;
const azar = () => ((semilla = (semilla * 48271) % 2147483647) / 2147483647) - 0.5;

// Cámara simulada: la imagen tarda 3 cuadros en reflejar un cambio.
function simular({ escena, segundos, potencias = false, sorda = false, caps = CAPS, inicial = 400, control, desde = 0 }) {
  const c = control ?? new ControlLuz(soporteLuz(caps), { exposureTime: inicial, brightness: 128 });
  const cola = [];
  let real = c.real ?? inicial;
  let brillo = c.brilloReal ?? 128;
  const historia = [];
  for (let cuadro = 0; cuadro < segundos * 15; cuadro += 1) {
    const ahora = desde + (cuadro * 1000) / 15;
    while (cola.length && cola[0].en <= cuadro) {
      const o = cola.shift();
      if (sorda) continue;
      if (o.exposureTime) real = potencias ? 2 ** Math.round(Math.log2(o.exposureTime)) : o.exposureTime;
      if (o.brightness !== undefined) brillo = o.brightness;
    }
    if (cuadro % 5) continue;
    const pixeles = [];
    for (const [parte, luz] of typeof escena === 'function' ? escena(ahora) : escena) {
      for (let i = 0; i < Math.round(parte * 400); i += 1) {
        const lineal = Math.min(1, (luz * real) / 100);
        const v = Math.max(0, Math.min(255, 255 * lineal ** (1 / 2.2) + (brillo - 128) + azar() * 8));
        pixeles.push(v, v, v, 255);
      }
    }
    const m = medir(pixeles);
    const r = c.paso(m, ahora);
    if (r?.cambio) cola.push({ ...r.cambio, en: cuadro + 3 });
    historia.push({ ahora, ...m, cambio: r?.cambio, falla: r?.falla });
    if (r?.falla) break;
  }
  c.real = real;
  c.brilloReal = brillo;
  return { c, historia, ultimo: historia.at(-1) };
}
const cambios = (h, desde) => h.filter((x) => x.cambio && x.ahora >= desde).length;

for (const potencias of [false, true]) {
  const nombre = potencias ? 'con escalones de potencias de dos' : 'con escalones finos';
  test(`ventana vista a 8×: deja de quemarse en 5 s y no oscila, ${nombre}`, () => {
    for (const inicial of [78, 400, 625, 1000]) {
      const { historia, ultimo } = simular({ escena: VENTANA_A_8X, segundos: 60, potencias, inicial });
      assert.ok(historia.filter((x) => x.ahora > 5000).every((x) => x.quemado < 0.03), `quemado desde ${inicial}`);
      assert.ok(ultimo.media > 0.25 && ultimo.media < 0.65, `media ${ultimo.media} desde ${inicial}`);
      assert.ok(cambios(historia, 10_000) <= 1, `sigue cambiando desde ${inicial}: ${cambios(historia, 10_000)}`);
    }
  });

  test(`imagen completa con la ventana chica, ${nombre}`, () => {
    const { historia, ultimo } = simular({ escena: CUARTO_CON_VENTANA, segundos: 60, potencias });
    assert.ok(ultimo.quemado < 0.035, `quemado ${ultimo.quemado}`);
    assert.ok(cambios(historia, 10_000) <= 1);
  });

  test(`se adapta del día a la noche, ${nombre}`, () => {
    const escena = (t) => (t < 20_000 ? VENTANA_A_8X : [[0.75, 0.15], [0.25, 0.05]]);
    const { historia, ultimo } = simular({ escena, segundos: 60, potencias });
    assert.ok(ultimo.media > 0.3, `quedó oscura: ${ultimo.media}`);
    assert.ok(cambios(historia, 35_000) <= 1);
  });
}

test('se recupera desde muy oscuro sin pasar de 1/15 s si no hace falta', () => {
  const { c, ultimo } = simular({ escena: [[1, 0.1]], segundos: 20, inicial: 2 });
  assert.ok(ultimo.media > 0.3);
  assert.ok(c.enviado <= 667);
});

test('de noche cerrada usa primero el brillo y recién después exposiciones largas', () => {
  const { historia, c } = simular({ escena: [[1, 0.002]], segundos: 40 });
  const conBrillo = historia.findIndex((x) => x.cambio?.brightness > 128);
  const larga = historia.findIndex((x) => x.cambio?.exposureTime > 667);
  assert.ok(conBrillo >= 0 && (larga < 0 || larga > conBrillo));
  assert.ok(c.enviado >= 600);
});

test('el ajuste aclara u oscurece', () => {
  const media = (ajuste) => {
    const control = new ControlLuz(soporteLuz(CAPS), { exposureTime: 100 }, ajuste);
    return simular({ escena: [[1, 0.3]], segundos: 20, control, inicial: 100 }).ultimo.media;
  };
  assert.ok(media(-2) < media(0) - 0.1);
  assert.ok(media(2) > media(0) + 0.1);
});

test('si la cámara no responde, se rinde pronto', () => {
  for (const caps of [CAPS, { exposureMode: ['manual'], exposureTime: { min: 10, max: 100, step: 5 } }]) {
    const { historia, ultimo } = simular({ escena: VENTANA_A_8X, segundos: 30, sorda: true, caps, inicial: 100 });
    assert.equal(ultimo.falla, true);
    assert.ok(historia.at(-1).ahora < 12_000);
  }
});

test('solo con brillo (sin tiempo de exposición) también sirve', () => {
  const { historia } = simular({ escena: [[1, 1.3]], segundos: 20, inicial: 100, caps: { exposureMode: ['manual'], brightness: CAPS.brightness } });
  assert.ok(historia.at(-1).quemado < 0.03);
});

test('soporte: hace falta modo manual y algo que regular', () => {
  assert.equal(soporteLuz({}), null);
  assert.equal(soporteLuz({ exposureMode: ['continuous'], exposureTime: CAPS.exposureTime }), null);
  assert.equal(soporteLuz({ exposureMode: ['manual'] }), null);
  assert.ok(soporteLuz(CAPS));
});

for (const potencias of [false, true]) {
  test(`ya estable, alguien que pasa no mueve nada y lo que pide el usuario es inmediato (${potencias ? 'potencias de dos' : 'fino'})`, () => {
    for (const luz of [0.2, 30]) {
      const escena = (t) => (t >= 20_000 && t < 22_300 ? [[0.4, luz], [0.35, 5], [0.25, 0.5]] : VENTANA_A_8X);
      const { c, historia } = simular({ escena, segundos: 30, potencias });
      assert.equal(cambios(historia, 10_000), 0, `cambió con una pasada de luz ${luz}`);
      c.reiniciar(-2);
      const despues = simular({ escena: VENTANA_A_8X, segundos: 2, potencias, control: c, desde: 30_000 });
      assert.ok(despues.historia[0].cambio, 'la primera medida ya corrige');
    }
  });

  test(`un cambio que dura se corrige a los 3 s (${potencias ? 'potencias de dos' : 'fino'})`, () => {
    for (const [antes, luego] of [[VENTANA_A_8X, [[1, 0.1]]], [[[1, 0.1]], VENTANA_A_8X]]) {
      const { historia, ultimo } = simular({ escena: (t) => (t < 20_000 ? antes : luego), segundos: 60, potencias });
      const primero = historia.find((x) => x.cambio && x.ahora >= 20_000).ahora;
      assert.ok(primero >= 23_000 && primero < 24_000, `primer cambio a los ${primero}`);
      assert.ok(ultimo.media > 0.25 && ultimo.quemado < 0.035);
      assert.equal(cambios(historia, 35_000), 0);
    }
  });
}
