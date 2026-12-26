import test from 'node:test';
import assert from 'node:assert/strict';
import { estadoCampana } from '../public/js/estados.js';
import { abrirRecordada } from '../public/js/publicar.js';

test('la campana solo dice «activados» si alguien va a recibir el aviso', () => {
  const cfg = (extra = {}) => ({ activo: true, disponible: true, correo: { activo: false }, telegram: { activo: false, chat: null }, ...extra });
  const con = [{ avisar: true }];
  const tg = { telegram: { activo: true, chat: { id: '1' } } };
  assert.deepEqual(estadoCampana(cfg(), []), { estado: 'sin-configurar', sinCanal: false });
  assert.deepEqual(estadoCampana(cfg(), con), { estado: 'sin-configurar', sinCanal: true });
  assert.equal(estadoCampana(cfg(tg), [{ avisar: false }]).estado, 'sin-configurar');
  assert.equal(estadoCampana(cfg(tg), con).estado, 'activos');
  assert.equal(estadoCampana(cfg({ ...tg, activo: false }), con).estado, 'pausa');
  assert.equal(estadoCampana(cfg({ correo: { activo: true } }), con).estado, 'activos');
});

// Navegador de mentira: solo existen las cámaras de `lista`.
function camarasFalsas(t, lista) {
  const pedidas = [];
  const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => lista.map((d) => ({ kind: 'videoinput', ...d })),
        getUserMedia: async ({ video }) => {
          const id = video.deviceId?.exact;
          if (id && !lista.some((d) => d.deviceId === id)) throw Object.assign(new Error(), { name: 'OverconstrainedError' });
          pedidas.push(id ?? 'cualquiera');
          return { id: id ?? lista[0].deviceId, getTracks: () => [] };
        },
      },
    },
  });
  t.after(() => Object.defineProperty(globalThis, 'navigator', antes));
  return pedidas;
}

test('si cambió el id de la cámara, se recupera por el nombre', async (t) => {
  camarasFalsas(t, [{ deviceId: 'a2', label: 'Integrada' }, { deviceId: 'b2', label: 'USB' }]);
  assert.equal((await abrirRecordada({ videoId: 'b1', label: 'USB' })).id, 'b2');
});

test('si la cámara ya no está, no abre otra sin avisar', async (t) => {
  const pedidas = camarasFalsas(t, [{ deviceId: 'a2', label: 'Integrada' }]);
  await assert.rejects(abrirRecordada({ videoId: 'b1', label: 'USB' }), { name: 'LenteAusente' });
  await assert.rejects(abrirRecordada({ videoId: 'b1' }), { name: 'LenteAusente' });
  assert.deepEqual(pedidas, []);
});
