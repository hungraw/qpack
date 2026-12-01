import * as THREE from 'three';
import { mountTree } from './tree.js';
import { myWallet, balanceOf, sendQor, ensureKey, isKeyed, feeOf, SEND_GAS, KEY_GAS, sleep, CHAIN_ID } from './wallet.js';
import { pot, sync, grab, paidTo, answerKey, leaders, endsIn, short, BOT } from './pot.js';

const mat = (c, em) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, emissive: em ?? '#000000' });
const STYLE = { material: mat, fog: '#cdd3d4', shadow: 'rgba(40,50,55,0.4)',
  bark: '#2f2622', petals: ['#f3a6b8', '#f8c9d3', '#ec8aa2', '#fde8ec'], red: '#c4122f', aura: 'rgba(255,214,150,0.6)', gold: '#e9c46a', string: '#5a2b2b',
  field: '#7d8c69', grass: ['#5f7a4a', '#76904f', '#4f6a40', '#8aa260'],
  sky: '#e6ecef', ground: '#6b5d55', hemi: 1.8, sun: 1.3 };
// The tree has 36 branches for packets: open ones fill them as they are found, and fall off when they end.
const empty = () => ({ gone: true, from: '', note: '', left: 0, grabs: 0, ends: '' });
const PACKETS = Array.from({ length: 36 }, empty);
// Branches run round the crown in order, so a new packet takes the free one furthest from any taken.
const freeSlot = () => {
  const n = PACKETS.length, taken = PACKETS.flatMap((p, i) => (p.gone ? [] : [i]));
  const gap = (i) => Math.min(n, ...taken.map((j) => Math.min(Math.abs(i - j), n - Math.abs(i - j))));
  return PACKETS.reduce((best, p, i) => (p.gone && (best < 0 || gap(i) > gap(best)) ? i : best), -1);
};
const $ = (id) => document.getElementById(id);
let balance = 0, me = null, busy = false, hold = false, seen = false;
let plainList = null;
// The address is kept so packets and balance can load before the signing code has.
let evm = null;
try { evm = localStorage.getItem('qp-evm'); } catch {}
const who = (a) => (a === BOT ? 'Qpack bot' : evm && a === evm ? 'You' : short(a));
const stats = () => {
  plainList?.();
  const all = [...pot.packets.values()], live = all.filter((p) => !p.closed);
  const mine = all.filter((p) => evm && p.sender === evm).reverse();
  $('sentBox').hidden = !mine.length;
  $('sent').innerHTML = mine.slice(0, 6).map((p) => `<li><span>${p.closed ? `${p.given.toFixed(3)} QOR given` : `${p.left.toFixed(3)} of ${(p.left + p.given).toFixed(3)} QOR left`}<small>${p.grabs} grab${p.grabs === 1 ? '' : 's'}${p.closed ? '' : `, ends in ${p.ends}`}</small></span><span>${p.closed ? '<em>Ended</em>' : ''}</span></li>`).join('');
  const got = evm ? pot.paid.filter((x) => x.grabber === evm).reverse() : [];
  if (got.length) $('mine').innerHTML = got.slice(0, 6).map((x) => `<li class="you"><span>${x.amount.toFixed(3)} QOR<small>from ${pot.packets.get(x.packet)?.from ?? 'a packet'}</small></span><span></span></li>`).join('');
  // Shown once the older history is in, so the count never jumps.
  $('statOpened').textContent = pot.full ? pot.paid.length.toLocaleString('en-GB') : '';
  $('statPackets').textContent = live.length;
  $('statQor').textContent = live.reduce((a, p) => a + p.left, 0).toFixed(1);
};
const feedLine = (html) => ($('feed').innerHTML = `<span>${html}</span>`);
// The headline shows once, from 0.5 s to about 20 s, or until a packet is opened.
setTimeout(() => document.body.classList.add('quiet'), 20000);
// Zooming in or out also clears the headline out of the way.
// First visit only: one line on what to do, gone once a packet is picked.
try { $('tapHint').hidden = localStorage.getItem('qp-hint') === '1'; } catch {}
const hideHint = () => { $('tapHint').classList.add('out'); try { localStorage.setItem('qp-hint', '1'); } catch {} };
const hush = () => document.body.classList.add('quiet');
$('scene').addEventListener('wheel', hush, { passive: true });
$('scene').addEventListener('touchmove', (e) => e.touches.length > 1 && hush(), { passive: true });
const TABS = [['Biggest single grab', (q) => `${q.toFixed(3)} QOR`], ['Most QOR given out', (q) => `${q.toFixed(3)} QOR`], ['Most grabs', (q) => `${q} grab${q === 1 ? '' : 's'}`]];
let tab = 0;
// The top five, then your own place if you are not among them.
const showTab = (k = tab) => {
  tab = k;
  document.querySelectorAll('.tabs button').forEach((b, i) => b.setAttribute('aria-selected', i === k));
  $('tabNote').textContent = TABS[k][0];
  const list = leaders()[k], fmt = TABS[k][1], at = evm ? list.findIndex(([a]) => a === evm) : -1;
  $('ranks').innerHTML = (list.length ? list.slice(0, 5).map(([a, q], i) => `<li${i === at ? ' class="you"' : ''}><i>${i + 1}</i><span>${who(a)}</span><span>${fmt(q)}</span></li>`).join('') : '<li class="empty">Nobody yet.</li>')
    + (at < 0 || at >= 5 ? `<li class="me"><i>${at < 0 ? '–' : at + 1}</i><span>You</span><span>${fmt(at < 0 ? 0 : list[at][1])}</span></li>` : '');
};
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => showTab(+b.dataset.tab)));
showTab(0);
const board = $('board'), purse = $('purse');
const setBoard = (open) => { board.inert = !open; $('boardToggle').setAttribute('aria-expanded', open); };
const setPurse = (open) => { purse.inert = !open; $('wallet').setAttribute('aria-expanded', open); if (open) closeCard(); };
$('boardToggle').onclick = () => (showTab(), setBoard(board.inert));
$('boardClose').onclick = () => setBoard(false);
$('wallet').onclick = () => (noWallet() ? createWallet().then(() => setPurse(true)) : setPurse(purse.inert));
$('purseClose').onclick = () => setPurse(false);
// Wallet actions: one pane open at a time.
const panes = document.querySelectorAll('.acts button');
panes.forEach((b) => (b.onclick = async () => {
  if (b.dataset.pane !== 'key' && !qxAddr && !(await connect())) return;
  if (b.dataset.pane === 'wd') wdNote();
  const open = b.getAttribute('aria-expanded') !== 'true';
  panes.forEach((o) => { o.setAttribute('aria-expanded', o === b && open); $(o.dataset.pane).hidden = !(o === b && open); });
}));
document.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => {
  navigator.clipboard?.writeText($(b.dataset.copy).textContent);
  b.setAttribute('aria-label', 'Copied');
  b.style.color = 'var(--credit)';
  setTimeout(() => (b.style.color = ''), 1200);
}));
// The note goes once the key has been shown or copied, or when dismissed.
const hideWarn = () => { $('warn').hidden = true; try { localStorage.setItem('qp-warn', '1'); } catch {} };
try { if (localStorage.getItem('qp-warn') === '1') $('warn').hidden = true; } catch {}
$('warnX').onclick = hideWarn;
document.querySelector('[data-copy=pk]').addEventListener('click', hideWarn);
$('reveal').onclick = () => { const k = $('pk').classList.toggle('blur'); $('reveal').textContent = k ? 'Show words' : 'Hide words'; if (!k) hideWarn(); };
// A send pays its own fee, plus a one-off fee the first time to register the wallet's post-quantum key.
let keyed = false;
const spendable = () => Math.max(0, Math.floor((balance - feeOf(SEND_GAS) - (keyed ? 0 : feeOf(KEY_GAS))) * 1000) / 1000);
// Said before the first send, so the one-off key fee is no surprise.
const wdNote = () => { const m = $('wdMsg'); if (m.textContent && !m.dataset.note) return; m.className = 'hint'; m.dataset.note = keyed ? '' : '1'; m.textContent = keyed ? '' : `Your first send also registers this wallet's post-quantum key: a one-off ${feeOf(KEY_GAS).toFixed(3)} QOR, then ${feeOf(SEND_GAS).toFixed(4)} QOR per send.`; };
// From the top-up click until the QOR lands, the balance shows it is waiting.
let waitTimer;
const waiting = (on) => { document.body.classList.toggle('waiting', on); clearTimeout(waitTimer); if (on) waitTimer = setTimeout(() => waiting(false), 90_000); };
for (const [pane, input] of [['dep', 'qxAmt'], ['wd', 'wdAmt']]) $(pane).querySelectorAll('.quick button').forEach((b) => (b.onclick = () => ($(input).value = (b.dataset.q === 'max' ? spendable() : +b.dataset.q).toFixed(3))));
// QoreX is the way in and out: top-ups come from it, withdraws go back to it.
const qx = () => globalThis.qorex?.native;
let qxAddr = null;
try { qxAddr = localStorage.getItem('qp-qx'); } catch {}
const showQx = () => { $('depBtn').textContent = qxAddr ? 'Top up' : 'Connect QoreX'; document.querySelector('[data-pane=wd]').hidden = !qxAddr; };
showQx();
const qxSay = (html) => { $('qxMsg').hidden = !html; $('qxMsg').innerHTML = html; };
async function connect() {
  if (!qx()?.capabilities?.includes?.('signAndBroadcast')) return qxSay('QoreX is not here. Install the <a href="https://docs.qorechain.io/qorex/overview/" target="_blank" rel="noopener">QoreX extension</a>, or update it.'), false;
  try {
    await qx().enable(CHAIN_ID);
    qxAddr = (await qx().getKey(CHAIN_ID)).bech32Address;
    try { localStorage.setItem('qp-qx', qxAddr); } catch {}
    qxSay('');
    showQx();
    return true;
  } catch (err) {
    qxSay(/rejected/i.test(err.message) ? '' : /testnet|diana|chain/i.test(err.message) ? 'Switch QoreX to testnet, then try again.' : `Not connected: ${err.message}`);
    return false;
  }
}
$('dep').onsubmit = async (e) => {
  e.preventDefault();
  const amt = parseFloat($('qxAmt').value);
  if (!(amt > 0) || !me) return;
  qxSay('');
  waiting(true);
  try {
    await qx().enable(CHAIN_ID);
    const from = (await qx().getKey(CHAIN_ID)).bech32Address;
    const { MsgSend } = await import('cosmjs-types/cosmos/bank/v1beta1/tx');
    const value = MsgSend.encode(MsgSend.fromPartial({ fromAddress: from, toAddress: me.cosmos, amount: [{ denom: 'uqor', amount: String(Math.round(amt * 1e6)) }] })).finish();
    const r = await qx().signAndBroadcast({ chainId: CHAIN_ID, messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value }], memo: 'Qpack top-up' });
    if (r.code !== 0) throw new Error(`refused with code ${r.code}`);
  } catch (err) {
    waiting(false);
    if (/rejected/i.test(err.message)) return;
    qxSay(/testnet|diana|chain/i.test(err.message) ? 'Switch QoreX to testnet, then try again.' : `Not sent: ${err.message}`);
  }
};
$('wd').onsubmit = async (e) => {
  e.preventDefault();
  const amt = parseFloat($('wdAmt').value), msg = $('wdMsg');
  msg.className = 'hint bad';
  if (!me || busy) return;
  if (!(amt > 0) || amt > spendable() + 1e-9) return (msg.textContent = `Enter an amount up to ${spendable().toFixed(3)} QOR.`);
  busy = true;
  msg.className = 'hint';
  msg.textContent = 'Sending…';
  try {
    if (!keyed) await ensureKey(me), (keyed = true);
    const tx = await sendQor(me, qxAddr, amt);
    msg.className = 'hint ok';
    // The one place the signing shows: a withdraw is the wallet's own hybrid-signed tx.
    msg.innerHTML = `Sent ${amt.toFixed(3)} QOR to QoreX, signed with ML-DSA-87 and secp256k1. <a href="https://atomscan.com/testnet/qorechaintestnet/transactions/${tx}" target="_blank" rel="noopener">View</a>`;
    $('wdAmt').value = '';
  } catch (err) {
    msg.textContent = `Not sent: ${err.message}`;
  }
  busy = false;
  poll();
};
// A tap anywhere else closes an open menu.
document.addEventListener('pointerdown', (e) => {
  if (!board.inert && !board.contains(e.target) && !$('boardToggle').contains(e.target)) setBoard(false);
  if (!purse.inert && !purse.contains(e.target) && !$('wallet').contains(e.target)) setPurse(false);
});
// Sound: an ambient score made live (pad chords, plucked pentatonic notes, faint wind), plus two effects.
let ac, bus, sfx = {};
const soundOn = () => $('sound').getAttribute('aria-pressed') === 'true';
function score() {
  ac = new AudioContext();
  bus = ac.createGain(); bus.gain.value = 0; bus.connect(ac.destination);
  const verb = ac.createConvolver(), len = ac.sampleRate * 5, ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
  verb.buffer = ir; verb.connect(bus);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const voice = (m, t, dur, peak, type, cut) => {
    const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
    o.type = type; o.frequency.value = hz(m); o.detune.value = (Math.random() - 0.5) * 10;
    f.frequency.value = cut;
    g.gain.setValueAtTime(0, t);
    if (type === 'triangle') g.gain.linearRampToValueAtTime(peak, t + 0.01), g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    else g.gain.linearRampToValueAtTime(peak, t + dur * 0.4), g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(f).connect(g); g.connect(verb); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.1);
  };
  const CHORDS = [[50, 57, 64, 66], [47, 54, 62, 69], [43, 50, 59, 66], [45, 52, 61, 64]], PENT = [62, 64, 66, 69, 71, 74, 76, 78];
  let k = 0;
  const bar = () => {
    const t = ac.currentTime + 0.1;
    CHORDS[k++ % 4].forEach((m) => voice(m, t, 11, 0.045, 'sine', 700));
    for (let n = 0; n < 3; n++) if (Math.random() < 0.7) voice(PENT[(Math.random() * 8) | 0], t + 1 + n * 2.6 + Math.random(), 3.5, 0.05, 'triangle', 2400);
  };
  bar(); setInterval(bar, 8000);
  // Spring outside: a bird now and then, a distant cuckoo, a faint cricket.
  const tone = (f0, f1, t, dur, peak, pan) => {
    const o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner();
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + dur * 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    p.pan.value = pan;
    o.connect(g).connect(p); p.connect(bus); p.connect(verb);
    o.start(t); o.stop(t + dur + 0.05);
  };
  const later = (fn, lo, hi) => setTimeout(function go() { fn(); setTimeout(go, (lo + Math.random() * (hi - lo)) * 1000); }, (lo + Math.random() * (hi - lo)) * 1000);
  later(() => {
    const t = ac.currentTime + 0.05, n = 2 + ((Math.random() * 4) | 0), base = 2600 + Math.random() * 1400, pan = Math.random() * 1.6 - 0.8;
    for (let i = 0; i < n; i++) tone(base * (1 + (i % 2) * 0.18), base * (i % 2 ? 0.85 : 1.3), t + i * (0.09 + Math.random() * 0.05), 0.07 + Math.random() * 0.05, 0.016, pan);
  }, 5, 13);
  later(() => { const t = ac.currentTime + 0.05; tone(720, 700, t, 0.3, 0.012, -0.5); tone(590, 570, t + 0.38, 0.4, 0.012, -0.5); }, 30, 60);
  later(() => { const t = ac.currentTime + 0.05, pan = Math.random() - 0.5; for (let i = 0; i < 6; i++) tone(4600, 4500, t + i * 0.055, 0.035, 0.005, pan); }, 9, 20);
  const noise = ac.createBufferSource(), nb = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate), nd = nb.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  noise.buffer = nb; noise.loop = true;
  const band = ac.createBiquadFilter(), ng = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
  band.type = 'bandpass'; band.frequency.value = 500; band.Q.value = 0.7; ng.gain.value = 0.012;
  lfo.frequency.value = 0.07; lg.gain.value = 250; lfo.connect(lg).connect(band.frequency);
  noise.connect(band).connect(ng).connect(bus); noise.start(); lfo.start();
  for (const n of ['pop', 'land']) fetch(`audio/${n}.mp3`).then((r) => r.arrayBuffer()).then((b) => ac.decodeAudioData(b)).then((d) => (sfx[n] = d));
}
function setSound(on) {
  $('sound').setAttribute('aria-pressed', on);
  try { localStorage.setItem('qp-sound', on ? '1' : '0'); } catch {}
  if (!on && !ac) return;
  if (!ac) score();
  ac.resume();
  bus.gain.cancelScheduledValues(ac.currentTime);
  bus.gain.setTargetAtTime(on ? 0.9 : 0, ac.currentTime, on ? 1.2 : 0.3);
}
const play = (n, vol = 0.5) => {
  if (!soundOn() || !sfx[n]) return;
  const src = ac.createBufferSource(), g = ac.createGain();
  src.buffer = sfx[n]; g.gain.value = vol; src.connect(g).connect(ac.destination); src.start();
};
$('sound').onclick = () => setSound(!soundOn());
// Browsers only allow sound after a tap, so a saved "on" waits for the first one.
try { if (localStorage.getItem('qp-sound') === '1') $('sound').setAttribute('aria-pressed', 'true'), addEventListener('pointerdown', () => setSound(true), { once: true }); } catch {}
// The wallet lives in this browser. Its balance is read every few seconds; anything new lands with a chip.
const showBal = () => ($('bal').textContent = $('bal2').textContent = balance.toFixed(3));
async function poll() {
  if (!evm || hold) return;
  const now = await balanceOf(evm).catch(() => balance);
  if (hold) return;
  if (seen && now > balance + 1e-6) land(now - balance), play('land', 0.5), waiting(false);
  else balance = now, showBal();
  seen = true;
}
// The signing code is big, so it loads once the page is idle, or at the first tap.
// No wallet is made until one is asked for: the Create wallet button, or a first grab.
const noWallet = () => document.documentElement.classList.contains('nowallet');
const useWallet = (a) => {
  if (!a) return;
  document.documentElement.classList.remove('nowallet');
  me = a;
  evm = a.evm;
  try { localStorage.setItem('qp-evm', evm); } catch {}
  $('pk').textContent = a.mnemonic;
  isKeyed(a).then((k) => (keyed = k), () => {});
  poll();
  stats();
};
let walletAsked = false;
const loadWallet = () => walletAsked || ((walletAsked = true), myWallet().then(useWallet));
const createWallet = () => myWallet(true).then(useWallet);
(globalThis.requestIdleCallback ?? setTimeout)(loadWallet, { timeout: 2500 });
addEventListener('pointerdown', loadWallet, { once: true });
poll();
setInterval(poll, 4000);
showBal();
const QTUMD = '<a href="https://github.com/hungraw/qtum" target="_blank" rel="noopener">Qtum\'d</a>';
const step = (k) => ['s1', 's2', 's3'].forEach((s, i) => { $(s).classList.toggle('done', i < k); $(s).classList.toggle('on', i === k); });
// Money landed: the share flies to the wallet, which counts up and flashes a credit.
function credit(share) {
  const from = $('big').getBoundingClientRect(), to = $('wallet').getBoundingClientRect();
  const coin = Object.assign(document.createElement('div'), { className: 'coin', textContent: `+${share.toFixed(3)} QOR` });
  document.body.append(coin);
  const x0 = from.left + from.width / 2 - 60, y0 = from.top, x1 = to.left + to.width / 2 - 60, y1 = to.top;
  const fly = coin.animate([
    { transform: `translate(${x0}px,${y0}px) scale(1)`, opacity: 0 },
    { transform: `translate(${x0}px,${y0 - 30}px) scale(1.1)`, opacity: 1, offset: 0.15 },
    { transform: `translate(${(x0 + x1) / 2 + 80}px,${(y0 + y1) / 2 - 60}px) scale(.85)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${x1}px,${y1}px) scale(.4)`, opacity: 0 },
  ], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1100, easing: 'cubic-bezier(.5,0,.3,1)' });
  fly.onfinish = () => {
    coin.remove();
    play('land', 0.6);
    land(share);
    step(3);
    $('again').hidden = false;
  };
}
// The balance counts up and a green chip shows what came in, on the button and inside the wallet.
function land(amt) {
  const start = balance, end = (balance += amt), t0 = performance.now(), w = $('wallet');
  w.classList.remove('landed'); w.offsetWidth; w.classList.add('landed');
  for (const at of [w, purse.querySelector('.bal')]) {
    at.querySelector('.plus')?.remove();
    at.append(Object.assign(document.createElement('span'), { className: 'plus', textContent: `+${amt.toFixed(3)}` }));
  }
  (function count() {
    const k = Math.min((performance.now() - t0) / 900, 1);
    $('bal').textContent = $('bal2').textContent = (start + (end - start) * (1 - Math.pow(1 - k, 3))).toFixed(3);
    if (k < 1) requestAnimationFrame(count);
  })();
  setTimeout(() => w.classList.remove('landed'), 2600);
}
const sheet = document.querySelector('.sheet'), draw = document.querySelector('.draw');
let current = null, currentIndex = null;
const reflow = (el) => { el.style.animation = 'none'; el.offsetWidth; el.style.animation = ''; };
function pickCard(p, i, look) {
  current = p;
  currentIndex = i;
  view.setFocus(i);
  // The card takes the packet's own shape, gold work, tassel and aura.
  const wide = look.w > look.h * 1.2;
  sheet.className = `sheet style-${look.style}${wide ? ' wide' : ''}${look.tassel ? ' has-tassel' : ''}${p.sponsored ? ' sponsored' : ''}`;
  sheet.style.setProperty('--w', `${Math.round(wide ? 450 : 250 + look.w * 290)}px`);
  sheet.style.setProperty('--r', (look.h / look.w).toFixed(2));
  reflow(sheet.querySelector('.env'));
  $('from').textContent = `From ${p.from}`;
  $('lockName').textContent = p.lockName ?? 'Lock';
  $('note').textContent = p.note;
  $('left').textContent = `${p.left.toFixed(3)} QOR`;
  $('grabs').textContent = p.grabs;
  $('ends').textContent = p.ends;
  $('ends').classList.toggle('soon', !!p.urgent);
  $('answer').value = '';
  $('ansMsg').textContent = '';
  // One grab per wallet per packet, and never your own.
  const own = p.from === 'You', done = !!p.yours;
  $('grab').textContent = own ? 'This is your packet' : done ? 'You already grabbed this one' : 'Grab a share';
  $('grab').disabled = own || done || !!p.lock;
  $('lock').hidden = !p.lock;
  $('riddle').textContent = p.lock ?? '';
  sheet.hidden = false;
  document.body.classList.add('picked', 'quiet');
  hideHint();
  history.replaceState(null, '', `#p=${p.addr}`);
}
// Without WebGL the packets show as a plain list; grabbing and dropping work the same.
function plainView() {
  document.body.classList.add('no-gl');
  const look = { w: 1, h: 1.35, style: 1 }, ol = $('plain').querySelector('ol');
  plainList = () => (ol.innerHTML = PACKETS.map((p, i) => p.gone || p.sealing ? '' : `<li><button type="button" data-i="${i}"><span>${p.note}<small>From ${p.from}, ends in ${p.ends}</small></span><b>${p.left.toFixed(3)} QOR</b></button></li>`).join(''));
  ol.onclick = (e) => { const b = e.target.closest('button'); if (b) pickCard(PACKETS[+b.dataset.i], +b.dataset.i, look); };
  plainList();
  const noop = () => {};
  return { grab: noop, reveal: noop, reset: noop, setFocus: noop, ping: noop, fall: noop, respawn: noop, update: noop, pick: (i) => pickCard(PACKETS[i], i, look), screenPos: () => ({ x: innerWidth / 2, y: innerHeight / 3 }) };
}
let view;
try { if (location.search.includes('nogl')) throw 0; view = mountTree($('scene'), { ...STYLE, packets: PACKETS }, pickCard); } catch { view = plainView(); }
const closeCard = () => { if (sheet.hidden) return; sheet.hidden = true; document.body.classList.remove('picked'); view.setFocus(null); history.replaceState(null, '', location.pathname + location.search); currentIndex = null; };
$('close').onclick = closeCard;
// A tap outside the open packet closes it; a tap on another packet then opens that one.
let tapAt = null;
document.addEventListener('pointerdown', (e) => (tapAt = [e.clientX, e.clientY]), true);
document.addEventListener('pointerup', (e) => {
  if (!tapAt || Math.hypot(e.clientX - tapAt[0], e.clientY - tapAt[1]) > 6 || sheet.contains(e.target)) return;
  closeCard();
}, true);
$('answer').oninput = () => { $('grab').disabled = !$('answer').value.trim() || !!current.yours || current.from === 'You'; $('ansMsg').textContent = ''; };
$('answer').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('grab').disabled) $('grab').click(); });
const shake = () => {
  const box = $('lock');
  box.classList.remove('wrong'); box.offsetWidth; box.classList.add('wrong');
  $('ansMsg').textContent = 'Not quite. Try again.';
};
// Grab: the relay sends it, Qtum'd draws the share, and the Pot pays it straight from the packet's own wallet.
$('grab').onclick = async () => {
  const packet = current, i = currentIndex, answer = $('answer').value, before = packet.left;
  if (!me && noWallet()) await createWallet();
  if (!me) return;
  if (packet.lock && (await answerKey(packet.addr, answer)).address !== packet.lockAddr) return shake();
  sheet.hidden = true;
  document.body.classList.remove('picked');
  draw.hidden = false;
  document.body.classList.add('drawing');
  view.grab(i);
  hold = true;
  packet.yours = true;
  $('big').classList.remove('won', 'missed');
  $('again').hidden = true;
  $('s3').textContent = 'Paid';
  $('s3').classList.remove('bad');
  setBoard(false); setPurse(false);
  step(0);
  $('sub').innerHTML = `${QTUMD} is drawing your share`;
  // The count is for show; the real answer comes when the Pot pays, usually about 6 s after the grab lands.
  let n = 8;
  $('big').textContent = n;
  const tick = setInterval(() => (n > 1 ? ($('big').textContent = --n) : null), 1000);
  let res;
  try {
    const block = await grab(packet, me.evm, answer);
    step(1);
    res = await paidTo(packet.addr, me.evm, block);
    await sleep(Math.max(0, n - 1) * 1000);
  } catch (err) {
    res = { error: err.message };
  }
  clearInterval(tick);
  step(2);
  if (!res.ok || !(res.amount > 0)) {
    view.reset();
    $('big').textContent = 'Missed';
    $('big').classList.add('missed');
    reflow($('big'));
    $('sub').textContent = res.error ? `Not sent: ${res.error}` : 'Someone took the last of it first. Nothing was spent.';
    $('s3').textContent = 'Not paid';
    $('s3').classList.remove('on');
    $('s3').classList.add('bad');
    if (res.error) packet.yours = false;
    $('again').hidden = false;
    hold = false;
    return;
  }
  const emptied = res.amount >= before - 0.002;
  $('big').textContent = '';
  view.reveal();
  play('pop', 0.45);
  // The burst plays first, then the share lands.
  setTimeout(() => {
    $('big').innerHTML = `${res.amount.toFixed(3)}<small>QOR</small>`;
    $('big').classList.add('won');
    reflow($('big'));
    $('sub').textContent = emptied ? 'The last of it. This packet is now empty.' : `${((res.amount / before) * 100).toFixed(1)}% of what was left`;
    feedLine(`<b class="you">You</b> grabbed ${res.amount.toFixed(3)} QOR from ${packet.from}`);
    if (emptied) packet.closed = true, slotOf.delete(packet.addr), (PACKETS[i] = empty());
    setTimeout(() => (credit(res.amount), setTimeout(() => (hold = false), 1500)), 700);
  }, 600);
};
$('again').onclick = () => { draw.hidden = true; document.body.classList.remove('drawing'); view.reset(PACKETS[currentIndex].gone); current = currentIndex = null; };
// Share: the open packet's link sits in the address bar and copies with one tap.
$('share').onclick = () => {
  navigator.clipboard?.writeText(location.href);
  sheet.querySelector('.copied')?.remove();
  sheet.querySelector('.env').append(Object.assign(document.createElement('span'), { className: 'copied', textContent: 'Link copied' }));
};
// A shared link names the packet's address; it opens once the tree has its packets.
const wanted = /^#p=(0x[0-9a-fA-F]{40})$/.exec(location.hash)?.[1];
// Lock library: ready questions per kind, three at a time; the sender can also write their own.
const LIB = {
  Riddle: [['What has keys but opens no locks?', 'piano'], ['What has hands but cannot clap?', 'clock'], ['What gets wetter the more it dries?', 'towel'], ['What has a neck but no head?', 'bottle'], ['What can you catch but not throw?', 'cold'], ['What has many teeth but cannot bite?', 'comb'], ['What goes up but never comes down?', 'age'], ['What has one eye but cannot see?', 'needle'], ['What runs but never walks?', 'river'], ['What has words but never speaks?', 'book'], ['What is full of holes but still holds water?', 'sponge'], ['What belongs to you but others use it more?', 'name']],
  Maths: [['7 × 8 − 6', '50'], ['12 + 15 ÷ 3', '17'], ['9² − 20', '61'], ['25% of 240', '60'], ['1 + 2 + 3 + … + 10', '55'], ['144 ÷ 12 + 8', '20'], ['Next: 2, 4, 8, 16, ?', '32'], ['3 × (4 + 5)', '27'], ['Half of 3 × 18', '27'], ['100 − 7 × 13', '9'], ['Next: 1, 1, 2, 3, 5, 8, ?', '13'], ['√81 + 11', '20']],
  Emoji: [['🌞 + 🌻', 'sunflower'], ['🌧️ + 🎀', 'rainbow'], ['⭐ + 🐟', 'starfish'], ['🧈 + 🪰', 'butterfly'], ['❄️ + 👨', 'snowman'], ['🔥 + 🪰', 'firefly'], ['🍍 + 🍎', 'pineapple'], ['🦶 + ⚽', 'football'], ['🌞 + 👓', 'sunglasses'], ['💧 + 🍈', 'watermelon'], ['🥚 + 🌱', 'eggplant'], ['🍳 + 🎂', 'pancake'], ['🌙 + 💡', 'moonlight'], ['🐝 + 🏠', 'beehive']],
};
const EMOJI = '🌞 🌙 ⭐ ☁️ 🌧️ ❄️ 🔥 💧 🌈 🌸 🌻 🌱 🍃 🍎 🍍 🍉 🍈 🥚 🍳 🎂 ☕ 🍜 🧈 🍯 🐟 🐝 🦋 🐴 🐶 🐱 🪰 🐮 🏠 🔑 ⚽ 🎀 🎁 💡 👓 📚 ✏️ ⏰ 👨 👩 🦶 ✋ ❤️ ➕'.split(' ');
let libKind = null, libAt = 0;
// Notes: a random one is filled in each time the form opens; the dice swaps it, and typing replaces it.
const NOTES = ['For whoever finds this first.', 'Lunch is on me.', 'Coffee money, enjoy.', 'Good luck today.', 'A little something for you.', 'Happy Monday.', 'Have a lovely weekend.', 'For the night owls.', 'Early bird gets this.', 'Treat yourself.', 'Small one, big smile.', 'From me to you.', 'Pay it forward.', 'Luck of the draw.', 'May it be a big share.', 'Spring is here.', 'For the group chat.', 'Thanks for being here.', 'Good luck on the exam.', 'Bubble tea money.', 'For your next snack.', 'One for the road.', 'Split it fairly. Or not.', 'Not much, but it is honest.', 'Go on, grab a bit.', 'Something to brighten your day.', 'Welcome to QoreChain.', 'First come, first served.', 'Fortune favours the quick.', 'Leave some for the others.', 'Just because.', 'Rent day solidarity.', 'For the late shift.', 'Happy birthday to someone.', 'Take what the tree gives.', 'A packet from the blossoms.', 'Spend it on something silly.', 'You found it, it is yours.', 'Cheers to new friends.', 'Testnet riches await.'];
let noteAt = Math.floor(Math.random() * NOTES.length);
const nextNote = () => ($('mkNote').value = NOTES[(noteAt = (noteAt + 1 + Math.floor(Math.random() * (NOTES.length - 1))) % NOTES.length)]);
$('noteNext').onclick = nextNote;
// A lock starts with one random ready question; the dice rolls another, and "Write your own" opens the fields.
const tplShow = () => {
  $('tplQ').textContent = $('mkAsk').value;
  $('tplA').textContent = `Answer: ${$('mkAns').value}`;
};
const roll = () => {
  const list = LIB[libKind];
  libAt = (libAt + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  [$('mkAsk').value, $('mkAns').value] = list[libAt];
  tplShow();
};
const setOwn = (open) => {
  $('own').hidden = !open;
  $('tpl').hidden = open;
  $('ownToggle').setAttribute('aria-expanded', open);
  $('ownToggle').firstElementChild.textContent = open ? 'Use a ready one' : 'Write your own';
  if (!open) ($('picker').hidden = true), $('emojiBtn').setAttribute('aria-expanded', false), tplShow();
};
function showLib(kind) {
  $('mkQ').hidden = kind === 'None';
  if (kind === 'None' || kind === libKind) return;
  libKind = kind;
  libAt = Math.floor(Math.random() * LIB[kind].length);
  $('tpl').classList.toggle('emoji', kind === 'Emoji');
  $('emojiBtn').hidden = kind !== 'Emoji';
  $('mkAsk').placeholder = { Riddle: 'Your riddle', Maths: 'Your sum, like 6 × 7', Emoji: 'Your emoji clue' }[kind];
  setOwn(false);
  roll();
}
$('tplNext').onclick = roll;
$('ownToggle').onclick = () => setOwn($('own').hidden);
$('picker').innerHTML = EMOJI.map((e) => `<button type="button">${e}</button>`).join('');
$('emojiBtn').onclick = () => { const open = $('picker').hidden; $('picker').hidden = !open; $('emojiBtn').setAttribute('aria-expanded', open); };
// An emoji goes in where the cursor is, with a space either side kept tidy.
[...$('picker').children].forEach((b) => (b.onclick = () => {
  const f = $('mkAsk'), at = f.selectionStart ?? f.value.length, before = f.value.slice(0, at).trimEnd(), after = f.value.slice(f.selectionEnd ?? at).trimStart();
  f.value = [before, b.textContent, after].filter(Boolean).join(' ');
  f.focus();
  const pos = (before ? before.length + 1 : 0) + b.textContent.length;
  f.setSelectionRange(pos, pos);
  f.dispatchEvent(new Event('input'));
}));
// Drop a packet: a short form, then the packet drops onto a free branch.
// Short of QOR: one line says how much more, and it opens the wallet on Top up.
// Sent: the tree turns to the free branch, a packet flies up from the + and drops in, then a note confirms it.
function dropped(slot) {
  view.setFocus(slot);
  play('pop', 0.3);
  setTimeout(() => {
    const from = $('drop').getBoundingClientRect(), to = view.screenPos(slot);
    const env = Object.assign(document.createElement('div'), { className: 'fly' });
    document.body.append(env);
    const x0 = from.left + from.width / 2 - 14, y0 = from.top, x1 = to.x - 14, y1 = to.y - 20;
    const fly = env.animate([
      { transform: `translate(${x0}px,${y0}px) scale(.6) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${x0 - 20}px,${y0 - 70}px) scale(1) rotate(-8deg)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${(x0 + x1) / 2}px,${Math.min(y0, y1) - 80}px) scale(.9) rotate(6deg)`, opacity: 1, offset: 0.65 },
      { transform: `translate(${x1}px,${y1}px) scale(.5) rotate(0deg)`, opacity: 0 },
    ], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1000, easing: 'cubic-bezier(.45,0,.25,1)' });
    fly.onfinish = () => {
      env.remove();
      view.respawn(slot, PACKETS[slot]);
      play('land', 0.4);
      setTimeout(() => currentIndex == null && view.setFocus(null), 3200);
    };
  }, 900);
}
function toast(html, addr) {
  document.querySelector('.toast')?.remove();
  const t = Object.assign(document.createElement('div'), { className: 'toast', role: 'status' });
  t.innerHTML = html + (addr ? '<button type="button">Copy link</button>' : '');
  if (addr) t.querySelector('button').onclick = (e) => { navigator.clipboard?.writeText(`${location.origin}${location.pathname}#p=${addr}`); e.target.textContent = 'Copied'; };
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 6000);
  setTimeout(() => t.remove(), 6600);
}
const balLine = () => {
  const amt = parseFloat($('mkAmt').value) || 0, need = amt - spendable();
  $('mkBal').textContent = need > 1e-9 ? '' : `Balance ${balance.toFixed(3)} QOR`;
  $('mkNeed').hidden = !(need > 1e-9);
  $('mkNeed').innerHTML = `<span>Top up ${+need.toFixed(3)} QOR or more to send</span><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5"/></svg>`;
};
const openDeposit = async () => {
  setMake(false);
  if (noWallet()) await createWallet();
  setPurse(true);
  if ($('dep').hidden) $('depBtn').click();
};
const make = $('make');
$('mkNeed').onclick = openDeposit;
$('mkAmt').addEventListener('input', balLine);
const setMake = (open) => {
  make.inert = !open;
  $('drop').setAttribute('aria-expanded', open);
  document.body.classList.toggle('making', open);
  if (!open) return;
  document.body.classList.add('quiet');
  closeCard(); setBoard(false); setPurse(false);
  balLine();
  if (!$('mkNote').value) nextNote();
  $('mkMsg').textContent = '';
};
$('drop').onclick = () => setMake(make.inert);
$('makeClose').onclick = () => setMake(false);
document.addEventListener('pointerdown', (e) => { if (!make.inert && !make.contains(e.target) && !$('drop').contains(e.target)) setMake(false); });
make.querySelectorAll('.quick button').forEach((b) => (b.onclick = () => (($('mkAmt').value = (+b.dataset.q).toFixed(3)), balLine())));
const pressed = (seg) => [...$(seg).children].find((b) => b.getAttribute('aria-pressed') === 'true').textContent;
for (const seg of ['mkEnds', 'mkLock']) [...$(seg).children].forEach((b) => (b.onclick = () => {
  [...$(seg).children].forEach((o) => o.setAttribute('aria-pressed', o === b));
  if (seg === 'mkLock') showLib(b.textContent);
}));
const SECONDS = { '15 min': 900, '1 h': 3600, '6 h': 21600 };
make.onsubmit = async (e) => {
  e.preventDefault();
  const amt = parseFloat($('mkAmt').value), lock = pressed('mkLock'), msg = $('mkMsg');
  const ask = $('mkAsk').value.trim(), ans = $('mkAns').value.trim();
  const slot = freeSlot();
  if (!me) return openDeposit();
  if (!(amt >= 0.01)) return (msg.textContent = 'Put in at least 0.01 QOR.');
  if (amt > spendable() + 1e-9) return openDeposit();
  if (lock !== 'None' && (!ask || !ans)) return (msg.textContent = 'Add a question and its answer.');
  if (slot < 0) return (msg.textContent = 'Every branch is taken right now. Try again in a minute.');
  const note = $('mkNote').value.trim() || 'Good luck.';
  const rec = (await import('./drop.js')).newPacket({ gift: amt, seconds: SECONDS[pressed('mkEnds')], note, kind: lock === 'None' ? null : lock, question: lock === 'None' ? null : ask, answer: lock === 'None' ? null : ans, sender: me.evm });
  PACKETS[slot] = { sealing: true, from: 'You', note, left: amt, grabs: 0, ends: '' };
  dropped(slot);
  sealing(rec, slot);
  const w = $('wallet');
  w.querySelector('.plus')?.remove();
  w.append(Object.assign(document.createElement('span'), { className: 'plus minus', textContent: `-${amt.toFixed(3)}` }));
  setMake(false);
  make.reset();
  $('mkAmt').value = '1.000';
  $('mkQ').hidden = true;
  $('picker').hidden = true;
  libKind = null;
  setOwn(false);
  [...$('mkEnds').children].forEach((b, i) => b.setAttribute('aria-pressed', i === 2));
  [...$('mkLock').children].forEach((b, i) => b.setAttribute('aria-pressed', i === 0));
};
// Sealing runs in the background; the packet hangs dim with a step count until it is open for grabs.
const sealNote = (k) => {
  let t = document.querySelector('.toast.seal');
  if (!t) document.querySelector('.toast')?.remove(), (t = Object.assign(document.createElement('div'), { className: 'toast seal', role: 'status' })), document.body.append(t);
  t.innerHTML = `<span><b class="ink">Sealing your packet</b>Step ${k} of 6. Keep this tab open.</span>`;
};
async function sealing(rec, slot) {
  sealNote(1);
  try {
    // The slot is claimed as soon as the address is known, so a refresh never hangs the packet twice.
    const addr = await (await import('./drop.js')).seal(rec, me, (k, a) => (sealNote(k), slotOf.set(a, slot)));
    keyed = true;
    // Already hanging elsewhere (registered before this tab last closed): that branch keeps it.
    const at = slotOf.get(addr);
    if (at != null && at !== slot) (PACKETS[slot] = empty()), view.fall(slot), (slot = at);
    slotOf.set(addr, slot);
    // The RPC can lag a block or two behind the relay's receipt.
    for (let k = 0; k < 8 && PACKETS[slot].sealing; k++) await refresh(), PACKETS[slot].sealing && (await sleep(1500));
    view.ping(slot);
    play('land', 0.4);
    toast(`<span><b>Packet dropped</b>${rec.gift.toFixed(3)} QOR is on the tree, sealed with a post-quantum key</span>`, addr);
    feedLine(`<b class="you">You</b> hung a packet with ${rec.gift.toFixed(3)} QOR`);
  } catch (err) {
    for (const [a, i] of slotOf) if (i === slot) slotOf.delete(a);
    PACKETS[slot] = empty();
    view.fall(slot);
    toast(`<span><b class="ink">Not sealed yet</b>${err.message.split(' (')[0]}. It carries on when you reload.</span>`);
  }
}
// The tree follows the chain: open packets drop onto free branches, ended ones fall off, and payouts show in the feed.
const slotOf = new Map();
const paidLine = (x) => `<b>${who(x.grabber)}</b> grabbed ${x.amount.toFixed(3)} QOR from ${pot.packets.get(x.packet)?.from ?? 'a packet'}`;
let first = true, running = null, resumed = false;
// One refresh at a time, so the same events are never counted twice.
const refresh = () => (running ??= update().finally(() => (running = null)));
async function update() {
  const paid = await sync(evm).catch(() => null);
  if (!paid) return;
  // On the first load, wait until the tree has grown before hanging anything.
  if (first) await sleep(Math.max(0, 2400 - performance.now()));
  for (const [addr, i] of slotOf) {
    const p = pot.packets.get(addr);
    if (p && PACKETS[i] !== p && !p.closed) (PACKETS[i] = p), view.update(i, p);
    if (!p?.closed || i === currentIndex) continue;
    slotOf.delete(addr);
    PACKETS[i] = empty();
    view.fall(i);
  }
  const open = [...pot.packets.values()].filter((p) => !p.closed && !slotOf.has(p.addr)).sort((a, b) => b.left - a.left);
  for (const p of open) {
    const i = freeSlot();
    if (i < 0) break;
    PACKETS[i] = p;
    slotOf.set(p.addr, i);
    view.respawn(i, p);
  }
  const news = first ? pot.paid.slice(-1) : paid.filter((x) => x.grabber !== evm);
  for (const x of news) {
    feedLine(paidLine(x));
    if (!first && slotOf.has(x.packet)) view.ping(slotOf.get(x.packet));
  }
  if (first && wanted) {
    if (slotOf.has(wanted)) setTimeout(() => view.pick(slotOf.get(wanted)), 800);
    else history.replaceState(null, '', location.pathname + location.search), toast('<span><b class="ink">This packet is gone</b>It was emptied or ran out of time. Try another on the tree.</span>');
  }
  // Packets left half-sealed by a closed tab carry on.
  // The drop code (and its signing code) only loads if a sealing was left unfinished.
  let pending = false;
  try { pending = (localStorage.getItem('qp-seal') ?? '[]') !== '[]'; } catch {}
  if (me && !resumed && (resumed = true) && pending) for (const rec of (await import('./drop.js')).unsealed()) {
    const i = freeSlot();
    if (i < 0) break;
    PACKETS[i] = { sealing: true, from: 'You', note: rec.note, left: rec.gift, grabs: 0, ends: '' };
    view.respawn(i, PACKETS[i]);
    sealing(rec, i);
  }
  first = false;
  stats();
  if (!board.inert) showTab();
}
(async function loop() {
  await refresh();
  // Older history is read soon after, until it is all in; a short pause keeps a failing RPC from being hammered.
  setTimeout(loop, pot.full ? 4000 : 500);
})();
// The open card keeps its numbers live.
setInterval(() => {
  if (!current || sheet.hidden) return;
  $('left').textContent = `${current.left.toFixed(3)} QOR`;
  $('grabs').textContent = current.grabs;
  $('ends').textContent = current.deadline ? endsIn(current.deadline) : current.ends;
  $('ends').classList.toggle('soon', !!current.urgent);
}, 1000);
// Escape closes whatever is open.
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!draw.hidden) return $('again').hidden || $('again').click();
  setMake(false); setPurse(false); setBoard(false); closeCard();
});
