import { mkdir, writeFile } from 'node:fs/promises';
import { makeCertificate, pdfDigest } from '../src/certificate.js';

await mkdir('demo', { recursive: true });
const bytes = await makeCertificate({
  institution: 'Institut CertiChain — Démonstration', student: 'Nour El Amrani',
  award: 'Attestation de réussite en sécurité des réseaux (spécimen)',
  date: new Date().toISOString().slice(0, 10),
});
const digest = pdfDigest(bytes);
const file = `demo/CertiChain-${digest.slice(2, 14)}.pdf`;
await writeFile(file, bytes, { flag: 'wx' });
await writeFile('demo/sample.json', JSON.stringify({ file, digest }, null, 2) + '\n');
console.log(file, digest);
