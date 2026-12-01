// Reads the Pot contract's events into packets, grabs and payouts, and sends grabs through the relay.
import dep from '../contracts/deployments/testnet.json';
import { RELAY, sleep, rpc, keccak, checksum, wei } from './wallet.js';

export const POT = checksum(dep.pot);
export const BOT = checksum(dep.relay);
const NAMES = ['Dropped(address,uint64,address,string)', 'Grabbed(address,address,uint256)', 'Paid(address,address,uint256,bool,uint256)', 'Sponsored(address,address,uint256)'];
const TOPICS = NAMES.map(keccak);
const NO_LOCK = `0x${'0'.repeat(40)}`;
const hx = (n) => `0x${n.toString(16)}`;
const pad = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
const scan = (fromBlock, toBlock) => rpc('eth_getLogs', [{ address: POT, fromBlock: hx(fromBlock), toBlock: hx(toBlock), topics: [TOPICS] }]);
// Finished 8,000-block ranges come from the relay, which keeps them; only the newest range is scanned on the chain.
const stored = (s) => fetch(`${RELAY}/logs?from=${s}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('not stored'))));

// The Pot's four events, decoded by hand: every field is a 32-byte word, and the note is the one string.
function decode(l) {
  const d = l.data.slice(2), word = (i) => d.slice(64 * i, 64 * i + 64), num = (i) => BigInt(`0x${word(i)}`);
  const eventName = NAMES[TOPICS.indexOf(l.topics[0])].split('(')[0], args = { packet: checksum(l.topics[1]) };
  if (eventName === 'Dropped') {
    const at = Number(num(2)) * 2, len = Number(BigInt(`0x${d.slice(at, at + 64)}`));
    const bytes = Uint8Array.from(d.slice(at + 64, at + 64 + len * 2).match(/../g) ?? [], (b) => parseInt(b, 16));
    Object.assign(args, { deadline: num(0), lock: checksum(word(1)), note: new TextDecoder().decode(bytes) });
  } else args.grabber = checksum(l.topics[2]);
  if (eventName === 'Paid') Object.assign(args, { amount: num(0), ok: num(1) === 1n, won: num(2) });
  return { eventName, args, blockNumber: BigInt(l.blockNumber) };
}
// The RPC refuses log queries much wider than this.
const SPAN = 8000n;
const DUST = 0.001;

export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const norm = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, '');

// The note field carries the sender's words, the lock question and who sent it, as JSON.
const readNote = (s) => { try { const o = JSON.parse(s); return typeof o === 'object' && o ? o : { n: s }; } catch { return { n: s }; } };

export function endsIn(deadline) {
  const s = deadline - Date.now() / 1000;
  if (s <= 0) return 'ended';
  if (s < 60) return `${Math.ceil(s)} s`;
  if (s < 3600) return `${Math.ceil(s / 60)} min`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Everything known about the Pot, kept up to date by sync(). tail is the oldest block read so far. */
export const pot = { packets: new Map(), paid: [], head: null, tail: null, full: false };
const FIRST = BigInt(dep.block);
// Every packet still open was dropped within the last 6 h 5 min, well inside this many blocks.
const RECENT = 20_000n;
let orphans = [];

function apply(log, me) {
  const a = log.args, P = pot.packets;
  if (log.eventName === 'Dropped') {
    const o = readNote(a.note), f = o.f && /^0x[0-9a-fA-F]{40}$/.test(o.f) ? checksum(o.f) : null;
    P.set(a.packet, {
      addr: a.packet, deadline: Number(a.deadline), lockAddr: a.lock === NO_LOCK ? null : a.lock,
      note: String(o.n ?? '').slice(0, 120), lock: a.lock === NO_LOCK ? undefined : String(o.q ?? 'Answer to open'), lockName: o.k ? `${o.k} lock` : undefined,
      sender: f, from: f === BOT ? 'Qpack bot' : f && f === me ? 'You' : f ? short(f) : short(a.packet),
      left: 0, given: 0, grabs: 0, yours: false, sponsored: false, ends: endsIn(Number(a.deadline)), block: log.blockNumber,
    });
  }
  const p = P.get(a.packet);
  // A grab whose packet was dropped before the blocks read so far waits for the older history.
  if (!p) return void (pot.tail > FIRST && orphans.push(log));
  if (log.eventName === 'Grabbed') { p.grabs += 1; if (a.grabber === me) p.yours = true; }
  if (log.eventName === 'Sponsored') p.sponsored = true;
  if (log.eventName === 'Paid' && a.ok) {
    const amount = wei(a.amount);
    p.given += amount;
    pot.paid.push({ packet: a.packet, grabber: a.grabber, amount, won: wei(a.won), block: log.blockNumber });
  }
}

async function read(from, to, head, me) {
  if (from > to) return;
  const parts = [];
  for (let s = from - (from % SPAN); s <= to; s += SPAN) {
    const e = s + SPAN - 1n;
    parts.push(e + 20n <= head ? stored(s).catch(() => scan(s, e)) : scan(s > from ? s : from, e < to ? e : to));
  }
  for (const l of (await Promise.all(parts)).flat()) if (BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to) apply(decode(l), me);
}

/** Reads new events since the last call, then the balance of every packet still open. Returns the new Paid events.
 * The first call reads only recent blocks, so the tree fills fast; the next one fills in the older history. */
export async function sync(me) {
  const firstCall = pot.head === null;
  // The page asks for the head block before this code has loaded.
  const head = BigInt((firstCall && (await globalThis.qpHead)) || (await rpc('eth_blockNumber')));
  if (firstCall) {
    pot.head = pot.tail = head - RECENT > FIRST ? head - RECENT : FIRST;
    pot.full = pot.tail === FIRST;
  }
  const before = pot.paid.length;
  await read(pot.head, head, head, me);
  pot.head = head + 1n;
  const fresh = pot.paid.slice(before);
  if (!firstCall && pot.tail > FIRST) {
    await read(FIRST, pot.tail - 1n, head, me);
    pot.tail = FIRST;
    const waiting = orphans;
    orphans = [];
    for (const log of waiting) apply(log, me);
    pot.paid.sort((x, y) => Number(x.block - y.block));
    pot.full = true;
  }
  const now = Date.now() / 1000;
  // A packet is over at its deadline or once it is down to dust.
  for (const p of pot.packets.values()) if (p.deadline < now) p.closed = true;
  const open = [...pot.packets.values()].filter((p) => !p.closed);
  const bals = await Promise.all(open.map((p) => rpc('eth_getBalance', [p.addr, 'latest'])));
  open.forEach((p, i) => {
    p.left = wei(bals[i]);
    p.ends = endsIn(p.deadline);
    p.urgent = p.deadline - now < 300;
    if (p.left < DUST) p.closed = true;
  });
  return fresh;
}

/** The lock's key comes from the answer and the packet, so the same answer opens nothing else. Signing code loads on first use. */
export const answerKey = async (packet, answer) => (await import('viem/accounts')).privateKeyToAccount(keccak(`qpack/answer|${packet.toLowerCase()}|${norm(answer)}`));

export async function relay(path, body) {
  const res = await fetch(`${RELAY}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) });
  const out = await res.json().catch(() => ({ error: `relay ${res.status}` }));
  if (!res.ok) throw new Error(out.error);
  return out.hash;
}

/** Asks for a share; a locked packet needs the right answer, checked here before anything is sent. */
export async function grab(p, grabber, answer) {
  let sig = {};
  if (p.lockAddr) {
    const { encodeAbiParameters, keccak256, parseSignature } = await import('viem');
    const h = keccak256(encodeAbiParameters(['string', 'uint256', 'address', 'address', 'address'].map((type) => ({ type })), ['qpack/grab', 9800n, POT, p.addr, grabber]));
    const { v, r, s } = parseSignature(await (await answerKey(p.addr, answer)).sign({ hash: h }));
    sig = { v: Number(v), r, s };
  }
  const hash = await relay('grab', { packet: p.addr, grabber, ...sig });
  for (let i = 0; i < 90; i++) {
    const r = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
    if (r) return BigInt(r.blockNumber);
    await sleep(1000);
  }
  throw new Error('the grab did not land in time');
}

/** Waits for Qtum'd's draw to pay this grab. */
export async function paidTo(packet, grabber, fromBlock) {
  for (let i = 0; i < 40; i++) {
    // A failed query is tried again: the RPC head can lag behind the grab's receipt.
    const [ev] = await rpc('eth_getLogs', [{ address: POT, fromBlock: hx(fromBlock), topics: [TOPICS[2], pad(packet), pad(grabber)] }]).then((l) => l.map(decode), () => []);
    if (ev) return { amount: wei(ev.args.amount), ok: ev.args.ok, won: wei(ev.args.won) };
    await sleep(1500);
  }
  throw new Error('the draw did not come back in time');
}

export const leaders = () => {
  const by = (key, val, agg) => {
    const m = new Map();
    for (const x of pot.paid) { const k = key(x); if (k) m.set(k, agg(m.get(k) ?? 0, val(x))); }
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const senderOf = (x) => pot.packets.get(x.packet)?.sender;
  return [by((x) => x.grabber, (x) => x.amount, Math.max), by(senderOf, (x) => x.amount, (a, b) => a + b), by((x) => x.grabber, () => 1, (a, b) => a + b)];
};
