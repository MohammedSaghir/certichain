import { BrowserProvider, Contract, JsonRpcProvider, getAddress, isHexString } from 'ethers';
import abi from './abi.json';
import { makeCertificate, pdfDigest } from './certificate.js';
import { canonicalCid, fetchPdf, readPdf, uploadPdf } from './ipfs.js';
import './style.css';

const $ = id => document.getElementById(id);
const local = import.meta.env.DEV && Boolean(import.meta.env.VITE_LOCAL_CONTRACT);
const chainId = local ? 1337 : 11155111;
const rpcUrl = local ? import.meta.env.VITE_LOCAL_RPC : 'https://ethereum-sepolia-rpc.publicnode.com';
const explorer = 'https://sepolia.etherscan.io';
const gateway = local ? import.meta.env.VITE_LOCAL_GATEWAY : 'https://indigo-broad-lark-414.mypinata.cloud/ipfs';
const provider = new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true });
const statuses = ['', 'Certificat valide', 'Certificat révoqué'];
const reasons = ['', 'Erreur de délivrance', 'Fraude', 'Certificat remplacé'];
const wallets = new Map();
const demoSigners = new Map();
let wallet;
let signer;
let registry;
let draft;
let result;
let studentPage;
let lastWalletRefresh = 0;
let verificationRequest = 0;
let studentRequest = 0;

function notice(id, message = '', kind = '') {
  const box = $(id);
  box.hidden = !message;
  box.className = `notice ${kind}`;
  box.textContent = message;
}

function explain(error) {
  const message = error.reason ?? error.info?.error?.data?.reason ?? error.shortMessage ?? error.message;
  const translations = {
    'Issuer not authorized': 'Ce portefeuille ne dispose pas d’une habilitation d’émission.',
    'Administrator required': 'Utilisez le portefeuille administrateur.',
    'Revocation not authorized': 'Seuls l’émetteur et l’administrateur peuvent révoquer ce certificat.',
    'Certificate already registered': 'Cette empreinte est déjà inscrite au registre.',
    'Certificate already revoked': 'Ce certificat est déjà révoqué.',
    'Certificate not found': 'Ce certificat est absent du registre.',
  };
  if (error.code === 'ACTION_REJECTED' || error.code === 4001) return 'Opération refusée dans MetaMask.';
  return Object.entries(translations).find(([key]) => message?.includes(key))?.[1] ?? message ?? 'Opération impossible.';
}

function listen(id, status, callback) {
  const button = $(id);
  button.addEventListener(button.type === 'file' || button.tagName === 'SELECT' ? 'change' : 'click', async () => {
    button.disabled = true;
    notice(status);
    try {
      await callback();
    } catch (error) {
      notice(status, explain(error), 'error');
    } finally {
      button.disabled = false;
    }
  });
}

function keyValue(id, fields) {
  const table = $(id);
  table.hidden = !fields.length;
  table.replaceChildren();
  for (const [key, value] of fields) {
    const label = document.createElement('dt');
    const entry = document.createElement('dd');
    label.textContent = key;
    if (value instanceof Node) entry.append(value);
    else entry.textContent = value;
    table.append(label, entry);
  }
}

function getRegistry() {
  if (!registry) throw new Error('Configurez l’adresse du contrat déployé.');
  return registry;
}

function getSigner() {
  if (!signer) throw new Error('Connectez un portefeuille sur le réseau indiqué.');
  return signer;
}

function address(id) {
  const input = $(id).value.trim();
  if (!input) throw new Error('Saisissez une adresse Ethereum.');
  try { return getAddress(input); } catch { throw new Error('Adresse Ethereum invalide.'); }
}

function digestOf(id) {
  const value = $(id).value.trim();
  if (!isHexString(value, 32)) throw new Error('Saisissez une empreinte Keccak-256 de 32 octets.');
  return value.toLowerCase();
}

function choose(view) {
  for (const section of document.querySelectorAll('.view')) section.hidden = section.id !== `view-${view}`;
  for (const button of document.querySelectorAll('[data-view]')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function setSigner(next) {
  signer = next;
  $('connect').textContent = next ? `${next.address.slice(0, 8)}…${next.address.slice(-6)}` : 'Connecter MetaMask';
  $('connect').title = next?.address ?? '';
}

window.addEventListener('eip6963:announceProvider', ({ detail }) => {
  wallets.set(detail.info.rdns, detail.provider);
});
window.dispatchEvent(new Event('eip6963:requestProvider'));

async function refreshWallet() {
  const refresh = ++lastWalletRefresh;
  const active = wallet;
  setSigner(null);
  const [chain, accounts] = await Promise.all([
    active.request({ method: 'eth_chainId' }), active.request({ method: 'eth_accounts' }),
  ]);
  if (BigInt(chain) !== BigInt(chainId) || !accounts.length) return;
  const next = await new BrowserProvider(active).getSigner(accounts[0]);
  if (refresh === lastWalletRefresh) setSigner(next);
}

listen('connect', 'wallet-status', async () => {
  const chosen = wallets.get('io.metamask')
    ?? window.ethereum?.providers?.find(candidate => candidate.isMetaMask && !candidate.isBraveWallet)
    ?? (window.ethereum?.isMetaMask ? window.ethereum : null);
  if (!chosen) throw new Error('Ouvrez CertiChain avec MetaMask.');
  const alreadyConnected = Boolean(signer);
  if (wallet !== chosen) {
    wallet = chosen;
    const refresh = () => refreshWallet().catch(error => notice('wallet-status', explain(error), 'error'));
    wallet.on('accountsChanged', refresh);
    wallet.on('chainChanged', refresh);
  }
  const expected = '0x' + chainId.toString(16);
  if (BigInt(await wallet.request({ method: 'eth_chainId' })) !== BigInt(chainId)) {
    try {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: expected }] });
    } catch (error) {
      if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw error;
      await wallet.request({ method: 'wallet_addEthereumChain', params: [{
        chainId: expected, chainName: local ? 'Ganache CertiChain' : 'Ethereum Sepolia',
        rpcUrls: [rpcUrl], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        ...(local ? {} : { blockExplorerUrls: [explorer] }),
      }] });
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: expected }] });
    }
  }
  if (alreadyConnected) {
    await wallet.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
  } else {
    await wallet.request({ method: 'eth_requestAccounts' });
  }
  await refreshWallet();
  if (!signer) throw new Error('Sélectionnez un compte sur le réseau de la démonstration.');
  notice('wallet-status', `Portefeuille connecté · ${signer.address}`, 'success');
});

listen('demo-account', 'wallet-status', () => {
  const value = $('demo-account').value;
  setSigner(demoSigners.get(value) ?? null);
  if (signer) notice('wallet-status', `Compte de démonstration · ${signer.address}`, 'success');
});

function savePdf(bytes, digest) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `certificat-${digest.slice(2, 14)}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function shareUrl(digest) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('certificat', digest);
  if (registry) url.searchParams.set('registre', registry.target);
  url.searchParams.set('reseau', String(chainId));
  return url.href;
}

function explorerLink(hash) {
  const link = document.createElement('a');
  link.href = `${explorer}/tx/${hash}`;
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = hash;
  return local ? hash : link;
}

async function write(method, args, status, currentSigner) {
  if (signer !== currentSigner) throw new Error('Le portefeuille actif a changé. Relancez l’opération.');
  notice(status, local ? 'Envoi de la transaction locale…' : 'Confirmez la transaction dans MetaMask…');
  const transaction = await getRegistry().connect(currentSigner)[method](...args);
  notice(status, `Transaction envoyée · ${transaction.hash}`);
  const receipt = await transaction.wait();
  notice(status, `Transaction confirmée · bloc ${receipt.blockNumber} · ${transaction.hash}`, 'success');
  return transaction.hash;
}

function clearDraft() {
  draft = null;
  $('cid').value = '';
  $('download-draft').disabled = true;
  keyValue('draft-details', []);
  notice('issue-status');
}

function prepareDraft(bytes, student) {
  clearDraft();
  draft = { bytes, student, digest: pdfDigest(bytes) };
  $('download-draft').disabled = false;
  keyValue('draft-details', [['Keccak-256', draft.digest], ['Destinataire', student]]);
}

for (const id of ['recipient-name', 'award', 'issued-date', 'recipient']) {
  $(id).addEventListener('input', clearDraft);
}

listen('generate', 'draft-status', async () => {
  const currentSigner = getSigner();
  const student = address('recipient');
  const fields = { student: $('recipient-name').value, award: $('award').value, date: $('issued-date').value };
  const issuer = await getRegistry().issuers(currentSigner.address);
  if (!issuer.active) throw new Error('Ce portefeuille ne dispose pas d’une habilitation d’émission.');
  const bytes = await makeCertificate({ institution: issuer.name, ...fields });
  if (signer !== currentSigner || student !== address('recipient')
      || fields.student !== $('recipient-name').value || fields.award !== $('award').value || fields.date !== $('issued-date').value) {
    throw new Error('Le formulaire a changé. Générez de nouveau le PDF.');
  }
  prepareDraft(bytes, student);
  notice('draft-status', 'PDF généré. Son empreinte est prête pour la publication.', 'success');
});

listen('issuer-file', 'draft-status', async () => {
  const student = address('recipient');
  const bytes = await readPdf($('issuer-file').files[0]);
  if (student !== address('recipient')) throw new Error('Le destinataire a changé. Importez de nouveau le PDF.');
  prepareDraft(bytes, student);
  notice('draft-status', 'PDF importé et empreinte calculée.', 'success');
});

$('download-draft').addEventListener('click', () => savePdf(draft.bytes, draft.digest));

listen('pin', 'issue-status', async () => {
  if (!draft) throw new Error('Générez ou importez un PDF.');
  const selected = draft;
  const cid = await uploadPdf(selected.bytes, $('signed-url').value.trim(), local ? gateway : null);
  $('signed-url').value = '';
  if (draft !== selected) throw new Error('Le fichier a changé pendant l’envoi.');
  $('cid').value = cid;
  notice('issue-status', `PDF stocké sur IPFS · ${cid}`, 'success');
});

listen('issue', 'issue-status', async () => {
  const currentSigner = getSigner();
  if (!draft) throw new Error('Générez ou importez le PDF à délivrer.');
  const selected = draft;
  const cid = canonicalCid($('cid').value);
  notice('issue-status', 'Contrôle de la copie IPFS…');
  await fetchPdf(gateway, cid, selected.digest);
  if (draft !== selected || canonicalCid($('cid').value) !== cid) throw new Error('Les données ont changé. Relancez la publication.');
  const hash = await write('issueCertificate', [selected.digest, cid, selected.student], 'issue-status', currentSigner);
  $('revoke-digest').value = selected.digest;
  $('verify-digest').value = selected.digest;
  keyValue('draft-details', [
    ['CID', cid], ['Keccak-256', selected.digest], ['Destinataire', selected.student], ['Transaction', explorerLink(hash)],
  ]);
});

listen('revoke', 'revoke-status', async () => {
  const hash = digestOf('revoke-digest');
  await write('revokeCertificate', [hash, Number($('revoke-reason').value)], 'revoke-status', getSigner());
  if (result?.digest === hash) await showVerification(hash);
});

for (const id of ['enable', 'disable']) {
  listen(id, 'admin-status', async () => {
    const currentSigner = getSigner();
    const institution = address('admin-issuer');
    const name = $('admin-name').value.trim() || (await getRegistry().issuers(institution)).name;
    if (!name) throw new Error('Indiquez le nom de l’établissement.');
    await write('setIssuer', [institution, name, id === 'enable'], 'admin-status', currentSigner);
  });
}

function date(timestamp) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(Number(timestamp) * 1000);
}

function clearVerification() {
  verificationRequest++;
  result = null;
  $('verify-empty').hidden = false;
  $('verify-download').hidden = true;
  keyValue('verify-details', []);
  notice('verify-status');
  notice('download-status');
}

async function showVerification(digest, fromFile = false) {
  clearVerification();
  const request = verificationRequest;
  const [state, record] = await getRegistry().getCertificate(digest);
  if (request !== verificationRequest) return;
  $('verify-digest').value = digest;
  $('verify-empty').hidden = true;
  if (state === 0n) {
    notice('verify-status', 'Empreinte absente du registre.', 'error');
    keyValue('verify-details', [['Keccak-256', digest]]);
    return;
  }
  result = { digest, cid: record.cid };
  $('verify-download').hidden = false;
  const fields = [
    ['Keccak-256', digest], ['Établissement', record.issuerName], ['Émetteur', record.issuer],
    ['Étudiant', record.student], ['Délivré le', date(record.issuedAt)], ['CID IPFS', record.cid],
  ];
  if (state === 2n) fields.push(['Révoqué le', date(record.revokedAt)], ['Motif', reasons[Number(record.reason)]]);
  keyValue('verify-details', fields);
  const detail = fromFile ? ' · l’empreinte de ce PDF correspond à celle du registre.' : ' · état de l’empreinte recherchée.';
  notice('verify-status', statuses[Number(state)] + detail, state === 1n ? 'success' : 'error');
}

for (const id of ['verify-file', 'verify-digest']) {
  $(id).addEventListener(id === 'verify-file' ? 'change' : 'input', clearVerification);
}

listen('verify-pdf', 'verify-status', async () => {
  clearVerification();
  const request = verificationRequest;
  const bytes = await readPdf($('verify-file').files[0]);
  if (request !== verificationRequest) return;
  await showVerification(pdfDigest(bytes), true);
});

listen('verify-hash', 'verify-status', async () => {
  const digest = digestOf('verify-digest');
  await showVerification(digest);
});

listen('verify-download', 'download-status', async () => {
  if (!result) throw new Error('Vérifiez d’abord un certificat.');
  const selected = result;
  const bytes = await fetchPdf(gateway, selected.cid, selected.digest);
  if (result !== selected) throw new Error('Le résultat de vérification a changé.');
  savePdf(bytes, selected.digest);
  notice('download-status', 'Copie IPFS téléchargée et empreinte confirmée.', 'success');
});

function clearStudent() {
  studentRequest++;
  studentPage = null;
  $('student-results').replaceChildren();
  $('student-more').hidden = true;
}

$('student-address').addEventListener('input', clearStudent);

listen('my-address', 'student-status', async () => {
  $('student-address').value = getSigner().address;
  clearStudent();
  await loadStudent(0);
});

async function loadStudent(offset) {
  const request = ++studentRequest;
  const student = address('student-address');
  const contract = getRegistry();
  const [hashes, total] = await contract.getStudentCertificates(student, offset, 8);
  const records = await Promise.all(hashes.map(hash => contract.getCertificate(hash)));
  if (request !== studentRequest) return;
  records.forEach(([state, record], index) => {
    const digest = hashes[index];
    const card = document.createElement('div');
    card.className = 'student-record';
    const title = document.createElement('h3');
    title.textContent = `${record.issuerName} · ${statuses[Number(state)]}`;
    const info = document.createElement('p');
    info.className = 'secondary';
    info.textContent = `${date(record.issuedAt)} · ${digest}`;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const link = document.createElement('a');
    link.href = shareUrl(digest);
    link.textContent = 'Ouvrir le lien de vérification';
    const copy = document.createElement('button');
    copy.textContent = 'Copier le lien';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        notice('student-status', 'Lien de vérification copié.', 'success');
      } catch {
        notice('student-status', 'Ouvrez le lien de vérification pour le partager depuis la barre d’adresse.');
      }
    });
    const download = document.createElement('button');
    download.textContent = 'Télécharger le PDF';
    download.addEventListener('click', async () => {
      download.disabled = true;
      try {
        savePdf(await fetchPdf(gateway, record.cid, digest), digest);
        notice('student-status', 'Copie IPFS téléchargée et empreinte confirmée.', 'success');
      } catch (error) {
        notice('student-status', explain(error), 'error');
      } finally {
        download.disabled = false;
      }
    });
    actions.append(link, copy, download);
    card.append(title, info, actions);
    $('student-results').append(card);
  });
  studentPage = offset + records.length;
  $('student-more').hidden = BigInt(studentPage) >= total;
  notice('student-status', total === 0n ? 'Aucun certificat pour cette adresse.' : `${studentPage} sur ${total} certificat(s).`);
}

listen('student-load', 'student-status', async () => {
  clearStudent();
  await loadStudent(0);
});
listen('student-more', 'student-status', async () => {
  if (studentPage !== null) await loadStudent(studentPage);
});

for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => choose(button.dataset.view));
}

async function start() {
  $('issued-date').value = new Date().toISOString().slice(0, 10);
  $('network').textContent = local ? 'Ganache local' : 'Ethereum Sepolia';
  $('signed-field').hidden = local;
  const deployment = local ? { address: import.meta.env.VITE_LOCAL_CONTRACT, chainId }
    : await (await fetch(new URL(import.meta.env.BASE_URL + 'deployment.json', location.href))).json();
  if (deployment.address && deployment.chainId === chainId) {
    registry = new Contract(getAddress(deployment.address), abi, provider);
  } else {
    notice('wallet-status', 'Registre à configurer pour ce réseau.');
  }
  if (local) {
    $('demo-control').hidden = false;
    const labels = ['Établissement', 'Étudiant', 'Recruteur'];
    $('demo-account').add(new Option('Sélectionner', ''));
    (await provider.listAccounts()).slice(0, 3).forEach((account, index) => {
      demoSigners.set(account.address, account);
      $('demo-account').add(new Option(labels[index], account.address));
    });
  }
  const search = new URLSearchParams(location.search);
  const digest = search.get('certificat');
  if (digest) {
    $('verify-digest').value = digest;
    if (search.get('reseau') !== String(chainId)
        || search.get('registre')?.toLowerCase() !== registry?.target.toLowerCase()) {
      notice('verify-status', 'Lien associé à un autre réseau ou registre.', 'error');
    } else {
      await showVerification(digestOf('verify-digest'));
    }
  }
}

start().catch(error => notice('wallet-status', explain(error), 'error'));
