// The in-browser wallet: a 24-word phrase kept in this browser, hybrid-signed native txs, and EVM reads.
import { keccak_256 } from '@noble/hashes/sha3';

// The SDK is big and only needed to sign, so it loads after the tree.
const sdk = () => import('@qorechain/sdk');

export const RELAY = import.meta.env.VITE_RELAY;
// The chain's REST API sends no CORS headers: the dev server proxies it, the relay does in production.
export const REST = import.meta.env.DEV ? '/lcd' : `${RELAY}/lcd`;
export const CHAIN_ID = 'qorechain-diana';
export const RPC = 'https://evm-testnet.qore.host';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reads go straight to JSON-RPC, batched per tick, so viem only loads with the signing code.
let queue = [];
export const rpc = (method, params = []) => new Promise((res, rej) => {
  if (!queue.length) setTimeout(flush);
  queue.push({ method, params, res, rej });
});
async function flush() {
  const q = queue;
  queue = [];
  const out = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(q.map(({ method, params }, id) => ({ jsonrpc: '2.0', id, method, params }))) })
    .then((r) => r.json()).catch((e) => e);
  const by = Array.isArray(out) ? new Map(out.map((r) => [r.id, r])) : new Map();
  q.forEach((x, id) => { const r = by.get(id); r && !r.error ? x.res(r.result) : x.rej(new Error(r?.error?.message ?? out?.message ?? 'RPC failed')); });
}
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const keccak = (s) => `0x${hex(keccak_256(s))}`;
export const checksum = (a) => {
  const h = a.slice(-40).toLowerCase(), k = keccak_256(h);
  return `0x${[...h].map((c, i) => ((k[i >> 1] >> (i & 1 ? 0 : 4)) & 15) > 7 ? c.toUpperCase() : c).join('')}`;
};
export const wei = (x) => Number(BigInt(x)) / 1e18;
// Native fees are 0.13 uqor per unit of gas.
const FEE = 0.13;
export const feeOf = (gas) => (gas * FEE) / 1e6;
// A hybrid send or window uses about 190k gas, and the fee is charged on the limit, not on what is used.
export const SEND_GAS = 250_000;
export const KEY_GAS = 400_000;

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const rest = async (path) => {
  const res = await fetch(`${REST}${path}`);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
};

// Broadcasts through REST and waits until the tx is in a block, so the next tx sees the new sequence.
const broadcaster = {
  async broadcastTx(tx) {
    const res = await fetch(`${REST}/cosmos/tx/v1beta1/txs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx_bytes: b64(tx), mode: 'BROADCAST_MODE_SYNC' }) });
    const r = (await res.json()).tx_response;
    if (!r || r.code !== 0) return { code: r?.code ?? 1, transactionHash: r?.txhash ?? '', rawLog: r?.raw_log ?? 'broadcast failed' };
    for (let i = 0; i < 30; i++) {
      await sleep(1500);
      const q = await fetch(`${REST}/cosmos/tx/v1beta1/txs/${r.txhash}`);
      if (!q.ok) continue;
      const t = (await q.json()).tx_response;
      return { code: t.code, transactionHash: r.txhash, height: Number(t.height), rawLog: t.raw_log };
    }
    throw new Error('the transaction did not land in time');
  },
};

/** A hybrid (secp256k1 plus ML-DSA-87) native tx; classical only for the key registration itself. */
export async function sendNative(a, messages, { gas = 400_000, signMode = 'hybrid' } = {}) {
  const [{ account }, { EthNativeSigner }] = await Promise.all([rest(`/cosmos/auth/v1beta1/accounts/${a.cosmos}`), sdk()]);
  const out = await new EthNativeSigner(a, { rest: REST, signMode }).signAndBroadcast(broadcaster, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(account.account_number),
    sequence: BigInt(account.sequence),
    fee: { amount: [{ denom: 'uqor', amount: String(Math.ceil(gas * FEE)) }], gas: String(gas) },
    messages,
  });
  if (out.code !== 0) throw new Error(`refused: ${out.rawLog}`);
  return out.transactionHash;
}

export const isKeyed = async (a) => (await (await sdk()).fetchPqcStatus({ rest: REST, address: a.cosmos })).registered;

/** Every account registers its ML-DSA key once, with a classical tx, before any hybrid one. */
export async function ensureKey(a) {
  const { signProofOfPossession, buildRegisterPqcKeyMsg } = await sdk();
  if (await isKeyed(a)) return null;
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: a.cosmos, keypair: a.pqc });
  const m = buildRegisterPqcKeyMsg(a.cosmos, { pqcKeypair: a.pqc, ecdsaPubkey: (await import('viem')).hexToBytes(a.publicKey), proofOfPossession });
  return sendNative(a, [m], { signMode: 'classical' });
}

export const sendQor = async (from, to, qor) =>
  sendNative(from, [(await sdk()).msg.bank.send({ fromAddress: from.cosmos, toAddress: to, amount: [{ denom: 'uqor', amount: String(Math.round(qor * 1e6)) }] })], { gas: SEND_GAS });

export const balanceOf = async (evm) => wei(await rpc('eth_getBalance', [evm, 'latest']));

/** This browser's wallet; with create, a new one is made if there is none. */
export async function myWallet(create) {
  const { generateMnemonic, deriveUnifiedAccount } = await sdk();
  let words = null;
  try { words = localStorage.getItem('qp-words'); } catch {}
  if (!words && !create) return null;
  if (!words) {
    words = generateMnemonic(256);
    try { localStorage.setItem('qp-words', words); } catch {}
  }
  return deriveUnifiedAccount(words);
}
