import { CID } from 'multiformats/cid';
import { MAX_PDF_BYTES, pdfDigest } from './certificate.js';

export function canonicalCid(value) {
  try {
    return CID.parse(value.trim()).toV1().toString();
  } catch {
    throw new Error('CID IPFS invalide.');
  }
}

export async function readPdf(file) {
  if (!file || file.size > MAX_PDF_BYTES) throw new Error('Sélectionnez un PDF de 8 Mio maximum.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  pdfDigest(bytes);
  return bytes;
}

export async function fetchPdf(gateway, cid, expectedDigest) {
  const url = `${gateway.replace(/\/+$/, '')}/${canonicalCid(cid)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Passerelle IPFS indisponible (HTTP ${response.status}).`);
  if (Number(response.headers.get('content-length')) > MAX_PDF_BYTES) throw new Error('Fichier IPFS trop volumineux.');

  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_PDF_BYTES) throw new Error('Fichier IPFS trop volumineux.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (pdfDigest(bytes) !== expectedDigest) throw new Error('Le PDF IPFS ne correspond pas à l’empreinte enregistrée.');
  return bytes;
}

export async function uploadPdf(bytes, signedUrl, localGateway) {
  const filename = `certificat-${pdfDigest(bytes).slice(2, 14)}.pdf`;
  if (localGateway) {
    const response = await fetch(new URL('/add', localGateway), { method: 'POST', body: bytes });
    if (!response.ok) throw new Error(`Envoi IPFS local refusé (HTTP ${response.status}).`);
    return canonicalCid((await response.json()).cid);
  }

  const url = new URL(signedUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'uploads.pinata.cloud') {
    throw new Error('Utilisez une URL d’envoi signée de uploads.pinata.cloud.');
  }
  const body = new FormData();
  body.append('network', 'public');
  body.append('file', new Blob([bytes], { type: 'application/pdf' }), filename);
  const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(20000), body });
  if (!response.ok) throw new Error(`Envoi Pinata refusé (HTTP ${response.status}).`);
  return canonicalCid((await response.json()).data.cid);
}
