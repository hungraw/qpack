// Sealing a packet: a fresh wallet is funded, gets its post-quantum key, delegates to the Packet code (EIP-7702),
// opens its own EVM window until the deadline, and registers with the Pot. Then its key is thrown away.
// Each step checks the chain first, so a sealing cut short (a closed tab) picks up where it stopped.
import {
  authorizeEvmDelegationMsg, deriveUnifiedAccount, fetchEvmDelegationConsent, fetchEvmWindow, generateMnemonic, openEvmWindowMsg,
} from '@qorechain/sdk';
import { createPublicClient, encodeAbiParameters, http, keccak256, parseAbi, parseSignature, toBytes, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import dep from '../contracts/deployments/testnet.json';
import { RPC, REST, SEND_GAS, sendNative, sendQor, ensureKey, isKeyed, balanceOf, sleep } from './wallet.js';
import { POT, relay, answerKey } from './pot.js';

const pub = createPublicClient({ transport: http(RPC) });
const hashOf = (types, values) => keccak256(encodeAbiParameters(types.map((type) => ({ type })), values));

const POT_ABI = parseAbi(['function packets(address) view returns (uint64 deadline, address lock)', 'function voucher(address) view returns (uint256)']);
// The Pot refuses a deadline more than 6 h 5 min away; the window must also outlast it by the sweep delay.
const MAX_BLOCKS = 17_280;

const load = () => { try { return JSON.parse(localStorage.getItem('qp-seal') ?? '[]'); } catch { return []; } };
const save = (list) => { try { localStorage.setItem('qp-seal', JSON.stringify(list)); } catch {} };
export const unsealed = load;

/** Starts a packet: keeps its words in this browser until it is sealed, so a closed tab loses nothing. */
export function newPacket({ gift, seconds, note, kind, question, answer, sender }) {
  const rec = { words: generateMnemonic(256), gift, seconds, note, kind, question, answer, sender };
  save([...load(), rec]);
  return rec;
}

/** Runs (or resumes) every step; onStep(k, address) reports progress from 1 to 6. Returns the packet's 0x address. */
export async function seal(rec, me, onStep) {
  const pk = await deriveUnifiedAccount(rec.words);
  const key = privateKeyToAccount(pk.privateKey);
  const step = (k) => onStep(k, pk.evm);
  const read = (fn) => pub.readContract({ address: POT, abi: POT_ABI, functionName: fn, args: [fn === 'voucher' ? me.evm : pk.evm] });
  const [code, [deadline]] = await Promise.all([pub.getCode({ address: pk.evm }), read('packets')]);
  if (deadline > 0n) return finish(rec, pk.evm);

  step(1);
  if (!code && (await balanceOf(pk.evm)) < rec.gift * 0.99) {
    await ensureKey(me);
    await sendQor(me, pk.cosmos, rec.gift);
  }
  step(2);
  if (!code) {
    await relay('fees', { packet: pk.evm }).catch((e) => { if (!/already/.test(e.message)) throw e; });
    // Once the key is registered the fees have landed and part is spent, so a resumed sealing skips the wait.
    if (!(await isKeyed(pk))) await waitFor(async () => (await balanceOf(pk.evm)) > rec.gift + 0.2);
  }
  step(3);
  await ensureKey(pk);
  step(4);
  if (!code) {
    await sendNative(pk, [authorizeEvmDelegationMsg({ sender: pk.cosmos, delegate: dep.packetCode, blocks: 300 })]);
    const consent = await fetchEvmDelegationConsent({ rest: REST, address: pk.cosmos });
    await relay('install', { authorization: await key.signAuthorization({ contractAddress: dep.packetCode, chainId: 9800, nonce: Number(consent.nonce) }) });
    await waitFor(async () => !!(await pub.getCode({ address: pk.evm })));
  }
  // A grabber's voucher from an earlier lucky grab tops this packet up before it opens. The chain only honours a
  // post-quantum-keyed account's ECDSA signature while that account has an EVM window open, so the holder opens a
  // short one first; worth it only when the voucher beats its fee.
  if ((await read('voucher')) > 60_000_000_000_000_000n) {
    const win = await fetchEvmWindow({ rest: REST, address: me.cosmos }).catch(() => null);
    if (!(win?.live ?? win?.window?.live)) await sendNative(me, [openEvmWindowMsg({ sender: me.cosmos, blocks: 300, maxTxs: 1, maxValue: '1' })], { gas: SEND_GAS }).catch(() => {});
    const { v, r, s } = parseSignature(await privateKeyToAccount(me.privateKey).sign({ hash: hashOf(['string', 'uint256', 'address', 'address'], ['qpack/sponsor', 9800n, POT, pk.evm]) }));
    await relay('sponsor', { packet: pk.evm, holder: me.evm, v: Number(v), r, s }).catch(() => {});
  }
  step(5);
  const win = await fetchEvmWindow({ rest: REST, address: pk.cosmos }).catch(() => null);
  if (!(win?.live ?? win?.window?.live)) {
    // Blocks come about every 1.4 s; counting them at 1.3 s keeps the window open past the deadline and the sweep.
    const blocks = Math.min(MAX_BLOCKS, Math.ceil((rec.seconds + 600) / 1.3));
    const value = Math.ceil(((await balanceOf(pk.evm)) + 1) * 1e6);
    await sendNative(pk, [openEvmWindowMsg({ sender: pk.cosmos, blocks, maxTxs: 1000, maxValue: String(value) })]);
  }
  step(6);
  const end = BigInt(Math.floor(Date.now() / 1000) + rec.seconds);
  const lock = rec.answer ? (await answerKey(pk.evm, rec.answer)).address : zeroAddress;
  const note = JSON.stringify({ n: rec.note, q: rec.question || undefined, k: rec.kind || undefined, f: rec.sender });
  const h = hashOf(['string', 'uint256', 'address', 'address', 'uint64', 'address', 'bytes32'], ['qpack/drop', 9800n, POT, pk.evm, end, lock, keccak256(toBytes(note))]);
  const { v, r, s } = parseSignature(await key.sign({ hash: h }));
  const tx = await relay('register', { packet: pk.evm, deadline: String(end), lock, note, v: Number(v), r, s });
  await pub.waitForTransactionReceipt({ hash: tx });
  return finish(rec, pk.evm);
}

function finish(rec, addr) {
  save(load().filter((x) => x.words !== rec.words));
  return addr;
}

async function waitFor(check) {
  for (let i = 0; i < 20; i++) {
    if (await check()) return;
    await sleep(1500);
  }
  throw new Error('the chain did not catch up in time');
}
