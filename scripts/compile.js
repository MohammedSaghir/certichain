import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import solc from 'solc';

export async function compile() {
  const name = 'CertiChain.sol';
  const content = await readFile(new URL('../contracts/' + name, import.meta.url), 'utf8');
  const result = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { [name]: { content } },
    settings: {
      evmVersion: 'shanghai',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  })));
  if (result.errors?.some(error => error.severity === 'error')) {
    throw new Error(result.errors.map(error => error.formattedMessage).join('\n'));
  }
  const { abi, evm } = result.contracts[name].CertiChain;
  return { abi, bytecode: '0x' + evm.bytecode.object };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { abi, bytecode } = await compile();
  await writeFile(new URL('../src/abi.json', import.meta.url), JSON.stringify(abi, null, 2) + '\n');
  console.log(`CertiChain compilé · ${solc.version()} · ${(bytecode.length - 2) / 2} octets`);
}
