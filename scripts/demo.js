import { once } from 'node:events';
import ganache from 'ganache';
import { ContractFactory, JsonRpcProvider } from 'ethers';
import { createServer } from 'vite';
import { compile } from './compile.js';
import { createLocalIpfs } from './local-ipfs.js';

const host = '127.0.0.1';
const chain = ganache.server({ chain: { chainId: 1337 }, logging: { quiet: true }, wallet: { deterministic: true } });
const ipfs = createLocalIpfs();
let frontend;
let provider;

async function close() {
  provider?.destroy();
  await Promise.allSettled([
    frontend?.close(),
    chain.close(),
    new Promise(resolve => ipfs.close(resolve)),
  ]);
}

try {
  await chain.listen(18545, host);
  ipfs.listen(18887, host);
  await once(ipfs, 'listening');
  const rpc = `http://${host}:18545`;
  provider = new JsonRpcProvider(rpc, 1337);
  const { abi, bytecode } = await compile();
  const signer = await provider.getSigner(0);
  const registry = await new ContractFactory(abi, bytecode, signer).deploy('Institut CertiChain — Démonstration');
  await registry.waitForDeployment();
  frontend = await createServer({
    server: { host, port: 4184, strictPort: true },
    define: {
      'import.meta.env.VITE_LOCAL_CONTRACT': JSON.stringify(await registry.getAddress()),
      'import.meta.env.VITE_LOCAL_RPC': JSON.stringify(rpc),
      'import.meta.env.VITE_LOCAL_GATEWAY': JSON.stringify(`http://${host}:18887/ipfs`),
    },
  });
  await frontend.listen();
  console.log('CertiChain local · http://127.0.0.1:4184/');
  console.log(`Contrat local · ${await registry.getAddress()}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close());
} catch (error) {
  console.error(error.message);
  await close();
  process.exitCode = 1;
}
