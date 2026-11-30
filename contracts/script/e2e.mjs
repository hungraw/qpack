// Live run through the deployed relay, doing what the page does: fund a packet, set it up, grab twice,
// then wait for the relay's cron to sweep it. Usage: node script/e2e.mjs [relay url]
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, formatEther, keccak256, parseSignature } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { authorizeEvmDelegationMsg, fetchEvmDelegationConsent, fetchEvmWindow } from '@qorechain/sdk';
import { account, pub, sendQor, sendCosmos, registerKey, openWindow, sleep, REST } from './chain.mjs';

const RELAY = process.argv[2] ?? 'https://qpack-relay.linkdrop-raw.workers.dev';
const dep = JSON.parse(readFileSync(new URL('../deployments/testnet.json', import.meta.url)));
const potAbi = JSON.parse(readFileSync(new URL('../out/Pot.sol/Pot.json', import.meta.url))).abi;
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
const bigJson = (o) => JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v.toString() : v));

async function relay(path, body) {
  const res = await fetch(`${RELAY}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: bigJson(body) });
  const out = await res.json();
  if (!res.ok) throw new Error(`${path}: ${out.error}`);
  await pub.waitForTransactionReceipt({ hash: out.hash });
  log(path, out.hash);
  return out.hash;
}

const sender = await account('test-account');
const packet = await account(`qpack-e2e-${Date.now()}`, { create: true });
const signer = privateKeyToAccount(packet.privateKey);
const gift = 1;
log('packet', packet.evm);

log('fund (the QoreX step)', await sendQor(sender, packet, gift));
await sleep(3000);
await relay('fees', { packet: packet.evm });
log('register key', await registerKey(packet));
await sleep(3000);
log('consent', await sendCosmos(packet, [authorizeEvmDelegationMsg({ sender: packet.cosmos, delegate: dep.packetCode, blocks: 300 })]));
await sleep(3000);
const consent = await fetchEvmDelegationConsent({ rest: REST, address: packet.cosmos });
await relay('install', { authorization: await signer.signAuthorization({ contractAddress: dep.packetCode, chainId: 9800, nonce: Number(consent.nonce) }) });

const seconds = 120;
log('window', (await openWindow(packet, { blocks: Math.ceil((seconds + 300) / 1.4), maxTxs: 1000, maxQor: gift + 1 })).hash);
const deadline = BigInt(Math.floor(Date.now() / 1000) + seconds);
const lock = '0x0000000000000000000000000000000000000000';
const note = 'e2e packet';
const h = keccak256(encodeAbiParameters(
  [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'bytes32' }],
  ['qpack/drop', 9800n, dep.pot, packet.evm, deadline, lock, keccak256(new TextEncoder().encode(note))],
));
const { v, r, s } = parseSignature(await signer.sign({ hash: h }));
await relay('register', { packet: packet.evm, deadline: String(deadline), lock, note, v: Number(v), r, s });
log(`sealed with ${formatEther(await pub.getBalance({ address: packet.evm }))} QOR; key no longer used`);

const grabbers = [privateKeyToAccount(generatePrivateKey()).address, privateKeyToAccount(generatePrivateKey()).address];
for (const grabber of grabbers) {
  const hash = await relay('grab', { packet: packet.evm, grabber });
  const block = (await pub.getTransactionReceipt({ hash })).blockNumber;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const ev = await pub.getContractEvents({ address: dep.pot, abi: potAbi, eventName: 'Paid', args: { grabber }, fromBlock: block });
    if (ev.length) {
      log(`paid ${formatEther(ev[0].args.amount)} (won ${formatEther(ev[0].args.won)}) about ${i * 2 + 2}s after the grab`);
      break;
    }
  }
}
try {
  await relay('grab', { packet: packet.evm, grabber: grabbers[0] });
} catch (e) {
  log('expected refusal:', e.message);
}
log('packet window', bigJson(await fetchEvmWindow({ rest: REST, address: packet.cosmos })));

log('waiting for the cron sweep after the deadline');
while ((await pub.getBalance({ address: packet.evm })) > 0n && Date.now() - t0 < 10 * 60_000) await sleep(10_000);
log('packet balance', formatEther(await pub.getBalance({ address: packet.evm })), 'pot', formatEther(await pub.getBalance({ address: dep.pot })));
