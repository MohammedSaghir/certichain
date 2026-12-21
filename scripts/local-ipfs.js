import { createServer } from 'node:http';
import { unixfs } from '@helia/unixfs';
import { MemoryBlockstore } from 'blockstore-core';
import { CID } from 'multiformats/cid';
import { MAX_PDF_BYTES, pdfDigest } from '../src/certificate.js';

export function createLocalIpfs() {
  const files = unixfs({ blockstore: new MemoryBlockstore() });
  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
      res.writeHead(403).end();
      return;
    }
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end();
      } else if (req.method === 'POST' && req.url === '/add') {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_PDF_BYTES) {
            res.writeHead(413).end();
            return;
          }
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        pdfDigest(bytes);
        const cid = await files.addBytes(bytes);
        res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ cid: cid.toString() }));
      } else if (req.method === 'GET' && req.url.startsWith('/ipfs/')) {
        const cid = CID.parse(req.url.slice('/ipfs/'.length));
        const chunks = [];
        for await (const chunk of files.cat(cid)) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': bytes.length }).end(bytes);
      } else {
        res.writeHead(404).end();
      }
    } catch {
      res.writeHead(404).end();
    }
  });
}
