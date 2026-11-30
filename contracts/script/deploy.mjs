// Creates the relay account if needed (funded from the test account), then deploys Pot. Usage: node script/deploy.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { formatEther } from 'viem';
import { account, pub, walletFor, sendQor, registerKey, openWindow, sleep, QTUMD } from './chain.mjs';

const relay = await account('qpack-relay', { create: true });
console.log('relay', relay.evm, relay.cosmos);
if ((await pub.getBalance({ address: relay.evm })) === 0n) {
  console.log('fund', await sendQor(await account('test-account'), relay, 20));
  await sleep(3000);
}
const key = await registerKey(relay);
if (key) console.log('register key', key), await sleep(3000);
console.log('window', (await openWindow(relay, { blocks: 2000, maxTxs: 20, maxQor: 2 })).hash);

const artifact = JSON.parse(readFileSync(new URL('../out/Pot.sol/Pot.json', import.meta.url)));
const hash = await walletFor(relay).deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args: [QTUMD], gas: 3_000_000n });
const receipt = await pub.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`deploy reverted ${hash}`);
const pot = receipt.contractAddress;
const packetCode = await pub.readContract({ address: pot, abi: artifact.abi, functionName: 'packetCode' });
console.log('Pot', pot, 'Packet', packetCode, 'tx', hash, 'relay balance', formatEther(await pub.getBalance({ address: relay.evm })));

mkdirSync(new URL('../deployments', import.meta.url), { recursive: true });
writeFileSync(
  new URL('../deployments/testnet.json', import.meta.url),
  JSON.stringify({ chainId: 9800, qtumd: QTUMD, pot, packetCode, relay: relay.evm, tx: hash, block: Number(receipt.blockNumber) }, null, 2) + '\n',
);
