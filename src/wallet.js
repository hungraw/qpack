// The in-browser wallet: a 24-word phrase kept in this browser, hybrid-signed native txs, and EVM reads.
import { createPublicClient, defineChain, formatEther, hexToBytes, http, isAddress } from 'viem';

// The SDK is big and only needed to sign, so it loads after the tree.
const sdk = () => import('@qorechain/sdk');

export const RELAY = import.meta.env.VITE_RELAY;
// The chain's REST API sends no CORS headers: the dev server proxies it, the relay does in production.
export const REST = import.meta.env.DEV ? '/lcd' : `${RELAY}/lcd`;
export const CHAIN_ID = 'qorechain-diana';
const chain = defineChain({ id: 9800, name: 'QoreChain testnet', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: ['https://evm-testnet.qore.host'] } } });
export const pub = createPublicClient({ chain, transport: http(undefined, { batch: true }) });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Native fees are 0.13 uqor per unit of gas.
const FEE = 0.13;
export const feeOf = (gas) => (gas * FEE) / 1e6;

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
  const { fetchPqcStatus, signProofOfPossession, buildRegisterPqcKeyMsg } = await sdk();
  if ((await fetchPqcStatus({ rest: REST, address: a.cosmos })).registered) return null;
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: a.cosmos, keypair: a.pqc });
  const m = buildRegisterPqcKeyMsg(a.cosmos, { pqcKeypair: a.pqc, ecdsaPubkey: hexToBytes(a.publicKey), proofOfPossession });
  return sendNative(a, [m], { signMode: 'classical' });
}

export const sendQor = async (from, to, qor) =>
  sendNative(from, [(await sdk()).msg.bank.send({ fromAddress: from.cosmos, toAddress: to, amount: [{ denom: 'uqor', amount: String(Math.round(qor * 1e6)) }] })], { gas: 400_000 });

/** Accepts a 0x or qor1 address and gives the native one. */
export const nativeAddress = async (s) => (isAddress(s) ? (await sdk()).hexToBech32(s, 'qor') : /^qor1[02-9ac-hj-np-z]{38}$/.test(s) ? s : null);

export const balanceOf = async (evm) => Number(formatEther(await pub.getBalance({ address: evm })));

/** This browser's wallet, made on first visit. */
export async function myWallet() {
  const { generateMnemonic, deriveUnifiedAccount } = await sdk();
  let words = null;
  try { words = localStorage.getItem('qp-words'); } catch {}
  if (!words) {
    words = generateMnemonic(256);
    try { localStorage.setItem('qp-words', words); } catch {}
  }
  return deriveUnifiedAccount(words);
}
