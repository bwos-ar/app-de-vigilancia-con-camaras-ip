const TRAZOS = {
  mas: 'M12 5v14M5 12h14',
  menos: 'M5 12h14',
  arriba: 'M6 15l6-6 6 6',
  abajo: 'M6 9l6 6 6-6',
  izquierda: 'M15 6l-6 6 6 6',
  derecha: 'M9 6l6 6-6 6',
  completa: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  ampliar: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  volver: 'M10 5l-7 7 7 7M3 12h18',
  camara: 'M3 7h4l2-3h6l2 3h4v12H3zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  lista: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  celular: 'M7 2h10v20H7zM11 18h2',
  campana: 'M6 16V10a6 6 0 0 1 12 0v6l2 2H4zM10 21h4',
  campanaNo: 'M6 16V10a6 6 0 0 1 9-5.2M18 9v7l2 2H4M10 21h4M4 4l16 16',
  campanaFalta: 'M6 16V10a6 6 0 0 1 12 0v6l2 2H4zM10 21h4M12 7.5v4.5M12 15h.01',
  movimientos: 'M3 5h18v14H3zM3 15l5-5 4 4 3-3 6 6',
  ajustes: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.5v5M8 14.5v5',
  salir: 'M10 4H4v16h6M15 8l4 4-4 4M19 12H9',
  menu: 'M4 7h16M4 12h16M4 17h16',
  cerrar: 'M6 6l12 12M18 6L6 18',
  editar: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  borrar: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  controles: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  vista1: 'M3 5h18v14H3z',
  vista2: 'M3 5h8v14H3zM13 5h8v14h-8z',
  vista3: 'M3 5h11v14H3zM16 5h5v6h-5zM16 13h5v6h-5z',
  vista4: 'M3 5h8v6H3zM13 5h8v6h-8zM3 13h8v6H3zM13 13h8v6h-8z',
};

export function icono(nombre) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icono');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', TRAZOS[nombre] ?? '');
  svg.append(p);
  return svg;
}

export function ponerIconos(raiz = document) {
  for (const n of raiz.querySelectorAll('[data-icono]')) {
    n.querySelector(':scope > .icono')?.remove();
    n.prepend(icono(n.dataset.icono));
  }
}
