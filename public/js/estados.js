// Qué dice la campana: solo «activados» si de verdad alguien va a recibir un aviso.
export function estadoCampana(cfg, camaras) {
  const vigila = cfg.disponible !== false && camaras.some((c) => c.avisar);
  const canal = cfg.correo.activo || (cfg.telegram.activo && Boolean(cfg.telegram.chat));
  if (!vigila || !canal) return { estado: 'sin-configurar', sinCanal: vigila };
  return { estado: cfg.activo ? 'activos' : 'pausa', sinCanal: false };
}
