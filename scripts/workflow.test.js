import { test } from 'node:test';
import assert from 'node:assert/strict';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, ZeroAddress } from 'ethers';
import { PDFDocument } from 'pdf-lib';
import { unixfs } from '@helia/unixfs';
import { MemoryBlockstore } from 'blockstore-core';
import { compile } from './compile.js';
import { makeCertificate, pdfDigest } from '../src/certificate.js';

test('Habilitation, PDF, IPFS, délivrance, consultation, altération et révocation', async () => {
  const rpc = ganache.provider({ logging: { quiet: true }, wallet: { deterministic: true } });
  const provider = new BrowserProvider(rpc, 1337, { pollingInterval: 50, cacheTimeout: -1 });
  try {
    const [admin, university, student, recruiter] = await Promise.all([0, 1, 2, 3].map(i => provider.getSigner(i)));
    const { abi, bytecode } = await compile();
    const registry = await new ContractFactory(abi, bytecode, admin).deploy('Administration');
    await registry.waitForDeployment();
    const issuer = registry.connect(university);
    const publicView = registry.connect(recruiter);
    const pdf = await makeCertificate({
      institution: 'École de démonstration', student: 'Nour El Amrani', award: 'Attestation de réussite',
      date: '2026-12-18', reference: 'CERT-DEMO-01',
    });
    const digest = pdfDigest(pdf);
    const files = unixfs({ blockstore: new MemoryBlockstore() });
    const cid = await files.addBytes(pdf);
    const issue = () => issuer.issueCertificate(digest, cid.toString(), student.address);
    assert.equal((await publicView.getCertificate(digest)).status, 0n);
    await assert.rejects(issuer.issueCertificate.staticCall(digest, cid.toString(), student.address), /Issuer not authorized/);
    await assert.rejects(publicView.setIssuer.staticCall(university.address, 'Fausse habilitation', true), /Administrator required/);

    await (await registry.setIssuer(university.address, 'École de démonstration', true)).wait();
    await assert.rejects(issuer.issueCertificate.staticCall(digest, cid.toString(), ZeroAddress), /Invalid student/);
    const receipt = await (await issue()).wait();
    assert.equal(registry.interface.parseLog(receipt.logs[0]).name, 'CertificateIssued');
    await assert.rejects(issuer.issueCertificate.staticCall(digest, cid.toString(), student.address), /Certificate already registered/);

    const [list, total] = await registry.connect(student).getStudentCertificates(student.address, 0, 12);
    assert.deepEqual(Array.from(list), [digest]);
    assert.equal(total, 1n);
    assert.equal((await registry.getStudentCertificates(student.address, 1, 12)).digests.length, 0);
    const active = await publicView.getCertificate(digest);
    assert.equal(active.status, 1n);
    assert.equal(active.certificate.issuerName, 'École de démonstration');
    assert.equal(active.certificate.issuer, university.address);
    assert.equal(active.certificate.cid, cid.toString());

    const chunks = [];
    for await (const chunk of files.cat(cid)) chunks.push(chunk);
    const retrieved = Buffer.concat(chunks);
    assert.deepEqual(retrieved, Buffer.from(pdf));
    assert.equal(pdfDigest(retrieved), digest);
    const modified = await PDFDocument.load(pdf);
    modified.setTitle('Attestation modifiée');
    const changed = pdfDigest(await modified.save());
    assert.notEqual(changed, digest);
    assert.equal((await publicView.getCertificate(changed)).status, 0n);

    await assert.rejects(publicView.revokeCertificate.staticCall(digest, 2), /Revocation not authorized/);
    await (await registry.setIssuer(university.address, 'École renommée', false)).wait();
    assert.equal((await publicView.getCertificate(digest)).certificate.issuerName, 'École de démonstration');
    await assert.rejects(issuer.issueCertificate.staticCall(changed, cid.toString(), student.address), /Issuer not authorized/);
    await assert.rejects(issuer.revokeCertificate.staticCall(digest, 0), /Revocation reason required/);
    const revoked = await (await issuer.revokeCertificate(digest, 2)).wait();
    assert.equal(registry.interface.parseLog(revoked.logs[0]).name, 'CertificateRevoked');
    const verification = await publicView.getCertificate(digest);
    assert.equal(verification.status, 2n);
    assert.equal(verification.certificate.reason, 2n);
    assert.ok(verification.certificate.revokedAt > 0n);
    await assert.rejects(issuer.revokeCertificate.staticCall(digest, 1), /Certificate already revoked/);
  } finally {
    provider.destroy();
    await rpc.disconnect();
  }
});
