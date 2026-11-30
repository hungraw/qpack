// Testnet helpers for scripts: accounts from env files kept outside the repo, hybrid Cosmos txs, EVM windows.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { StargateClient } from '@cosmjs/stargate';
import {
  EthNativeSigner, deriveUnifiedAccount, generateMnemonic, msg, openEvmWindowMsg, fetchEvmWindow,
  fetchPqcStatus, buildRegisterPqcKeyMsg, signProofOfPossession,
} from '@qorechain/sdk';
import { createPublicClient, createWalletClient, defineChain, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const RPC = 'https://evm-testnet.qore.host';
export const REST = 'https://api-testnet.qore.host';
export const COMET = 'https://rpc-testnet.qore.host';
export const CHAIN_ID = 'qorechain-diana';
export const QTUMD = '0xb6EAFf4a525E711Cb90bf9DD57c389390a748386';
// The EVM RPC refuses some default client User-Agents.
const transport = http(RPC, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } });
export const chain = defineChain({ id: 9800, name: 'QoreChain testnet', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
export const pub = createPublicClient({ chain, transport });
export const walletFor = (account) => createWalletClient({ account: privateKeyToAccount(account.privateKey), chain, transport });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/// Loads (or creates) a mnemonic file. Files live in the parent folder, outside the repo.
export async function account(name, { create = false } = {}) {
  const file = new URL(`../../../${name}.env`, import.meta.url);
  if (!existsSync(file)) {
    if (!create) throw new Error(`missing ${file.pathname}`);
    writeFileSync(file, `MNEMONIC="${generateMnemonic()}"\n`, { mode: 0o600 });
  }
  return deriveUnifiedAccount(readFileSync(file, 'utf8').match(/MNEMONIC="(.+)"/)[1]);
}

export async function sendCosmos(from, messages, { signMode = 'hybrid', gas = 600_000 } = {}) {
  const info = await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${from.cosmos}`)).json();
  const res = await new EthNativeSigner(from, { rest: REST, signMode }).signAndBroadcast(await StargateClient.connect(COMET), {
    chainId: CHAIN_ID,
    accountNumber: BigInt(info.account.account_number),
    sequence: BigInt(info.account.sequence),
    fee: { amount: [{ denom: 'uqor', amount: String(Math.ceil(gas * 0.13)) }], gas: String(gas) },
    messages,
  });
  if (res.code !== 0) throw new Error(`refused: code ${res.code} ${res.rawLog}`);
  return res.transactionHash;
}

export const sendQor = (from, to, qor) =>
  sendCosmos(from, [msg.bank.send({ fromAddress: from.cosmos, toAddress: to.cosmos, amount: [{ denom: 'uqor', amount: String(Math.round(qor * 1e6)) }] })], { gas: 400_000 });

export async function registerKey(a) {
  if ((await fetchPqcStatus({ rest: REST, address: a.cosmos })).registered) return null;
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: a.cosmos, keypair: a.pqc });
  const ecdsaPubkey = Buffer.from(a.publicKey.replace(/^0x/, ''), 'hex');
  return sendCosmos(a, [buildRegisterPqcKeyMsg(a.cosmos, { pqcKeypair: a.pqc, ecdsaPubkey, proofOfPossession })], { signMode: 'classical', gas: 400_000 });
}

export async function openWindow(a, { blocks, maxTxs, maxQor, targets = [] }) {
  const hash = await sendCosmos(a, [openEvmWindowMsg({ sender: a.cosmos, blocks, maxTxs, maxValue: String(Math.round(maxQor * 1e6)), ...(targets.length ? { allowedTargets: targets } : {}) })]);
  await sleep(3000);
  return { hash, window: await fetchEvmWindow({ rest: REST, address: a.cosmos }) };
}
