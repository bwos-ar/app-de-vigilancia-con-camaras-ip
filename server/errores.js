// Errores cuyo mensaje se le puede mostrar tal cual a la persona.
export class ErrorUsuario extends Error {
  constructor(mensaje, status = 400) {
    super(mensaje);
    this.name = 'ErrorUsuario';
    this.status = status;
  }
}

export function ocultarSecretos(texto) {
  return String(texto ?? '')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, '$1***@')
    .replace(/([?&](?:pass|pwd|password|clave|token|auth|key|secret|loginpas)[^=&\s]*=)[^&\s'"]*/gi, '$1***')
    .replace(/\/bot\d+:[\w-]+/g, '/bot***');
}
