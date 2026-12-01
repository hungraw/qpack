// Reads the Pot contract's events into packets, grabs and payouts, and sends grabs through the relay.
import { encodeAbiParameters, formatEther, getAddress, keccak256, parseAbiItem, parseSignature, toBytes } from 'viem';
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
const NO_LOCK = '0x0000000000000000000000000000000000000000';

export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const norm = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, '');

// The note field carries the sender's words, the lock question and who sent it, as JSON.
export const packNote = (o) => JSON.stringify(o);
const readNote = (s) => { try { const o = JSON.parse(s); return typeof o === 'object' && o ? o : { n: s }; } catch { return { n: s }; } };

export function endsIn(deadline) {
  const s = deadline - Date.now() / 1000;
  if (s <= 0) return 'ended';
  if (s < 60) return `${Math.ceil(s)} s`;
  if (s < 3600) return `${Math.ceil(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}

/** Everything known about the Pot, kept up to date by sync(). */
export const pot = { packets: new Map(), paid: [], head: BigInt(dep.block) - 1n };

function apply(log, me) {
  const a = log.args, P = pot.packets;
  if (log.eventName === 'Dropped') {
    const o = readNote(a.note), f = o.f && /^0x[0-9a-fA-F]{40}$/.test(o.f) ? getAddress(o.f) : null;
    P.set(a.packet, {
      addr: a.packet, deadline: Number(a.deadline), lockAddr: a.lock === NO_LOCK ? null : a.lock,
      note: String(o.n ?? '').slice(0, 120), lock: a.lock === NO_LOCK ? undefined : String(o.q ?? 'Answer to open'), lockName: o.k ? `${o.k} lock` : undefined,
      sender: f, from: f === BOT ? 'Qpack bot' : f === me ? 'You' : f ? short(f) : short(a.packet),
      left: 0, given: 0, grabs: 0, yours: false, sponsored: false, ends: endsIn(Number(a.deadline)), block: log.blockNumber,
    });
  }
  const p = P.get(a.packet);
  if (!p) return;
  if (log.eventName === 'Grabbed') { p.grabs += 1; if (a.grabber === me) p.yours = true; }
  if (log.eventName === 'Sponsored') p.sponsored = true;
  if (log.eventName === 'Paid' && a.ok) {
    const amount = Number(formatEther(a.amount));
    p.given += amount;
    pot.paid.push({ packet: a.packet, grabber: a.grabber, amount, won: Number(formatEther(a.won)), block: log.blockNumber });
  }
}

/** Reads new events since the last call, then the balance of every packet still open. Returns the new Paid events. */
export async function sync(me) {
  const head = await pub.getBlockNumber();
  const ranges = [];
  for (let from = pot.head + 1n; from <= head; from += SPAN) ranges.push([from, from + SPAN - 1n < head ? from + SPAN - 1n : head]);
  const before = pot.paid.length;
  const batches = await Promise.all(ranges.map(([fromBlock, toBlock]) => pub.getLogs({ address: POT, events: EVENTS, fromBlock, toBlock })));
  for (const log of batches.flat()) apply(log, me);
  pot.head = head;
  const now = Date.now() / 1000;
  const open = [...pot.packets.values()].filter((p) => !p.closed);
  const bals = await Promise.all(open.map((p) => pub.getBalance({ address: p.addr })));
  open.forEach((p, i) => {
    p.left = Number(formatEther(bals[i]));
    p.ends = endsIn(p.deadline);
    p.urgent = p.deadline - now < 300;
    // A packet is over at its deadline or once it is down to dust.
    if (p.deadline < now || p.left < DUST) p.closed = true;
  });
  return pot.paid.slice(before);
}

const grabHash = (packet, grabber) => keccak256(encodeAbiParameters(
  [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'address' }],
  ['qpack/grab', 9800n, POT, packet, grabber],
));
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
    const k = answerKey(p.addr, answer);
    if (k.address !== p.lockAddr) throw new Error('wrong answer');
    const { v, r, s } = parseSignature(await k.sign({ hash: grabHash(p.addr, grabber) }));
    sig = { v: Number(v), r, s };
  }
  const hash = await relay('grab', { packet: p.addr, grabber, ...sig });
  return (await pub.waitForTransactionReceipt({ hash })).blockNumber;
}

/** Waits for Qtum'd's draw to pay this grab. */
export async function paidTo(packet, grabber, fromBlock) {
  for (let i = 0; i < 40; i++) {
    const [ev] = await pub.getLogs({ address: POT, event: EVENTS[2], args: { packet, grabber }, fromBlock });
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
