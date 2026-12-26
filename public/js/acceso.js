// Pantallas de clave. Devuelve recién cuando hay sesión.
import { $, api } from './util.js';

export async function asegurarSesion() {
  let estado;
  try {
    estado = await api('/api/estado');
  } catch (e) {
    $('#acceso').hidden = false;
    $('#acceso-sin-conexion').hidden = false;
    $('#acceso-sin-conexion p').textContent = e.message;
    return new Promise(() => setTimeout(() => location.reload(), 4000));
  }
  if (estado.sesion) return;
  const acceso = $('#acceso');
  acceso.hidden = false;
  if (!estado.configurado && !estado.local) {
    $('#acceso-espera').hidden = false;
    return new Promise(() => setTimeout(() => location.reload(), 5000));
  }
  const crear = !estado.configurado;
  const form = $(crear ? '#form-crear' : '#form-entrar');
  form.hidden = false;
  $('input[type=password]', form).focus();
  return new Promise((resolve) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const error = $('.error', form);
      const boton = $('button', form);
      error.textContent = '';
      const clave = form.elements.clave.value;
      if (crear && clave !== form.elements.repetida.value) {
        error.textContent = 'Las dos claves no coinciden. Escribilas de nuevo.';
        return;
      }
      boton.disabled = true;
      try {
        await api(crear ? '/api/crear-clave' : '/api/entrar', { metodo: 'POST', datos: { clave } });
        form.reset();
        acceso.hidden = true;
        resolve();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        boton.disabled = false;
      }
    });
  });
}
