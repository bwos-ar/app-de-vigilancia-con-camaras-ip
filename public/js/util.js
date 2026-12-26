export const $ = (s, raiz = document) => raiz.querySelector(s);
export const $$ = (s, raiz = document) => [...raiz.querySelectorAll(s)];

export function el(etiqueta, atributos = {}, ...hijos) {
  const n = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'texto') n.textContent = v;
    else if (k === 'clase') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...hijos.filter(Boolean));
  return n;
}

export async function api(ruta, { metodo = 'GET', datos } = {}) {
  let res;
  try {
    res = await fetch(ruta, {
      method: metodo,
      headers: datos === undefined && metodo === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: metodo === 'GET' ? undefined : JSON.stringify(datos ?? {}),
    });
  } catch {
    throw new Error('No hay conexión con Garita. Fijate que la PC esté prendida y con Garita abierta.');
  }
  const cuerpo = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(cuerpo.error || 'Algo salió mal. Probá de nuevo.'), { estado: res.status });
  return cuerpo;
}

export const guardado = {
  leer(clave, porDefecto) {
    try {
      return JSON.parse(localStorage.getItem(`garita.${clave}`)) ?? porDefecto;
    } catch {
      return porDefecto;
    }
  },
  poner(clave, valor) {
    try {
      localStorage.setItem(`garita.${clave}`, JSON.stringify(valor));
    } catch { /* navegación privada o sin espacio */ }
  },
};

export function avisar(mensaje, problema = false) {
  const zona = $('#avisos-flotantes');
  if (!zona) return;
  if ([...zona.children].some((n) => n.textContent === mensaje)) return;
  const n = el('div', { clase: `flotante${problema ? ' problema' : ''}`, texto: mensaje });
  zona.append(n);
  setTimeout(() => n.remove(), problema ? 7000 : 3500);
}

// <dialog> modal: atrapa el foco y al cerrar lo devuelve a donde estaba.
export function abrir(dialogo) {
  if (dialogo.open) return;
  const antes = document.activeElement;
  dialogo.showModal();
  dialogo.addEventListener('close', () => {
    if (antes?.isConnected) antes.focus();
  }, { once: true });
}

export function confirmar({ titulo, detalle, boton }) {
  const d = $('#dlg-confirmar');
  $('h2', d).textContent = titulo;
  $('p', d).textContent = detalle;
  $('#confirmar-si').textContent = boton;
  d.returnValue = '';
  abrir(d);
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'si'), { once: true }));
}
