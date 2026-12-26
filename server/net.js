import os from 'node:os';
import net from 'node:net';
import dns from 'node:dns/promises';
import { ErrorUsuario } from './errores.js';

const redLocal = new net.BlockList();
for (const [base, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10]]) {
  redLocal.addSubnet(base, bits, 'ipv4');
}
redLocal.addSubnet('fc00::', 7, 'ipv6');
redLocal.addSubnet('fe80::', 10, 'ipv6');
redLocal.addAddress('::1', 'ipv6');

const sinMapeo = (ip) => String(ip ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').split('%')[0];

export function esIpLocal(ip) {
  const limpia = sinMapeo(ip);
  const familia = net.isIP(limpia);
  if (!familia) return false;
  return redLocal.check(limpia, familia === 4 ? 'ipv4' : 'ipv6');
}

export function esLoopback(ip) {
  const limpia = sinMapeo(ip);
  return limpia === '::1' || (net.isIPv4(limpia) && limpia.startsWith('127.'));
}

// Devuelve la IP ya validada; hay que conectarse a esa y no volver a resolver el nombre.
export async function resolverLocal(host, resolver = dns.lookup) {
  const nombre = String(host ?? '').replace(/^\[|\]$/g, '');
  if (!nombre) throw new ErrorUsuario('Falta la dirección de la cámara.');
  let direcciones;
  if (net.isIP(nombre.split('%')[0])) {
    direcciones = [{ address: nombre }];
  } else {
    try {
      direcciones = await resolver(nombre, { all: true });
    } catch {
      throw new ErrorUsuario(`No encontré «${nombre}» en la red. Probá con la dirección IP.`);
    }
  }
  if (!direcciones.length || !direcciones.every((d) => esIpLocal(d.address))) {
    throw new ErrorUsuario('Esa dirección no es de tu red local.');
  }
  const preferida = direcciones.find((d) => net.isIPv4(d.address)) ?? direcciones[0];
  return sinMapeo(preferida.address);
}

export function ipsLan() {
  const peso = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  // Los adaptadores virtuales (VirtualBox, WSL, Docker) van al final: el celular no llega ahí.
  const virtual = (n) => Number(/virtual|vethernet|vmware|docker|wsl|br-/i.test(n));
  return Object.entries(os.networkInterfaces())
    .flatMap(([nombre, lista]) => (lista ?? []).map((d) => ({ ...d, nombre })))
    .filter((d) => (d.family === 'IPv4' || d.family === 4) && !d.internal && !d.address.startsWith('169.254.'))
    .sort((a, b) => virtual(a.nombre) - virtual(b.nombre) || peso(a.address) - peso(b.address))
    .map((d) => d.address);
}

// Contra DNS rebinding: solo localhost, IPs escritas y el nombre de esta máquina.
export function hostValido(cabecera) {
  if (!cabecera || /[\s/\\@?#]/.test(cabecera)) return false;
  let u;
  try {
    u = new URL(`http://${cabecera}`);
  } catch {
    return false;
  }
  const nombre = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const propio = os.hostname().toLowerCase().replace(/\.local$/, '');
  return net.isIP(nombre) > 0 || nombre === 'localhost' || nombre === propio || nombre === `${propio}.local`;
}

export function origenValido(req) {
  const { origin, host } = req.headers;
  if (!origin || !host) return false;
  try {
    const esperado = req.socket.encrypted ? 'https:' : 'http:';
    const o = new URL(origin);
    return o.protocol === esperado && o.host === new URL(`${esperado}//${host}`).host;
  } catch {
    return false;
  }
}
