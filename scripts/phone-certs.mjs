// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Local HTTPS for trying the app on a phone on the same Wi-Fi. Browsers only allow the
 * service worker (offline) and WebCrypto (PINs) on secure origins, and a plain
 * http://192.168.x.y address isn't one.
 *
 * Creates, in app/.certs/ (gitignored):
 *   - farm-register-dev-ca.crt: a local certificate authority, to install once on the phone
 *     (Android: Settings > Security > Encryption & credentials > Install a certificate > CA certificate;
 *      iOS: open the file, install the profile, then trust it in Settings > General > About > Certificate Trust Settings)
 *   - server.crt / server.key: a certificate for localhost and this computer's local IPs, signed by that CA.
 * Re-run it when the computer's IP changes; the CA is kept, so the phone doesn't need it again.
 *
 * Needs `openssl` (it comes with Git for Windows). Usage: node scripts/phone-certs.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'app', '.certs');
mkdirSync(dir, { recursive: true });
const file = (name) => join(dir, name);
const openssl = (...args) => execFileSync('openssl', args, { stdio: ['ignore', 'ignore', 'inherit'] });

if (!existsSync(file('ca.key'))) {
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650', '-subj', '/CN=Farm Register local dev CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', file('ca.key'), '-out', file('farm-register-dev-ca.crt'));
}

const ips = ['127.0.0.1', ...Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)];
writeFileSync(
  file('server.ext'),
  ['basicConstraints=CA:FALSE', 'keyUsage=critical,digitalSignature,keyEncipherment', 'extendedKeyUsage=serverAuth', `subjectAltName=DNS:localhost,${ips.map((ip) => `IP:${ip}`).join(',')}`].join('\n'),
);
openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=farm-register dev', '-keyout', file('server.key'), '-out', file('server.csr'));
openssl('x509', '-req', '-in', file('server.csr'), '-CA', file('farm-register-dev-ca.crt'), '-CAkey', file('ca.key'), '-CAcreateserial', '-days', '397', '-sha256', '-extfile', file('server.ext'), '-out', file('server.crt'));

console.log(`Certificate for: localhost, ${ips.join(', ')}`);
console.log(`Install this on the phone once: ${file('farm-register-dev-ca.crt')}`);
