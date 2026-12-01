import { DurableObject } from 'cloudflare:workers';
import { bytesToHex, createPublicClient, defineChain, encodeAbiParameters, encodeFunctionData, getAddress, hexToBytes, http, isAddress, keccak256, parseAbi, parseEther, toBytes } from 'viem';
import { hashAuthorization, recoverAuthorizationAddress } from 'viem/utils';
import { privateKeyToAccount } from 'viem/accounts';
import {
  authorizeEvmDelegationMsg, buildRegisterPqcKeyMsg, fetchEvmDelegationConsent, fetchEvmWindow, fetchPqcStatus, hexToBech32, openEvmWindowMsg, proofOfPossessionSignBytes,
} from '@qorechain/sdk';
import { loadSigner } from './signer.js';
import { sendHybrid, windowStatus } from './hybrid.js';
import signerWasm from './signer.wasm';

const POT_ABI = parseAbi([
  'function register(address packet, uint64 deadline, address lock, string note, uint8 v, bytes32 r, bytes32 s)',
  'function grab(address packet, address grabber, uint8 v, bytes32 r, bytes32 s) payable returns (uint256)',
  'function sponsor(address packet, address holder, uint8 v, bytes32 r, bytes32 s)',
  'function packets(address) view returns (uint64 deadline, address lock)',
  'event Dropped(address indexed packet, uint64 deadline, address lock, string note)',
]);
const QTUMD_ABI = parseAbi(['function quote(uint32) view returns (uint256)']);
const PACKET_ABI = parseAbi(['function sweep()']);
// Enough for a packet's own setup: key registration, delegation consent and window (about 0.21 QOR).
const SETUP_FEES = parseEther('0.25');
const MIN_GIFT = parseEther('0.001');
const GAS = { fees: 30_000n, install: 120_000n, register: 200_000n, sponsor: 120_000n, grab: 400_000n, sweep: 80_000n };
const WINDOW = { blocks: 17_280, maxTxs: 1000, maxValue: '60000000' };
const WINDOW_LOW = { txs: 50, value: 5_000_000n, blocks: 300 };
const SWEEP_DELAY = 60;
const LOG_SPAN = 8000;
const LOGS = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The bot keeps eight packets open, 0.5 to 1 QOR each for 6 h, sealing one at a time, and stops short of the
// QOR the relay needs for grab fees.
const BOT = { count: 8, fees: parseEther('0.3'), seconds: 6 * 3600, lead: 15 * 60, low: parseEther('0.1'), reserve: parseEther('8') };
const BOT_NOTES = ['There are always a few open.', 'Fresh one, help yourself.', 'Another for the tree.', 'From the bot, with blossoms.', 'Take a bit, leave a bit.'];
const NO_LOCK = '0x0000000000000000000000000000000000000000';

const chainOf = (env) => defineChain({ id: 9800, name: 'QoreChain testnet', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [env.RPC_URL] } } });

/** The only sender, so the relay's nonces never clash. */
export class Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.account = privateKeyToAccount(env.RELAY_PRIVATE_KEY);
    this.client = createPublicClient({ chain: chainOf(env), transport: http(env.RPC_URL, { batch: true, fetchOptions: { headers: { 'User-Agent': 'qpack-relay' } } }) });
    this.queue = Promise.resolve();
    this.nonce = null;
  }

  /** The Pot's logs for one finished 8,000-block range, read from the chain once and kept: old blocks never change. */
  async logs(from) {
    const key = `logs:${from}`, hit = await this.ctx.storage.get(key);
    if (hit) return hit;
    const hx = (n) => `0x${n.toString(16)}`;
    const out = await (await fetch(this.env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json', 'User-Agent': 'qpack-relay' }, body: JSON.stringify([
      { jsonrpc: '2.0', id: 0, method: 'eth_blockNumber' },
      { jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ address: this.env.POT, fromBlock: hx(from), toBlock: hx(from + LOG_SPAN - 1) }] },
    ]) })).json();
    const [head, logs] = [0, 1].map((id) => out.find?.((r) => r.id === id)?.result);
    if (!head || !Array.isArray(logs) || Number(head) < from + LOG_SPAN + 10) throw new Error('range not finished');
    await this.ctx.storage.put(key, logs);
    return logs;
  }

  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async send(to, data, gas, value = 0n, extra = {}) {
    return this.serial(async () => {
      const [pending, gasPrice] = await Promise.all([this.client.getTransactionCount({ address: this.account.address, blockTag: 'pending' }), this.client.getGasPrice()]);
      if (this.nonce === null || this.nonce < pending) this.nonce = pending;
      const tx = { chainId: 9800, nonce: this.nonce, to, data, gas, value, ...extra };
      const raw = extra.authorizationList
        ? await this.account.signTransaction({ ...tx, type: 'eip7702', maxFeePerGas: gasPrice, maxPriorityFeePerGas: 0n })
        : await this.account.signTransaction({ ...tx, type: 'legacy', gasPrice });
      try {
        const hash = await this.client.request({ method: 'eth_sendRawTransaction', params: [raw] });
        this.nonce += 1;
        return hash;
      } catch (e) {
        this.nonce = null;
        throw e;
      }
    });
  }

  /** Simulate first, so a call that would revert costs nothing and the reason goes back to the page. */
  async call(to, data, gas, value = 0n) {
    await this.client.call({ account: this.account.address, to, data, value });
    return this.send(to, data, gas, value);
  }

  async fees(packet) {
    const [balance, code, info] = await Promise.all([
      this.client.getBalance({ address: packet }),
      this.client.getCode({ address: packet }),
      this.client.readContract({ address: this.env.POT, abi: POT_ABI, functionName: 'packets', args: [packet] }),
    ]);
    if (balance < MIN_GIFT) throw new Error('fund the packet first');
    if (code || info[0] !== 0n) throw new Error('packet already set up');
    if (await this.ctx.storage.get(`fees:${packet}`)) throw new Error('fees already sent');
    await this.ctx.storage.put(`fees:${packet}`, Date.now());
    // A send that never went out must not block the packet for good.
    return this.send(packet, '0x', GAS.fees, SETUP_FEES).catch(async (e) => { await this.ctx.storage.delete(`fees:${packet}`); throw e; });
  }

  async install(authorization) {
    if (getAddress(authorization.address) !== getAddress(this.env.PACKET_CODE)) throw new Error('not the packet code');
    const auth = { ...authorization, chainId: Number(authorization.chainId), nonce: Number(authorization.nonce), yParity: Number(authorization.yParity) };
    const packet = await recoverAuthorizationAddress({ authorization: auth });
    return this.send(packet, '0x', GAS.install, 0n, { authorizationList: [auth] });
  }

  async grab(packet, grabber, sig) {
    const fee = await this.client.readContract({ address: this.env.QTUMD, abi: QTUMD_ABI, functionName: 'quote', args: [200_000] });
    return this.call(this.env.POT, encodeFunctionData({ abi: POT_ABI, functionName: 'grab', args: [packet, grabber, ...sig] }), GAS.grab, fee);
  }

  /** Sweeps closed packets and keeps the relay's own window open. Runs from the cron. */
  async tick() {
    const from = BigInt((await this.ctx.storage.get('scanned')) ?? this.env.DEPLOY_BLOCK);
    const head = await this.client.getBlockNumber();
    for (let start = from; start <= head; start += 5000n) {
      const end = start + 4999n < head ? start + 4999n : head;
      const logs = await this.client.getContractEvents({ address: this.env.POT, abi: POT_ABI, eventName: 'Dropped', fromBlock: start, toBlock: end });
      for (const l of logs) await this.ctx.storage.put(`open:${l.args.packet}`, Number(l.args.deadline));
      await this.ctx.storage.put('scanned', String(end + 1n));
    }
    const now = Math.floor(Date.now() / 1000);
    for (const [k, deadline] of await this.ctx.storage.list({ prefix: 'open:' })) {
      if (now <= deadline + SWEEP_DELAY + 5) continue;
      const packet = k.slice(5);
      if ((await this.client.getBalance({ address: packet })) > 0n) {
        await this.call(packet, encodeFunctionData({ abi: PACKET_ABI, functionName: 'sweep' }), GAS.sweep).catch((e) => console.log('sweep', packet, e.shortMessage ?? e.message));
      }
      await this.ctx.storage.delete(k);
    }
    await this.renewWindow();
    await this.botStep().catch((e) => console.log('bot', e.shortMessage ?? e.message));
  }

  /** One step of sealing the bot's next packet per tick; each step checks the chain, so a failed one is simply retried. */
  async botStep() {
    const now = Math.floor(Date.now() / 1000);
    let open = (await this.ctx.storage.get('bot:open')) ?? [];
    if (!Array.isArray(open)) open = [open];
    const left = await Promise.all(open.map((o) => this.client.getBalance({ address: o.evm })));
    open = open.filter((o, i) => o.deadline - now > BOT.lead && left[i] > BOT.low);
    await this.ctx.storage.put('bot:open', open);
    let b = await this.ctx.storage.get('bot:next');
    if (!b && (open.length >= BOT.count || (await this.client.getBalance({ address: this.account.address })) < BOT.reserve)) return;
    if (!b) {
      const rand = () => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      const key = rand(), evm = privateKeyToAccount(key).address;
      b = { key, seed: rand(), evm, cosmos: hexToBech32(evm, 'qor'), gift: String(parseEther('0.5') + BigInt(Math.floor(Math.random() * 50)) * 10n ** 16n) };
      await this.ctx.storage.put('bot:next', b);
    }
    const rest = this.env.REST_URL, signer = loadSigner(signerWasm), who = { cosmos: b.cosmos, key: b.key, seed: b.seed };
    const sign = (digest) => { const x = signer.ecdsaSign(hexToBytes(b.key), hexToBytes(digest)); return { r: bytesToHex(x.slice(0, 32)), s: bytesToHex(x.slice(32, 64)), yParity: x[64] }; };
    const [balance, code] = await Promise.all([this.client.getBalance({ address: b.evm }), this.client.getCode({ address: b.evm })]);
    if (!b.funded) {
      await this.send(b.evm, '0x', GAS.fees, BigInt(b.gift ?? parseEther('2')) + BOT.fees);
      return this.ctx.storage.put('bot:next', { ...b, funded: true });
    }
    if (balance < BigInt(b.gift ?? parseEther('2'))) return;
    if (!(await fetchPqcStatus({ rest, address: b.cosmos })).registered) {
      const seed = hexToBytes(b.seed), publicKey = signer.mldsaPublic(seed);
      const pop = signer.mldsaSign(seed, proofOfPossessionSignBytes({ chainId: 'qorechain-diana', account: b.cosmos, publicKey }));
      const m = buildRegisterPqcKeyMsg(b.cosmos, { pqcKeypair: { publicKey }, ecdsaPubkey: signer.publicKey(hexToBytes(b.key)), proofOfPossession: pop });
      return sendHybrid(this.env, signer, who, [m], 400_000, true);
    }
    if (!code) {
      const consent = await fetchEvmDelegationConsent({ rest, address: b.cosmos });
      if (!consent.live) return sendHybrid(this.env, signer, who, [authorizeEvmDelegationMsg({ sender: b.cosmos, delegate: this.env.PACKET_CODE, blocks: 300 })]);
      const auth = { address: this.env.PACKET_CODE, chainId: 9800, nonce: Number(consent.nonce) };
      return this.install({ ...auth, ...sign(hashAuthorization({ contractAddress: auth.address, chainId: auth.chainId, nonce: auth.nonce })) });
    }
    const win = await fetchEvmWindow({ rest, address: b.cosmos });
    if (!(win.live ?? win.window?.live)) {
      const blocks = Math.min(17_280, Math.ceil((BOT.seconds + 600) / 1.3));
      return sendHybrid(this.env, signer, who, [openEvmWindowMsg({ sender: b.cosmos, blocks, maxTxs: 1000, maxValue: String(Number(balance / 10n ** 12n) + 1_000_000) })]);
    }
    const deadline = BigInt(now + BOT.seconds);
    const note = JSON.stringify({ n: BOT_NOTES[Math.floor(Math.random() * BOT_NOTES.length)], f: this.account.address });
    const h = keccak256(encodeAbiParameters(
      [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint64' }, { type: 'address' }, { type: 'bytes32' }],
      ['qpack/drop', 9800n, this.env.POT, b.evm, deadline, NO_LOCK, keccak256(toBytes(note))],
    ));
    const { r, s, yParity } = sign(h);
    await this.call(this.env.POT, encodeFunctionData({ abi: POT_ABI, functionName: 'register', args: [b.evm, deadline, NO_LOCK, note, 27 + yParity, r, s] }), GAS.register);
    await this.ctx.storage.put('bot:open', [...open, { evm: b.evm, deadline: Number(deadline) }]);
    await this.ctx.storage.delete('bot:next');
  }

  async renewWindow() {
    const w = await windowStatus(this.env, this.env.RELAY_COSMOS);
    const win = w.window ?? w;
    const left = (k) => BigInt(win[k] ?? 0);
    if (win.live !== false && left('remaining_txs') > WINDOW_LOW.txs && left('remaining_value') > WINDOW_LOW.value && left('remaining_blocks') > WINDOW_LOW.blocks) return;
    const signer = loadSigner(signerWasm);
    const msg = openEvmWindowMsg({ sender: this.env.RELAY_COSMOS, ...WINDOW });
    console.log('window', await sendHybrid(this.env, signer, { cosmos: this.env.RELAY_COSMOS, key: this.env.RELAY_PRIVATE_KEY, seed: this.env.RELAY_PQC_SEED }, [msg]));
    this.nonce = null;
    await sleep(3000);
  }
}

const relay = (env) => env.RELAY.get(env.RELAY.idFromName('relay'));
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS } });
const sig = (b) => [Number(b.v ?? 0), b.r ?? `0x${'0'.repeat(64)}`, b.s ?? `0x${'0'.repeat(64)}`];
const addr = (a) => {
  if (!isAddress(a ?? '')) throw new Error('bad address');
  return getAddress(a);
};

const ROUTES = {
  fees: (r, b) => r.fees(addr(b.packet)),
  install: (r, b) => r.install(b.authorization),
  register: (r, b, env) => r.call(env.POT, encodeFunctionData({ abi: POT_ABI, functionName: 'register', args: [addr(b.packet), BigInt(b.deadline), addr(b.lock), String(b.note ?? '').slice(0, 280), ...sig(b)] }), GAS.register),
  sponsor: (r, b, env) => r.call(env.POT, encodeFunctionData({ abi: POT_ABI, functionName: 'sponsor', args: [addr(b.packet), addr(b.holder), ...sig(b)] }), GAS.sponsor),
  grab: (r, b) => r.grab(addr(b.packet), addr(b.grabber), sig(b)),
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    // The chain's REST API sends no CORS headers, so pages read it and broadcast their own txs through here.
    if (url.pathname.startsWith('/lcd/')) {
      const target = `${env.REST_URL}${url.pathname.slice(4)}${url.search}`;
      const isBroadcast = request.method === 'POST' && url.pathname === '/lcd/cosmos/tx/v1beta1/txs';
      if (request.method !== 'GET' && !isBroadcast) return json({ error: 'not allowed' }, 405);
      const res = await fetch(target, { method: request.method, headers: { 'content-type': 'application/json' }, body: isBroadcast ? await request.text() : undefined });
      return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', ...CORS } });
    }
    if (url.pathname === '/logs' && request.method === 'GET') {
      const from = Number(url.searchParams.get('from'));
      if (!Number.isSafeInteger(from) || from % LOG_SPAN || from < Number(env.DEPLOY_BLOCK) - LOG_SPAN) return json({ error: 'bad range' }, 400);
      try {
        // Each edge copy of the Worker keeps the ranges it has served, so most reads never reach the Durable Object.
        if (!LOGS.has(from)) LOGS.set(from, JSON.stringify(await relay(env).logs(from)));
        return new Response(LOGS.get(from), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=31536000, immutable', ...CORS } });
      } catch (e) {
        return json({ error: e.message }, 400);
      }
    }
    const route = ROUTES[url.pathname.slice(1)];
    if (!route || request.method !== 'POST') return json({ error: 'not found' }, 404);
    const visitor = request.headers.get('CF-Connecting-IP') ?? 'local';
    if (!(await env.LIMIT.limit({ key: visitor })).success) return json({ error: 'too many requests from here; try again in a minute' }, 429);
    try {
      const hash = await route(relay(env), await request.json(), env);
      return json({ hash });
    } catch (e) {
      return json({ error: (e.shortMessage ?? e.message ?? String(e)).split('\n')[0] }, 400);
    }
  },
  async scheduled(_event, env) {
    await relay(env).tick();
  },
};
