import { X509Certificate, createPrivateKey } from 'node:crypto';
import os from 'node:os';
import net from 'node:net';
import { generate } from 'selfsigned';

const DIA = 24 * 60 * 60 * 1000;

const ipsDelCert = (cert) => [...(cert.subjectAltName ?? '').matchAll(/IP Address:(\d+\.\d+\.\d+\.\d+)/g)].map((m) => m[1]);

export async function obtenerCertificado(almacen, ips) {
  const guardado = almacen.leer('certificado.json', null);
  let anteriores = [];
  if (guardado) {
    try {
      const cert = new X509Certificate(guardado.cert);
      createPrivateKey(guardado.key);
      anteriores = ipsDelCert(cert);
      const vigente = new Date(cert.validTo).getTime() - Date.now() > 30 * DIA;
      // Si la PC cambió de IP el certificado viejo ya no sirve para la dirección nueva.
      if (vigente && ips.every((ip) => anteriores.includes(ip))) return guardado;
    } catch {
      anteriores = [];
    }
  }
  const todas = [...new Set(['127.0.0.1', ...ips, ...anteriores])].filter((ip) => net.isIPv4(ip)).slice(0, 20);
  const nombre = os.hostname().replace(/[^A-Za-z0-9.-]/g, '');
  const nombres = [...new Set(['localhost', nombre, nombre && !nombre.endsWith('.local') ? `${nombre}.local` : ''])].filter(Boolean);
  const desde = new Date(Date.now() - DIA);
  const pems = await generate([{ name: 'commonName', value: 'Garita' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notBeforeDate: desde,
    notAfterDate: new Date(desde.getTime() + 824 * DIA),
    extensions: [
      { name: 'basicConstraints', cA: false, critical: true },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [...nombres.map((value) => ({ type: 2, value })), ...todas.map((ip) => ({ type: 7, ip }))],
      },
    ],
  });
  const nuevo = { key: pems.private, cert: pems.cert };
  almacen.escribir('certificado.json', nuevo);
  return nuevo;
}
