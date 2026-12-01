import * as THREE from 'three';
import { mountTree } from './tree.js';
import { myWallet, balanceOf, sendQor, ensureKey, nativeAddress, feeOf, CHAIN_ID } from './wallet.js';
import { MsgSend } from 'cosmjs-types/cosmos/bank/v1beta1/tx';

const mat = (c, em) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, emissive: em ?? '#000000' });
const STYLE = { material: mat, fog: '#cdd3d4', shadow: 'rgba(40,50,55,0.4)',
  bark: '#2f2622', petals: ['#f3a6b8', '#f8c9d3', '#ec8aa2', '#fde8ec'], red: '#c4122f', aura: 'rgba(255,214,150,0.6)', gold: '#e9c46a', string: '#5a2b2b',
  field: '#7d8c69', grass: ['#5f7a4a', '#76904f', '#4f6a40', '#8aa260'],
  sky: '#e6ecef', ground: '#6b5d55', hemi: 1.8, sun: 1.3 };
const PACKETS = [
  { from: '0x6B77…0519', note: 'For whoever finds this first.', left: 1.842, grabs: 6, ends: '41 min' },
  { from: '0x91aC…7f20', note: 'Lunch money, take a bit.', left: 0.512, grabs: 3, ends: '8 min' },
  { from: 'Qpack bot', note: 'There is always one open.', left: 2.0, grabs: 0, ends: '58 min' },
  { from: '0x3E0d…b114', note: 'Answer and grab.', left: 3.25, grabs: 11, ends: '5 h', lock: 'What has keys but opens no locks?', answer: 'piano' },
  { from: '0xA7f2…09c1', note: 'Good luck on the exam.', left: 0.96, grabs: 2, ends: '52 min', sponsored: true },
  { from: '0x2b4E…e8d3', note: 'Small one.', left: 0.081, grabs: 14, ends: '3 min' },
  { from: '0x5c19…44aa', note: 'From the Hanoi team.', left: 6.4, grabs: 21, ends: '6 h' },
  { from: '0xD03b…1e7f', note: 'Split it fairly. Or not.', left: 1.205, grabs: 4, ends: '1 h' },
  { from: '0x77e1…c2b0', note: 'Happy Monday.', left: 0.37, grabs: 1, ends: '22 min' },
  { from: '0x1f0a…9b3c', note: 'Coffee is on me.', left: 0.25, grabs: 2, ends: '9 min' },
  { from: '0xC4d2…5e11', note: 'Solve it.', left: 1.5, grabs: 5, ends: '1 h', lock: 'What is 7 times 8, minus 6?', answer: '50' },
  { from: '0x8a3F…00d7', note: 'For the night shift.', left: 0.74, grabs: 3, ends: '33 min' },
  { from: '0xE91c…6a42', note: 'One for the road.', left: 2.6, grabs: 9, ends: '6 h' },
  { from: '0x46b0…ddc1', note: 'Thanks for testing.', left: 0.12, grabs: 6, ends: '4 min' },
  { from: '0x9d27…a810', note: 'Rent day.', left: 3.9, grabs: 12, ends: '5 h' },
  { from: '0x0b6e…71f4', note: 'Guess the word.', left: 0.66, grabs: 2, ends: '40 min', lock: '🌞 + 🌻', answer: 'sunflower', lockName: 'Emoji lock' },
  { from: '0x52aa…3c09', note: 'For the group chat.', left: 1.08, grabs: 7, ends: '1 h' },
  { from: '0xF7c8…e2d5', note: 'Tiny but real.', left: 0.04, grabs: 9, ends: '2 min' },
];
// Packets in their last five minutes shake on the tree.
for (const p of PACKETS) p.urgent = /^\d+ min$/.test(p.ends) && parseInt(p.ends) <= 5;
// Spare branches stay empty until someone hangs a new packet.
for (let i = 0; i < 6; i++) PACKETS.push({ gone: true, from: '', note: '', left: 0, grabs: 0, ends: '' });
const $ = (id) => document.getElementById(id);
// Every grab opens a packet; the sample starts from a running total.
let openedCount = 1284;
// Packets you dropped, with what is left in each.
const MYPACKS = [];
let plainList = null;
const stats = () => {
  plainList?.();
  $('sentBox').hidden = !MYPACKS.length;
  $('sent').innerHTML = MYPACKS.map((p) => `<li><span>${p.left.toFixed(3)} of ${p.total.toFixed(3)} QOR left<small>${p.grabs} grab${p.grabs === 1 ? '' : 's'}${p.gone ? '' : `, ends in ${p.ends}`}</small></span><span>${p.gone ? '<em>Emptied</em>' : ''}</span></li>`).join('');
  $('statOpened').textContent = openedCount.toLocaleString('en-GB');
  const live = PACKETS.filter((p) => !p.gone);
  $('statPackets').textContent = live.length;
  $('statQor').textContent = live.reduce((a, p) => a + p.left, 0).toFixed(1);
};
stats();
// A share under 0.05 QOR left over is paid out with it, so the packet empties.
const shareOf = (p) => { const s = p.left * (0.05 + Math.random() * 0.25); return p.left - s < 0.05 ? p.left : s; };
const feedLine = (html) => ($('feed').innerHTML = `<span>${html}</span>`);
const MINE = [];
let SENT = 0;
// The headline shows once, from 0.5 s to about 20 s, or until a packet is opened.
setTimeout(() => document.body.classList.add('quiet'), 20000);
const LUCKY = [['0x2b4E…e8d3', 1.204], ['0x9d27…a810', 0.988], ['0x46b0…ddc1', 0.731], ['0x77e1…c2b0', 0.52], ['0xC4d2…5e11', 0.414]];
const SENDERS = [['0x5c19…44aa', 12.4], ['0x9d27…a810', 8.9], ['Qpack bot', 6.0], ['0xE91c…6a42', 4.6], ['0x3E0d…b114', 3.25]];
const GRABBERS = [['0x9d27…a810', 41], ['0x2b4E…e8d3', 37], ['0x46b0…ddc1', 29], ['0x8a3F…00d7', 22], ['0x77e1…c2b0', 18]];
const TABS = [[LUCKY, 'Biggest single grab', (q) => `${q.toFixed(3)} QOR`], [SENDERS, 'Most QOR put in packets', (q) => `${q.toFixed(3)} QOR`], [GRABBERS, 'Most grabs', (q) => `${q} grab${q === 1 ? '' : 's'}`]];
let tab = 0;
// Your own standing closes every list; below the top five the rank is estimated from the sample.
const yours = (k) => [MINE.reduce((a, g) => Math.max(a, g[1]), 0), SENT, MINE.length][k];
const rankOf = (list, v) => {
  if (!(v > 0)) return '–';
  const above = list.filter(([, q]) => q > v).length;
  return above < list.length ? above + 1 : list.length + 1 + Math.round(((list.at(-1)[1] - v) / list.at(-1)[1]) * 60);
};
const showTab = (k = tab) => {
  tab = k;
  document.querySelectorAll('.tabs button').forEach((b, i) => b.setAttribute('aria-selected', i === k));
  $('tabNote').textContent = TABS[k][1];
  const [list, , fmt] = TABS[k], v = yours(k);
  $('ranks').innerHTML = list.map(([who, q], i) => `<li><i>${i + 1}</i><span>${who}</span><span>${fmt(q)}</span></li>`).join('')
    + `<li class="me"><i>${rankOf(list, v)}</i><span>You</span><span>${fmt(v)}</span></li>`;
};
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => showTab(+b.dataset.tab)));
showTab(0);
const board = $('board'), purse = $('purse');
const setBoard = (open) => { board.inert = !open; $('boardToggle').setAttribute('aria-expanded', open); };
const setPurse = (open) => { purse.inert = !open; $('wallet').setAttribute('aria-expanded', open); if (open) closeCard(); };
$('boardToggle').onclick = () => (showTab(), setBoard(board.inert));
$('boardClose').onclick = () => setBoard(false);
$('wallet').onclick = () => setPurse(purse.inert);
$('purseClose').onclick = () => setPurse(false);
// Wallet actions: one pane open at a time.
const panes = document.querySelectorAll('.acts button');
panes.forEach((b) => (b.onclick = () => {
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
$('reveal').onclick = () => { const k = $('pk').classList.toggle('blur'); $('reveal').textContent = k ? 'Show key' : 'Hide key'; if (!k) hideWarn(); };
// A withdraw cannot be undone, so it asks once more before sending.
let wdArmed = false;
const wdDisarm = () => { wdArmed = false; $('wd').querySelector('.go').textContent = 'Withdraw'; $('wdMsg').textContent = ''; };
$('wdTo').oninput = $('wdAmt').oninput = wdDisarm;
// A send pays its own fee, plus a one-off fee the first time to register the wallet's post-quantum key.
let keyed = false;
const spendable = () => Math.max(0, Math.floor((balance - feeOf(200_000) - (keyed ? 0 : feeOf(400_000))) * 1000) / 1000);
$('wdMax').onclick = () => (($('wdAmt').value = spendable().toFixed(3)), wdDisarm());
$('wd').onsubmit = async (e) => {
  e.preventDefault();
  const raw = $('wdTo').value.trim(), to = nativeAddress(raw), amt = parseFloat($('wdAmt').value), msg = $('wdMsg');
  msg.className = 'hint bad';
  if (!me || busy) return;
  if (!to) return (msg.textContent = 'That is not a valid address.');
  if (!(amt > 0) || amt > spendable() + 1e-9) return (msg.textContent = `Enter an amount up to ${spendable().toFixed(3)} QOR.`);
  if (!wdArmed) {
    wdArmed = true;
    msg.className = 'hint';
    msg.textContent = `Send ${amt.toFixed(3)} QOR to ${raw.slice(0, 6)}…${raw.slice(-4)}? This can't be undone.`;
    return ($('wd').querySelector('.go').textContent = 'Confirm withdraw');
  }
  wdDisarm();
  busy = true;
  msg.className = 'hint';
  msg.textContent = 'Sending…';
  try {
    if (!keyed) await ensureKey(me), (keyed = true);
    await sendQor(me, to, amt);
    msg.className = 'hint ok';
    msg.textContent = `Sent ${amt.toFixed(3)} QOR to ${raw.slice(0, 6)}…${raw.slice(-4)}.`;
    $('wdAmt').value = '';
  } catch (err) {
    msg.textContent = `Not sent: ${err.message}`;
  }
  busy = false;
  poll();
};
// Deposit from QoreX: the wallet builds, hybrid-signs and sends a transfer to this browser's wallet.
const qx = () => globalThis.qorex?.native;
$('qorex').onclick = () => {
  if (!qx()?.capabilities?.includes?.('signAndBroadcast')) return ($('depMsg').innerHTML = 'QoreX is not here. Install the <a href="https://docs.qorechain.io/qorex/overview/" target="_blank" rel="noopener">QoreX extension</a>, or update it.');
  $('qorex').hidden = true;
  $('qxRow').hidden = false;
  $('qxAmt').focus();
};
$('qxGo').onclick = async () => {
  const amt = parseFloat($('qxAmt').value), p = qx();
  if (!(amt > 0)) return;
  try {
    await p.enable(CHAIN_ID);
    const from = (await p.getKey(CHAIN_ID)).bech32Address;
    const value = MsgSend.encode(MsgSend.fromPartial({ fromAddress: from, toAddress: me.cosmos, amount: [{ denom: 'uqor', amount: String(Math.round(amt * 1e6)) }] })).finish();
    const r = await p.signAndBroadcast({ chainId: CHAIN_ID, messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value }], memo: 'Qpack deposit' });
    if (r.code !== 0) throw new Error(`refused with code ${r.code}`);
    $('depMsg').textContent = 'Sent from QoreX. It shows up in a few seconds.';
  } catch (err) {
    if (/rejected/i.test(err.message)) return;
    $('depMsg').textContent = /testnet|diana|chain/i.test(err.message) ? 'Switch QoreX to testnet, then try again.' : `Not sent: ${err.message}`;
  }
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
let balance = 0, me = null, busy = false, hold = false, seen = false;
const showBal = () => ($('bal').textContent = $('bal2').textContent = balance.toFixed(3));
async function poll() {
  if (!me || hold) return;
  const now = await balanceOf(me.evm).catch(() => balance);
  if (hold) return;
  if (seen && now > balance + 1e-6) land(now - balance), play('land', 0.5);
  else balance = now, showBal();
  seen = true;
}
myWallet().then((a) => {
  me = a;
  $('addr').textContent = a.cosmos;
  $('pk').textContent = a.mnemonic;
  poll();
  setInterval(poll, 4000);
});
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
document.documentElement.style.setProperty('--gold', STYLE.gold);
document.documentElement.style.setProperty('--tassel', STYLE.tassel ?? STYLE.red);
function pickCard(p, i, look) {
  current = p;
  currentIndex = i;
  view.setFocus(i);
  // The card takes the packet's own shape, gold work, tassel and aura.
  const wide = look.w > look.h * 1.2;
  sheet.className = `sheet style-${look.style}${wide ? ' wide' : ''}${look.tassel ? ' has-tassel' : ''}${p.sponsored ? ' sponsored' : ''}`;
  sheet.style.setProperty('--w', `${Math.round(wide ? 450 : 250 + look.w * 290)}px`);
  sheet.style.setProperty('--r', (look.h / look.w).toFixed(2));
  const env = sheet.querySelector('.env');
  env.style.animation = 'none'; env.offsetWidth; env.style.animation = '';
  $('from').textContent = `From ${p.from}`;
  $('lockName').textContent = p.lockName ?? /[0-9] times|minus|plus/.test(p.lock ?? '') ? 'Maths lock' : /Emoji/.test(p.lock ?? '') ? 'Emoji lock' : 'Riddle lock';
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
  history.replaceState(null, '', `#p=${i}`);
}
// Without WebGL the packets show as a plain list; grabbing and dropping work the same.
function plainView() {
  document.body.classList.add('no-gl');
  const look = { w: 1, h: 1.35, style: 1 }, ol = $('plain').querySelector('ol');
  plainList = () => (ol.innerHTML = PACKETS.map((p, i) => p.gone ? '' : `<li><button type="button" data-i="${i}"><span>${p.note}<small>From ${p.from}, ends in ${p.ends}</small></span><b>${p.left.toFixed(3)} QOR</b></button></li>`).join(''));
  ol.onclick = (e) => { const b = e.target.closest('button'); if (b) pickCard(PACKETS[+b.dataset.i], +b.dataset.i, look); };
  plainList();
  const noop = () => {};
  return { grab: noop, reveal: noop, reset: noop, setFocus: noop, ping: noop, fall: noop, respawn: noop, celebrate: noop, pick: (i) => pickCard(PACKETS[i], i, look), screenPos: () => ({ x: innerWidth / 2, y: innerHeight / 3 }) };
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
const norm = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, '');
$('grab').onclick = () => {
  if (current.lock && norm($('answer').value) !== norm(current.answer)) {
    const box = $('lock');
    box.classList.remove('wrong'); box.offsetWidth; box.classList.add('wrong');
    $('ansMsg').textContent = 'Not quite. Try again.';
    return;
  }
  sheet.hidden = true;
  document.body.classList.remove('picked');
  draw.hidden = false;
  document.body.classList.add('drawing');
  view.grab(currentIndex);
  $('big').classList.remove('won');
  $('again').hidden = true;
  const packet = current, i = currentIndex, before = packet.left, share = shareOf(packet), emptied = share === before;
  const fails = location.search.includes('fail');
  packet.yours = true;
  $('big').classList.remove('missed');
  $('s3').textContent = 'Paid';
  $('s3').classList.remove('bad');
  let n = 8;
  setBoard(false); setPurse(false);
  step(0);
  $('big').textContent = n;
  $('sub').innerHTML = `${QTUMD} is drawing your share`;
  const tick = setInterval(() => {
    n -= 1;
    if (n === 7) step(1);
    if (n > 0) return ($('big').textContent = n);
    clearInterval(tick);
    step(2);
    // A draw can lose the race: someone took the last of it first. Nothing is spent.
    if (fails) {
      view.reset();
      $('big').textContent = 'Missed';
      $('big').classList.add('missed');
      $('big').style.animation = 'none'; $('big').offsetWidth; $('big').style.animation = '';
      $('sub').textContent = 'Someone took the last of it first. Nothing was spent.';
      $('s3').textContent = 'Not paid';
      $('s3').classList.remove('on');
      $('s3').classList.add('bad');
      packet.yours = false;
      $('again').hidden = false;
      return;
    }
    $('big').textContent = '';
    view.reveal();
    play('pop', 0.45);
    // The burst plays first, then the share lands.
    setTimeout(() => {
      $('big').innerHTML = `${share.toFixed(3)}<small>QOR</small>`;
      $('big').classList.add('won');
      $('big').style.animation = 'none'; $('big').offsetWidth; $('big').style.animation = '';
      $('sub').textContent = emptied ? 'The last of it. This packet is now empty.' : `${((share / before) * 100).toFixed(1)}% of what was left`;
      packet.left -= share; packet.grabs += 1; openedCount += 1;
      MINE.unshift([packet.from, share, share / before]);
      $('mine').innerHTML = MINE.slice(0, 6).map(([from, q, k]) => `<li class="you"><span>${q.toFixed(3)} QOR<small>${(k * 100).toFixed(1)}% of ${from}'s packet</small></span><span>${k === 1 ? '<em>Emptied</em>' : ''}</span></li>`).join('');
      feedLine(`<b class="you">You</b> grabbed ${share.toFixed(3)} QOR from ${packet.from}`);
      if (emptied) gone(i, packet);
      stats();
      setTimeout(() => credit(share), 700);
    }, 600);
  }, 1000);
};
$('again').onclick = () => { draw.hidden = true; document.body.classList.remove('drawing'); view.reset(PACKETS[currentIndex].gone); current = currentIndex = null; };
// Share: the open packet's link sits in the address bar and copies with one tap.
$('share').onclick = () => {
  navigator.clipboard?.writeText(location.href);
  sheet.querySelector('.copied')?.remove();
  sheet.querySelector('.env').append(Object.assign(document.createElement('span'), { className: 'copied', textContent: 'Link copied' }));
};
const opened = /^#p=(\d+)$/.exec(location.hash);
if (opened && PACKETS[+opened[1]] && !PACKETS[+opened[1]].gone) setTimeout(() => view.pick(+opened[1]), 3200);
else if (opened) {
  history.replaceState(null, '', location.pathname + location.search);
  setTimeout(() => toast('<span><b class="ink">This packet is gone</b>It was emptied or ran out of time. Try another on the tree.</span>'), 2600);
}
// An emptied packet leaves the tree; the bot hangs a new one in its place later.
const BOT_NOTES = ['There is always one open.', 'Fresh one, help yourself.', 'Another for the tree.'];
function gone(i, p) {
  p.gone = true;
  setTimeout(() => {
    if (PACKETS[i] !== p) return;
    PACKETS[i] = { from: 'Qpack bot', note: BOT_NOTES[(Math.random() * 3) | 0], left: 2.0, grabs: 0, ends: '1 h' };
    view.respawn(i, PACKETS[i]);
    feedLine(`<b>Qpack bot</b> hung a new packet with 2.000 QOR`);
    stats();
  }, 24000);
}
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
// Short of QOR: one line says how much more, and it opens the wallet on Deposit.
// Sent: the tree turns to the free branch, a packet flies up from the + and drops in, then a note confirms it.
function dropped(slot, amt) {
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
      setTimeout(() => view.ping(slot), 900);
      play('land', 0.4);
      toast(`<span><b>Packet dropped</b>${amt.toFixed(3)} QOR is on the tree</span>`, slot);
      setTimeout(() => currentIndex == null && view.setFocus(null), 3200);
    };
  }, 900);
}
function toast(html, slot) {
  document.querySelector('.toast')?.remove();
  const t = Object.assign(document.createElement('div'), { className: 'toast', role: 'status' });
  t.innerHTML = html + (slot == null ? '' : '<button type="button">Copy link</button>');
  if (slot != null) t.querySelector('button').onclick = (e) => { navigator.clipboard?.writeText(`${location.origin}${location.pathname}#p=${slot}`); e.target.textContent = 'Copied'; };
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 6000);
  setTimeout(() => t.remove(), 6600);
}
const balLine = () => {
  const amt = parseFloat($('mkAmt').value) || 0, short = amt - balance;
  $('mkBal').textContent = short > 1e-9 ? '' : `Balance ${balance.toFixed(3)} QOR`;
  $('mkNeed').hidden = !(short > 1e-9);
  $('mkNeed').innerHTML = `<span>Deposit ${+short.toFixed(3)} QOR or more to send</span><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5"/></svg>`;
  $('mkNeed').setAttribute('aria-label', 'Open wallet to deposit');
};
const openDeposit = () => {
  setMake(false);
  setPurse(true);
  if ($('dep').hidden) document.querySelector('[data-pane=dep]').click();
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
document.querySelectorAll('.quick button').forEach((b) => (b.onclick = () => (($('mkAmt').value = (+b.dataset.q).toFixed(3)), balLine())));
const pressed = (seg) => [...$(seg).children].find((b) => b.getAttribute('aria-pressed') === 'true').textContent;
for (const seg of ['mkEnds', 'mkLock']) [...$(seg).children].forEach((b) => (b.onclick = () => {
  [...$(seg).children].forEach((o) => o.setAttribute('aria-pressed', o === b));
  if (seg === 'mkLock') showLib(b.textContent);
}));
make.onsubmit = (e) => {
  e.preventDefault();
  const amt = parseFloat($('mkAmt').value), lock = pressed('mkLock'), ask = $('mkAsk').value.trim(), msg = $('mkMsg');
  const slot = PACKETS.findIndex((p) => p.gone);
  if (!(amt >= 0.01)) return (msg.textContent = 'Put in at least 0.01 QOR.');
  if (amt > balance + 1e-9) return openDeposit();
  if (lock !== 'None' && (!ask || !$('mkAns').value.trim())) return (msg.textContent = 'Add a question and its answer.');
  if (slot < 0) return (msg.textContent = 'Every branch is taken right now. Try again in a minute.');
  PACKETS[slot] = { from: 'You', note: $('mkNote').value.trim() || 'Good luck.', left: amt, grabs: 0, ends: pressed('mkEnds'), lock: lock === 'None' ? undefined : ask, answer: $('mkAns').value.trim(), lockName: `${lock} lock`, total: amt };
  MYPACKS.unshift(PACKETS[slot]);
  dropped(slot, amt);
  balance -= amt;
  SENT += amt;
  $('bal').textContent = $('bal2').textContent = balance.toFixed(3);
  const w = $('wallet');
  w.querySelector('.plus')?.remove();
  w.append(Object.assign(document.createElement('span'), { className: 'plus minus', textContent: `-${amt.toFixed(3)}` }));
  feedLine(`<b class="you">You</b> hung a packet with ${amt.toFixed(3)} QOR`);
  stats();
  setMake(false);
  make.reset();
  $('mkAmt').value = '1.000';
  $('mkQ').hidden = true;
  $('picker').hidden = true;
  libKind = null;
  setOwn(false);
  [...$('mkEnds').children].forEach((b, i) => b.setAttribute('aria-pressed', i === 3));
  [...$('mkLock').children].forEach((b, i) => b.setAttribute('aria-pressed', i === 0));
};
// Sample activity: someone grabs every few seconds.
const WHO = ['0x2b4E…e8d3', '0x9d27…a810', '0x46b0…ddc1', '0x77e1…c2b0', '0xC4d2…5e11', '0x8a3F…00d7', '0x1f0a…9b3c', '0x52aa…3c09'];
feedLine(`<b>${WHO[0]}</b> grabbed 0.120 QOR from 0x91aC…7f20`);
(function tick() {
  setTimeout(tick, 6000 + Math.random() * 6000);
  if (document.body.classList.contains('drawing')) return;
  const open = PACKETS.map((p, i) => i).filter((i) => !PACKETS[i].gone && !PACKETS[i].lock && i !== currentIndex);
  const i = open[(Math.random() * open.length) | 0], p = PACKETS[i], share = shareOf(p), who = WHO.filter((w) => w !== p.from)[(Math.random() * 7) | 0];
  const emptied = share === p.left;
  p.left -= share; p.grabs += 1; openedCount += 1;
  if (emptied) {
    feedLine(`<b>${who}</b> took the last ${share.toFixed(3)} QOR <em>and emptied</em> ${p.from}'s packet`);
    view.fall(i);
    gone(i, p);
  } else {
    feedLine(`<b>${who}</b> grabbed ${share.toFixed(3)} QOR from ${p.from}`);
    view.ping(i);
  }
  stats();
})();
// Escape closes whatever is open.
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!draw.hidden) return $('again').hidden || $('again').click();
  setMake(false); setPurse(false); setBoard(false); closeCard();
});
