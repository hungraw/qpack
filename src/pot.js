// Reads the Pot contract's events into packets, grabs and payouts, and sends grabs through the relay.
import { encodeAbiParameters, formatEther, getAddress, keccak256, parseAbiItem, parseSignature, toBytes, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import dep from '../contracts/deployments/testnet.json';
import { pub, RELAY, sleep } from './wallet.js';

export const POT = getAddress(dep.pot);
export const BOT = getAddress(dep.relay);
const EVENTS = [
  'event Dropped(address indexed packet, uint64 deadline, address lock, string note)',
  'event Grabbed(address indexed packet, address indexed grabber, uint256 id)',
  'event Paid(address indexed packet, address indexed grabber, uint256 amount, bool ok, uint256 won)',
  'event Sponsored(address indexed packet, address indexed grabber, uint256 amount)',
].map(parseAbiItem);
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
    const o = readNote(a.note), f = o.f && /^0x[0-9a-fA-F]{40}$/.test(o.f) ? getAddress(o.f) : null;
    P.set(a.packet, {
      addr: a.packet, deadline: Number(a.deadline), lockAddr: a.lock === zeroAddress ? null : a.lock,
      note: String(o.n ?? '').slice(0, 120), lock: a.lock === zeroAddress ? undefined : String(o.q ?? 'Answer to open'), lockName: o.k ? `${o.k} lock` : undefined,
      sender: f, from: f === BOT ? 'Qpack bot' : f === me ? 'You' : f ? short(f) : short(a.packet),
      left: 0, given: 0, grabs: 0, yours: false, sponsored: false, ends: endsIn(Number(a.deadline)), block: log.blockNumber,
    });
  }
  const p = P.get(a.packet);
  // A grab whose packet was dropped before the blocks read so far waits for the older history.
  if (!p) return void (pot.tail > FIRST && orphans.push(log));
  if (log.eventName === 'Grabbed') { p.grabs += 1; if (a.grabber === me) p.yours = true; }
  if (log.eventName === 'Sponsored') p.sponsored = true;
  if (log.eventName === 'Paid' && a.ok) {
    const amount = Number(formatEther(a.amount));
    p.given += amount;
    pot.paid.push({ packet: a.packet, grabber: a.grabber, amount, won: Number(formatEther(a.won)), block: log.blockNumber });
  }
}

async function read(from, to, me) {
  const ranges = [];
  for (let f = from; f <= to; f += SPAN) ranges.push([f, f + SPAN - 1n < to ? f + SPAN - 1n : to]);
  const batches = await Promise.all(ranges.map(([fromBlock, toBlock]) => pub.getLogs({ address: POT, events: EVENTS, fromBlock, toBlock })));
  for (const log of batches.flat()) apply(log, me);
}

/** Reads new events since the last call, then the balance of every packet still open. Returns the new Paid events.
 * The first call reads only recent blocks, so the tree fills fast; later calls fill in older history a piece at a time. */
export async function sync(me) {
  const head = await pub.getBlockNumber(), firstCall = pot.head === null;
  if (firstCall) {
    pot.head = pot.tail = head - RECENT > FIRST ? head - RECENT : FIRST;
    pot.full = pot.tail === FIRST;
  }
  const before = pot.paid.length;
  await read(pot.head, head, me);
  pot.head = head + 1n;
  const fresh = pot.paid.slice(before);
  if (!firstCall && pot.tail > FIRST) {
    const from = pot.tail - 5n * SPAN > FIRST ? pot.tail - 5n * SPAN : FIRST;
    await read(from, pot.tail - 1n, me);
    pot.tail = from;
    const waiting = orphans;
    orphans = [];
    for (const log of waiting) apply(log, me);
    pot.paid.sort((x, y) => Number(x.block - y.block));
    pot.full = pot.tail === FIRST;
  }
  const now = Date.now() / 1000;
  // A packet is over at its deadline or once it is down to dust.
  for (const p of pot.packets.values()) if (p.deadline < now) p.closed = true;
  const open = [...pot.packets.values()].filter((p) => !p.closed);
  const bals = await Promise.all(open.map((p) => pub.getBalance({ address: p.addr })));
  open.forEach((p, i) => {
    p.left = Number(formatEther(bals[i]));
    p.ends = endsIn(p.deadline);
    p.urgent = p.deadline - now < 300;
    if (p.left < DUST) p.closed = true;
  });
  return fresh;
}

export const hashOf = (types, values) => keccak256(encodeAbiParameters(types.map((type) => ({ type })), values));
/** The lock's key comes from the answer and the packet, so the same answer opens nothing else. */
export const answerKey = (packet, answer) => privateKeyToAccount(keccak256(toBytes(`qpack/answer|${packet.toLowerCase()}|${norm(answer)}`)));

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
    const h = hashOf(['string', 'uint256', 'address', 'address', 'address'], ['qpack/grab', 9800n, POT, p.addr, grabber]);
    const { v, r, s } = parseSignature(await answerKey(p.addr, answer).sign({ hash: h }));
    sig = { v: Number(v), r, s };
  }
  const hash = await relay('grab', { packet: p.addr, grabber, ...sig });
  return (await pub.waitForTransactionReceipt({ hash })).blockNumber;
}

/** Waits for Qtum'd's draw to pay this grab. */
export async function paidTo(packet, grabber, fromBlock) {
  for (let i = 0; i < 40; i++) {
    // A failed query is tried again: the RPC head can lag behind the grab's receipt.
    const [ev] = await pub.getLogs({ address: POT, event: EVENTS[2], args: { packet, grabber }, fromBlock }).catch(() => []);
    if (ev) return { amount: Number(formatEther(ev.args.amount)), ok: ev.args.ok, won: Number(formatEther(ev.args.won)) };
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
