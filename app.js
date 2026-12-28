import * as L from './logic.js';
import { loadAll, write } from './db.js';
import { isSample, sampleData } from './sample.js'; // sample
import { DESIGNS, designFile } from './designs.js';
import * as push from './push.js';
import { HOLDER } from './config.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const sheet = $('#sheet');
const money = L.fmtMoney;
const today = () => L.toIso(new Date());
const newId = () => crypto.randomUUID();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Categories are no longer shown, but older data that has them is kept.

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);

let data = { cards: [], entries: [], categories: [], meta: {} };
let ui = { tab: 'manage', active: null, open: false, page: 0 }; // page: 0 details, 1 transactions
let persisted = null;
let busy = false; // a save is running
let submit = null; // handler for the open sheet

// ---------- formatting ----------
const localDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const shortDate = (s) => localDate(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const byName = (a, b) => a.name.localeCompare(b.name);
const newest = (a, b) => b.date.localeCompare(a.date) || b.at - a.at;
const paidText = (e) => (e.amount ? money(e.amount) : 'Paid');
const cardOf = (id) => data.cards.find((c) => c.id === id);
const holder = () => data.meta.holder ?? HOLDER; // an emptied name stays empty
// Pictures scanned with earlier versions are kept as "photo".
const pictureOf = (c) => c.photo || (c.design ? designFile(c.design) : null);
const digits = (c) => (c.last4 ? `•••• ${esc(c.last4)}` : '');

// Data from earlier versions can hold purchases. They stay stored but are not shown.
const payments = () => data.entries.filter((e) => e.type === 'payment');
const realCards = () => data.cards.filter((c) => !isSample(c.id)); // sample cards are never backed up
const billOf = (c) => L.currentBill(c, data.entries, today());

function dueWhen(b) {
  const days = L.daysBetween(today(), b.due);
  if (days < 0) return days === -1 ? '1 day late' : `${-days} days late`;
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

// Short status printed on the card itself.
function statusText(b) {
  if (!b) return 'No due date';
  if (b.state === 'late') return dueWhen(b);
  if (b.state === 'paid') return 'Paid';
  if (b.state === 'idle') return `Billing ${shortDate(b.to)}`; // nothing owed, so no due date
  return `Due ${shortDate(b.due)}`;
}

// Cards with something to pay come first, soonest due date in front.
const sortedCards = () => data.cards.map((c) => ({ c, idle: !L.owes(c), due: billOf(c)?.due || '9' }))
  .sort((a, b) => a.idle - b.idle || a.due.localeCompare(b.due) || byName(a.c, b.c)).map(({ c }) => c);

// ---------- views ----------
const backupDue = () => {
  const last = data.meta.lastBackup;
  return realCards().length > 0 && (!last || Date.now() - Date.parse(last) > 30 * 86400000);
};
const installNote = () => (isIPhone && !standalone ? `<p class="notice"><b>Add this to your Home Screen first.</b> In Safari, tap Share, then Add to Home Screen, and use the new icon.
  Data typed here in Safari may not carry over.</p>` : '');

function plastic(c) {
  const b = billOf(c);
  const pill = `<span class="pill ${b?.state || ''}">${statusText(b)}</span>`;
  const open = `<button type="button" data-act="card" data-id="${c.id}"`;
  if (pictureOf(c)) return `${open} class="plastic photo" aria-label="${esc(c.name)}, ${statusText(b)}"><img src="${pictureOf(c)}" alt="" draggable="false"><span class="row">${pill}</span><i class="shade"></i></button>`;
  return `${open} class="plastic ${c.color}">
    <span class="row"><b>${esc(c.name)}</b>${pill}</span>
    <span class="chip"></span><span class="row foot"><span>${esc(holder())}</span><span>${digits(c)}&nbsp;</span></span><i class="shade"></i></button>`;
}

// For keyboards and screen readers, which cannot swipe.
const menuButton = '<button type="button" class="btn sr" data-act="menu">Options</button>';
function manageView() {
  if (!data.cards.length) {
    return `<section class="body empty"><h1>No cards yet</h1>${installNote()}<p>To add one, you need its name, billing day and due day.</p>
      <p><button type="button" class="btn primary" data-act="new-card">Add card</button></p>${menuButton}</section>`;
  }
  return `<h1 class="sr">Manage</h1><section class="manage"><div class="wallet" id="wallet">${sortedCards().map(plastic).join('')}</div>
    <div id="tools" inert><button type="button" class="btn" data-act="tool-edit">Edit card</button><button type="button" class="btn" data-act="tool-remind">Set reminder</button></div>
    <div id="panel"></div>${menuButton}</section>`;
}

const paymentRow = (e) => `<button type="button" class="entry" data-act="edit-entry" data-id="${e.id}">
  <span>${shortDate(e.date)}${e.note ? `<small>${esc(e.note)}</small>` : ''}</span><b class="amt">${paidText(e)}</b></button>`;

function panelHtml(c) {
  const b = billOf(c);
  const back = `<button type="button" class="sr" data-act="shut">Back to all cards</button>${data.meta.knowsPull ? '' : '<p class="quiet hint">Tap the card for options. Pull down anywhere to go back.</p>'}`;
  if (!b) return `<p>This card needs a billing day and a due day. Tap the card, then Edit card.</p>${back}`;
  const paid = b.state === 'paid';
  const link = (act, id, text) => `<button type="button" class="link" data-act="${act}" data-id="${id}">${text}</button>`;
  const change = (text) => (b.entryId ? link('edit-entry', b.entryId, text) : text);
  // First what is owed or was paid, and when. Then the one thing to do about it. Then the facts.
  let top;
  let rows;
  if (paid) {
    top = `<div class="row"><span class="label good">✓ Paid</span>${b.mark ? link('unmark', '', 'Undo') : ''}</div>
      <p class="big">${b.amount ? money(b.amount) : 'Amount not added'}</p>
      <p class="row when"><span>For the bill due <b>${shortDate(b.due)}</b></span></p>`;
    rows = [['Amount paid', change(b.amount ? money(b.amount) : 'Add')], ['Date paid', change(shortDate(b.paidOn))],
      ['Billing dates', period(b)], ['Balance', link('balance', '', 'Add')]];
  } else {
    const idle = b.state === 'idle';
    const days = L.daysBetween(today(), b.due);
    const tone = days < 0 ? 'late' : days <= 5 ? 'soon' : '';
    top = `<div class="row"><span class="label">Balance</span>${idle ? '' : link('balance', '', 'Edit')}</div>
      <p class="big">${money(c.balance || 0)}</p>
      <p class="row when">${idle ? `<span>Next billing <b>${shortDate(b.to)}</b></span><span class="tag">Nothing to pay</span>`
    : `<span>Due <b>${shortDate(b.due)}</b></span><span class="tag ${tone}">${dueWhen(b)}</span>`}</p>`;
    rows = [['Billing dates', period(b)], ...(idle ? [['Due date', shortDate(b.due)]] : []), ['Amount paid', money(0)]];
  }
  if (pictureOf(c)) rows.push(['Card', `${esc(c.name)}${c.last4 ? `<small>${digits(c)}</small>` : ''}`]);
  const main = { paid: '', idle: '<button type="button" class="btn wide" data-act="balance">Add balance</button>' }[b.state]
    ?? '<button type="button" class="btn primary wide" data-act="mark-paid">Mark as paid</button>';
  return `<section class="sum">${top}</section>${main}<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${back}`;
}

// "Nov 30 – Dec 29, 2026". The year shows twice only when it changes in between.
function period(b) {
  const from = b.from.slice(0, 4) === b.to.slice(0, 4) ? shortDate(b.from).replace(/, \d+$/, '') : shortDate(b.from);
  const left = L.daysBetween(today(), b.to);
  return `${from} – ${shortDate(b.to)}${left < 0 ? '' : `<small>Closes ${left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`}</small>`}`;
}

// Below the open card: details and transactions side by side. Swipe or tap to switch.
const PAGES = ['Details', 'Transactions'];
function pagesHtml(c) {
  const past = payments().filter((e) => e.cardId === c.id).sort(newest);
  const list = past.map(paymentRow).join('') || '<p class="quiet hint">No transactions yet. When you mark a bill as paid, it shows here.</p>';
  return `<div class="switch" role="group" aria-label="Show"><i class="thumb"></i>${PAGES.map((name, i) => `<button type="button" data-act="page" data-id="${i}">${name}</button>`).join('')}</div>
    <div class="pages"><div class="track"><div class="page">${panelHtml(c)}</div><div class="page list">${list}</div></div></div>`;
}
function setPage(page) {
  ui.page = page;
  const panel = $('#panel');
  panel.classList.remove('sliding');
  panel.style.setProperty('--at', page);
  panel.querySelectorAll('.switch button').forEach((el, i) => el.setAttribute('aria-pressed', i === page));
  panel.querySelectorAll('.page').forEach((el, i) => { el.inert = i !== page; });
}

// ---------- 3D card stack ----------
// "pos" says which card is in front: 1.5 is halfway between the second and third.
// Each card follows it with its own small delay, so the stack moves like separate
// cards and not one block. On release, every card's whole movement is worked out
// once and handed to the phone's graphics system, so it stays smooth.
const STEP = 150; // how far to swipe per card
const OPEN_TOP = 12;
const flat = matchMedia('(prefers-reduced-motion: reduce)');
let stack = null; // the cards on screen and their sizes, measured once
let pos = 0;
let frame = 0;
let run = null; // the movement being played: { path, start, moves }

// A smooth curve through evenly spaced points, so nothing changes speed abruptly.
function curve(first, ys) {
  const step = ys.slice(1).map((y, i) => y - ys[i]);
  const slope = ys.map((_, i) => {
    const [a, b] = [step[i - 1] ?? 0, step[i] ?? 0];
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  });
  return (x) => {
    const at = Math.max(0, Math.min(ys.length - 1, x - first));
    const i = Math.min(ys.length - 2, Math.floor(at));
    const t = at - i;
    const u = 1 - t;
    return ys[i] * u * u * (1 + 2 * t) + slope[i] * t * u * u + ys[i + 1] * t * t * (3 - 2 * t) - slope[i + 1] * t * t * u;
  };
}
// By distance from the front: -4 to -1 lie behind, 1 to 4 are still to come.
const BEHIND = [0, 38, 72, 100, 114]; // how far each card behind peeks out
const AHEAD = 58; // the same for cards still to come
const tiltAt = curve(-4, [6, 6, 6, 6, 0, -26, -26, -26, -26]);
const scaleAt = curve(-4, [0.76, 0.82, 0.88, 0.94, 1, 0.95, 0.95, 0.95, 0.95]);
const darkAt = curve(-4, [0.54, 0.54, 0.36, 0.18, 0, 0, 0, 0, 0]);

function setPose(item, y, tilt, scale, opacity, dark = 0) {
  const look = poseStyle(y, tilt, scale, opacity, dark);
  if (item.transform !== look.transform) item.el.style.transform = item.transform = look.transform;
  if (item.opacity !== look.opacity) item.el.style.opacity = item.opacity = look.opacity;
  if (item.dark !== look.dark) item.shade.style.opacity = item.dark = look.dark;
}
const poseStyle = (y, tilt, scale, opacity, dark) => ({
  transform: `perspective(900px) translate3d(0,${y.toFixed(2)}px,0) rotateX(${flat.matches ? 0 : tilt.toFixed(2)}deg) scale(${scale.toFixed(4)})`,
  opacity: Math.max(0, Math.min(1, opacity)),
  dark: +dark.toFixed(3),
});

// Where the front card sits so the whole visible stack is centered on the screen.
function centered(index, count, h, room) {
  const above = BEHIND[Math.min(index, 3)];
  const ahead = Math.min(count - 1 - index, 3);
  if (!ahead) return Math.max(OPEN_TOP + above, (room - h + above) / 2);
  // The lowest card leans back, which draws it shorter and a little higher.
  const lean = (26 * Math.PI) / 180;
  const shrink = 900 / (900 + h * 0.95 * Math.sin(lean));
  const reach = h + 14 + (ahead - 1) * AHEAD + h * 0.95 * Math.cos(lean);
  return Math.max(OPEN_TOP + above, (room + above - reach * shrink) / (1 + shrink));
}

// Where card i belongs when "where" is in front.
function layout(i, where) {
  const { items, topAt, dropAt } = stack;
  const at = Math.max(0, Math.min(items.length - 1, where));
  const over = where - at; // pulled past the first or last card
  const d = i - at;
  return [topAt(at) - over * STEP + dropAt(d), tiltAt(d), scaleAt(d), 4 - Math.abs(d), darkAt(d)];
}
function place(at) {
  pos = at;
  for (const item of stack.items) item.at = at;
}

function pose() {
  frame = 0;
  if (!stack) return;
  const { items, h, height } = stack;
  if (ui.open) {
    const index = items.findIndex(({ id }) => id === ui.active);
    items.forEach((item, i) => {
      if (i === index) setPose(item, OPEN_TOP, 0, 1, 1);
      else if (i < index) setPose(item, -h - 40, 20, 0.9, 0);
      else setPose(item, height + 40, -26, 0.95, 0);
    });
    return;
  }
  items.forEach((item, i) => setPose(item, ...layout(i, item.at)));
  setFront(items[Math.max(0, Math.min(items.length - 1, Math.round(pos)))]);
}
function setFront(item) {
  if (stack.front === item) return;
  stack.front?.el.removeAttribute('aria-current');
  item.el.setAttribute('aria-current', 'true');
  stack.front = item;
  ui.active = item.id;
}

// While swiping, the front card stays with the finger and the others trail it.
let last = 0;
function follow(now) {
  const passed = Math.min(50, now - last);
  last = now;
  let moving = false;
  stack.items.forEach((item, i) => {
    const lag = flat.matches ? 0 : Math.min(3, Math.abs(i - pos)) * 24;
    item.at += (pos - item.at) * (lag < 1 ? 1 : 1 - Math.exp(-passed / lag));
    if (Math.abs(pos - item.at) > 0.0005) moving = true; else item.at = pos;
  });
  pose();
  if (moving) frame = requestAnimationFrame(follow);
}
function followTo(at) {
  pos = at;
  if (frame) return;
  last = performance.now() - 8;
  frame = requestAnimationFrame(follow);
}

// Stops the movement where it is now. Returns its speed in cards per second.
function halt() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (!run) return 0;
  const { paths, start, moves, lead } = run;
  run = null;
  const end = paths[0].length - 1;
  const t = Math.min(end, ((performance.now() - start) / 1000) * 60);
  const i = Math.min(end - 1, Math.floor(t));
  stack.items.forEach((item, k) => { item.at = paths[k][i] + (paths[k][i + 1] - paths[k][i]) * (t - i); });
  pos = stack.items[lead].at;
  for (const m of moves) m.cancel();
  return t >= end ? 0 : (paths[lead][i + 1] - paths[lead][i]) * 60;
}

function moveTo(index, speed = halt()) {
  halt();
  const { items } = stack;
  const goal = Math.max(0, Math.min(items.length - 1, index));
  // Springs with a slight, soft overshoot, sampled 60 times a second. Long moves
  // use a gentler spring, and cards further from the front a slower one.
  const pull = 11.5 - Math.min(3, Math.abs(goal - pos)) * 1.1;
  const state = items.map((item, i) => {
    const w = pull * (1 - Math.min(3, Math.abs(i - goal)) * 0.07);
    return { p: item.at, v: speed, k: w * w, c: 2 * 0.84 * w, path: [item.at] };
  });
  let busyCards = true;
  while (busyCards && state[0].path.length < 150) {
    busyCards = false;
    for (const s of state) {
      for (let n = 0; n < 4; n++) { s.v += (-s.k * (s.p - goal) - s.c * s.v) / 240; s.p += s.v / 240; }
      s.path.push(s.p);
      if (Math.abs(s.p - goal) > 0.0015 || Math.abs(s.v) > 0.02) busyCards = true;
    }
  }
  const paths = state.map((s) => [...s.path, goal]);
  place(goal);
  pose(); // where the cards rest once the movement ends
  if (flat.matches || paths[0].length < 4) return;
  const timing = { duration: ((paths[0].length - 1) / 60) * 1000, easing: 'linear' };
  const moves = items.flatMap(({ el, shade }, i) => {
    const looks = paths[i].map((at) => poseStyle(...layout(i, at)));
    return [
      el.animate(looks.map((l) => ({ transform: l.transform, opacity: l.opacity })), timing),
      shade.animate(looks.map((l) => ({ opacity: l.dark })), timing),
    ];
  });
  const mine = { paths, start: performance.now(), moves, lead: goal };
  run = mine;
  moves[0].onfinish = () => { if (run === mine) run = null; };
}

function showOpen() {
  hideTools();
  if (!stack) return;
  for (const { el, id } of stack.items) {
    const mine = ui.open && id === ui.active;
    el.classList.toggle('front', mine);
    el.inert = ui.open && !mine;
  }
  const panel = $('#panel');
  panel.inert = !ui.open;
  if (!ui.open) return;
  const c = cardOf(ui.active);
  panel.innerHTML = pagesHtml(c);
  setPage(ui.page);
  panel.style.top = `${OPEN_TOP + stack.h + 14}px`;
}

// The space the deck is centered in. Read from the layout and not from where things
// are on screen, because the keyboard can push the whole page while a card is saved.
const spaceOf = (w) => {
  const inset = parseFloat(getComputedStyle(w.parentElement).top) || 0; // the clock area
  return { width: w.clientWidth, height: w.clientHeight, inset };
};
// Centers the deck again whenever its space has changed, whatever the reason.
function recenter() {
  const w = $('#wallet');
  if (w && stack && JSON.stringify(spaceOf(w)) !== JSON.stringify(stack.space)) setupWallet();
}
const watcher = new ResizeObserver(recenter);

function setupWallet() {
  const w = $('#wallet');
  halt();
  drag = null;
  stack = null;
  watcher.disconnect();
  if (w) {
    const space = spaceOf(w);
    const items = [...w.querySelectorAll('.plastic')].map((el) => ({ el, id: el.dataset.id, shade: $('.shade', el) }));
    stack = { items, h: items[0].el.offsetHeight, height: space.height, space, front: null };
    const { h } = stack;
    // Centered on the whole screen, so the clock area does not push the stack down.
    const room = space.height - space.inset;
    stack.topAt = curve(0, [...items, null].map((_, i) => centered(Math.min(i, items.length - 1), items.length, h, room)));
    stack.dropAt = curve(-4, [...BEHIND.map((y) => -y).reverse(), ...[0, 1, 2, 3].map((n) => h + 14 + n * AHEAD)]);
    place(Math.max(0, items.findIndex(({ id }) => id === ui.active)));
    setFront(items[pos]);
    const tools = $('#tools');
    tools.style.top = `${OPEN_TOP}px`;
    tools.style.height = `${stack.h}px`;
    watcher.observe(w);
  }
  showOpen();
  pose();
}

// Plays the move between the stack and a single card.
let settle;
let changedAt = 0;
function glide() {
  const w = $('#wallet');
  w.classList.add('glide');
  clearTimeout(settle);
  settle = setTimeout(() => w.classList.remove('glide'), 480);
  pose();
}

function openCard(id) {
  halt();
  place(stack.items.findIndex((item) => item.id === id)); // closing returns to this card
  setFront(stack.items[pos]);
  ui.open = true;
  ui.page = 0;
  changedAt = Date.now();
  showOpen();
  glide();
}

function freePanel() {
  const { style } = $('#panel');
  style.transition = style.transform = style.opacity = '';
}

function shutCard() {
  if (!ui.open) return;
  ui.open = false;
  changedAt = Date.now();
  freePanel();
  showOpen();
  glide();
  if (!data.meta.knowsPull) {
    data.meta.knowsPull = true;
    write({ put: { meta: [{ id: 'knowsPull', value: true }] } }).catch(console.error);
  }
}

// Buttons over the open card, shown by a single tap.
let toolsAt = 0;
function hideTools() { const t = $('#tools'); if (t) t.inert = true; }
function toggleTools() {
  const t = $('#tools');
  t.inert = !t.inert;
  toolsAt = Date.now();
}
// The second tap of a double tap can land on a button that has only just appeared.
const tool = (work) => () => { if (Date.now() - toolsAt < 400) shutCard(); else { hideTools(); work(); } };

let lastTap = 0;
let pulled = false; // a swipe is under way, so the click that ends it is not a tap
document.addEventListener('click', (ev) => { if (pulled) { ev.stopPropagation(); ev.preventDefault(); } }, true);
function tapCard(id) {
  const now = Date.now();
  if (now - changedAt < 350) return; // ignore taps while the card is moving
  if (!ui.open) { lastTap = 0; openCard(id); return; }
  if (now - lastTap < 400) { lastTap = 0; shutCard(); } else { lastTap = now; toggleTools(); }
}

// Swiping the stack, and pulling down anywhere on an open card to go back.
let drag = null;
let pull = null;
view.addEventListener('pointerdown', (ev) => {
  pulled = false;
  if (!stack || !ev.isPrimary || ev.button) return;
  if (ui.open) {
    pull = { item: stack.front, x: ev.clientX, y: ev.clientY, dy: 0, trail: [[ev.timeStamp, ev.clientY]], on: false,
      card: ev.target.closest('.plastic.front'), panel: ev.target.closest('#panel'), scroller: ev.target.closest('.page') };
    return;
  }
  if (!ev.target.closest('#wallet')) return;
  $('#wallet').classList.remove('glide');
  if (Math.abs(halt()) > 1) pulled = true; // catching a moving stack is not a tap
  pose();
  drag = { x: ev.clientX, y: ev.clientY, from: pos, moved: false, trail: [[ev.timeStamp, ev.clientY]] };
});
view.addEventListener('pointermove', (ev) => {
  if (!ev.isPrimary) return;
  if (drag) {
    const dy = ev.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dy) < 6 || slide?.on || Math.abs(ev.clientX - drag.x) > Math.abs(dy)) return;
      drag.moved = pulled = true;
      drag.y += Math.sign(dy) * 6; // so the stack does not jump when it starts moving
      if (ev.pointerType === 'mouse') view.setPointerCapture(ev.pointerId);
    }
    drag.trail.push([ev.timeStamp, ev.clientY]);
    if (drag.trail.length > 12) drag.trail.shift();
    const end = stack.items.length - 1;
    const want = drag.from - (ev.clientY - drag.y) / STEP;
    const give = (x) => 0.55 * (1 - 1 / (x * 0.7 + 1)); // resists more the further it is pulled
    followTo(want < 0 ? -give(-want) : want > end ? end + give(want - end) : want);
    return;
  }
  if (!pull) return;
  const dy = ev.clientY - pull.y;
  const dx = ev.clientX - pull.x;
  if (!pull.on && !pull.side && pull.panel && Math.abs(dx) >= 8 && Math.abs(dx) > Math.abs(dy)) {
    pull.side = pulled = true;
    pull.x += Math.sign(dx) * 8; // so the pages do not jump when they start moving
    pull.trail = [[ev.timeStamp, ev.clientX]];
    hideTools();
    $('#panel').classList.add('sliding');
    if (ev.pointerType === 'mouse') view.setPointerCapture(ev.pointerId);
  }
  if (pull.side) {
    pull.trail.push([ev.timeStamp, ev.clientX]);
    const at = ui.page - (ev.clientX - pull.x) / $('.pages').clientWidth;
    const end = PAGES.length - 1;
    $('#panel').style.setProperty('--at', (at < 0 ? at * 0.2 : at > end ? end + (at - end) * 0.2 : at).toFixed(4));
    return;
  }
  if (!pull.on) {
    if (Math.abs(dy) < 8) return;
    if ((dy < 0 && !pull.card) || !canPull()) { pull = null; return; } // scrolling the details
    pull.on = pulled = true;
    hideTools();
    $('#wallet').classList.remove('glide');
    if (ev.pointerType === 'mouse') view.setPointerCapture(ev.pointerId);
  }
  pull.dy = dy;
  pull.trail.push([ev.timeStamp, ev.clientY]);
  pull.frame ||= requestAnimationFrame(() => {
    if (!pull) return;
    pull.frame = 0;
    const move = pull.dy > 0 ? pull.dy : pull.dy * 0.15;
    setPose(pull.item, OPEN_TOP + move, Math.max(-14, -move * 0.06), 1 - Math.min(0.08, Math.max(0, move) / 2500), 1);
    // The details move with the card and fade, so the two never overlap.
    const { style } = $('#panel');
    style.transition = 'none';
    style.opacity = Math.max(0, 1 - Math.max(0, pull.dy) / 160);
    style.transform = `translate3d(0,${move}px,0)`;
  });
});
// Pixels per millisecond at the moment the finger lifts.
function liftSpeed(trail, ev, axis = 'clientY') {
  const [t, from] = trail.find(([at]) => ev.timeStamp - at < 90) || [ev.timeStamp, ev[axis]];
  return (ev[axis] - from) / Math.max(8, ev.timeStamp - t);
}
const canPull = () => !pull.scroller || pull.scroller.scrollTop <= 0;
// Keeps the browser from scrolling the details while they are being pulled down.
view.addEventListener('touchmove', (ev) => {
  if (pull && ev.cancelable && (pull.on || pull.side || (ev.touches[0].clientY > pull.y && canPull()))) ev.preventDefault();
}, { passive: false });
function release(ev) {
  if (!ev.isPrimary) return;
  if (drag) {
    const { moved, trail, from } = drag;
    drag = null;
    let speed = 0;
    if (moved) speed = Math.max(-16, Math.min(16, (-liftSpeed(trail, ev) / STEP) * 1000));
    // A flick always moves at least one card; a stronger one moves more.
    let to = Math.round(pos + speed * 0.2);
    if (moved && Math.abs(speed) > 1.5 && to === Math.round(from)) to += Math.sign(speed);
    moveTo(to, speed);
  } else if (pull) {
    const { dy, trail, on, side, x } = pull;
    cancelAnimationFrame(pull.frame);
    pull = null;
    if (side) {
      const dx = ev.clientX - x;
      const flick = liftSpeed(trail, ev, 'clientX');
      const moved = ev.type === 'pointerup' && (Math.abs(dx) > $('.pages').clientWidth * 0.4 || (Math.abs(flick) > 0.25 && flick * dx > 0));
      setPage(Math.max(0, Math.min(PAGES.length - 1, ui.page - (moved ? Math.sign(dx) : 0))));
      return;
    }
    if (!on) return;
    const fast = dy > 30 && liftSpeed(trail, ev) > 0.25;
    if (ev.type === 'pointerup' && (dy > 90 || fast)) shutCard();
    else { freePanel(); glide(); }
  }
}
view.addEventListener('pointerup', release);
view.addEventListener('pointercancel', release);

// Options slide in from the left with a swipe to the right.
const menu = $('#menu');
const scrim = $('#scrim');
let slide = null;
function setMenu(open) {
  for (const el of [menu, scrim]) {
    el.style.transition = el.style.transform = el.style.opacity = '';
    el.classList.toggle('shown', open);
  }
  menu.inert = !open;
  view.inert = open;
}
document.addEventListener('pointerdown', (ev) => {
  slide = null;
  if (!ev.isPrimary || ev.button || ui.open || document.querySelector('dialog[open]')) return;
  if (!ev.target.closest('#view, #menu, #scrim')) return;
  pulled = pulled && Boolean(drag);
  slide = { x: ev.clientX, y: ev.clientY, dx: 0, at: ev.timeStamp, from: menu.inert ? 0 : 1, width: menu.offsetWidth, on: false };
});
document.addEventListener('pointermove', (ev) => {
  if (!slide || !ev.isPrimary) return;
  const dx = ev.clientX - slide.x;
  if (!slide.on) {
    const dy = Math.abs(ev.clientY - slide.y);
    if (drag?.moved || (dy > 8 && dy >= Math.abs(dx))) { slide = null; return; }
    if (Math.abs(dx) < 8) return;
    slide.on = pulled = true;
  }
  slide.dx = dx;
  if (ui.tab !== 'manage' && !slide.from) return; // there, the swipe goes back to the cards
  const shown = Math.max(0, Math.min(1, slide.from + dx / slide.width));
  menu.style.transition = scrim.style.transition = 'none';
  menu.style.transform = `translate3d(${((shown - 1) * 102).toFixed(2)}%,0,0)`;
  scrim.style.opacity = shown;
});
function endSlide(ev) {
  if (!ev.isPrimary) return;
  if (pulled) setTimeout(() => { pulled = false; }, 50); // outlives only the click that ends this swipe
  if (!slide?.on) { slide = null; return; }
  const { dx, at, from, width } = slide;
  slide = null;
  const fast = Math.abs(dx) > 24 && Math.abs(dx) / Math.max(1, ev.timeStamp - at) > 0.3;
  const moved = ev.type === 'pointerup' && (fast || Math.abs(dx) > width * 0.35);
  if (ui.tab !== 'manage' && !from) { if (moved && dx > 0) go({ tab: 'manage' }); return; }
  setMenu(moved ? dx > 0 : from === 1);
}
document.addEventListener('pointerup', endSlide);
document.addEventListener('pointercancel', endSlide);

// Mouse wheel, arrow keys and tabbing do the same as a swipe.
let wheelEnd;
view.addEventListener('wheel', (ev) => {
  if (!stack || ui.open || !ev.target.closest('#wallet')) return;
  if (run) halt();
  followTo(Math.max(0, Math.min(stack.items.length - 1, pos + ev.deltaY / 260)));
  clearTimeout(wheelEnd);
  wheelEnd = setTimeout(() => { if (stack && !ui.open) moveTo(Math.round(pos)); }, 110);
}, { passive: true });
view.addEventListener('focusin', (ev) => {
  const i = stack && !ui.open && ev.target.matches(':focus-visible') ? stack.items.findIndex(({ el }) => el === ev.target) : -1;
  if (i >= 0) moveTo(i);
});
document.addEventListener('keydown', (ev) => {
  if (sheet.open) return;
  if (ev.key === 'Escape') { if (menu.inert) shutCard(); else setMenu(false); }
  const by = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
  if (by && stack && !ui.open && menu.inert) { ev.preventDefault(); moveTo(Math.round(pos) + by); }
});

// ---------- reminders ----------
// Prepares each message on the phone. The service is told only when to wake it.
async function refreshAlerts() {
  const now = Date.now();
  const list = L.alertsFor(realCards(), data.entries, L.addDays(today(), -1)).map((a) => {
    const at = localDate(a.date);
    at.setHours(9);
    return { at: at.getTime(), tag: `${a.cardId}-${a.due}`, title: `${a.name} is due ${a.days === 1 ? 'tomorrow' : `in ${a.days} days`}`, body: `Due ${shortDate(a.due)}. Not marked as paid yet.` };
  });
  await write({ put: { meta: [{ id: 'alerts', value: list }] } });
  if (!data.meta.push || !push.supported()) return;
  const times = [...new Set(list.map((a) => a.at).filter((t) => t > now))];
  const sent = await push.sync(times, data.meta.pushSent);
  if (sent && sent !== data.meta.pushSent) {
    data.meta.pushSent = sent;
    await write({ put: { meta: [{ id: 'pushSent', value: sent }] } });
  }
}
const updateAlerts = () => refreshAlerts().catch((err) => console.warn('Reminders not updated', err)); // tried again next time
addEventListener('online', updateAlerts);

const pushBlock = () => (push.supported() ? `<h3>Notifications</h3>
    <p>${data.meta.push ? 'On for all your cards.' : 'For all your cards.'} At 9 am, ${L.ALERT_DAYS.slice(0, -1).join(', ')} and 1 day before each due date, until you mark the bill as paid.</p>
    <p class="actions">${data.meta.push ? '<button type="button" class="btn" data-act="push-test">Send a test</button><button type="button" class="btn" data-act="push-off">Turn off</button>' : '<button type="button" class="btn primary" data-act="push-on">Turn on notifications</button>'}</p>` : '');
async function changePush(work, message) {
  if (sheet.open) sheet.close();
  try { toast(await work() || message); } catch (err) {
    console.error(err);
    toast('That did not work. Check your connection and try again.');
  }
  if (ui.tab === 'settings') render();
}
async function pushOn() {
  if (!await push.turnOn()) return 'Notifications are blocked. Allow them for this app in iPhone Settings.';
  await write({ put: { meta: [{ id: 'push', value: true }, { id: 'pushSent', value: null }] } });
  data = await loadAll();
  await refreshAlerts();
  return '';
}

// sample
const sampleSettings = () => `<h2>Sample cards (temporary)</h2><p>Made-up cards for testing. Your own cards are not affected.</p>
    <p class="actions"><button type="button" class="btn" data-act="sample-remove" ${data.cards.some((c) => isSample(c.id)) ? '' : 'disabled'}>Remove sample cards</button>
    <button type="button" class="btn" data-act="sample-add">Bring back sample cards</button></p>`;
const sampleIds = () => ({ cards: data.cards.filter((c) => isSample(c.id)).map((c) => c.id), entries: data.entries.filter((e) => isSample(e.cardId)).map((e) => e.id) });

// Every payment on every card, newest first, by month.
function transactionsView() {
  const months = new Map();
  for (const e of payments().sort(newest)) {
    const key = e.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(e);
  }
  const row = (e) => {
    const c = cardOf(e.cardId);
    const src = pictureOf(c);
    return `<button type="button" class="entry" data-act="edit-entry" data-id="${e.id}">
      ${src ? `<img class="mini" src="${src}" alt="" loading="lazy">` : `<i class="mini ${c.color}"></i>`}
      <span><b>${esc(c.name)}</b><small>${shortDate(e.date)}${c.last4 ? ` · ${digits(c)}` : ''}</small>${e.note ? `<small>${esc(e.note)}</small>` : ''}</span><b class="amt">${paidText(e)}</b></button>`;
  };
  const groups = [...months].map(([key, list]) => `<h2 class="row"><span>${localDate(`${key}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
    <span class="amt" aria-label="Total paid">${money(list.reduce((sum, e) => sum + (e.amount || 0), 0))}</span></h2>${list.map(row).join('')}`);
  return `<section class="body months"><button type="button" class="link" data-act="tab" data-id="manage">‹ Cards</button><h1>Transactions</h1>
    ${groups.join('') || '<p class="quiet">No payments yet. When you mark a bill as paid, it shows here.</p>'}</section>`;
}

function settingsView() {
  const last = data.meta.lastBackup;
  return `<h1 class="sr">Settings</h1><section class="body"><button type="button" class="link" data-act="tab" data-id="manage">‹ Cards</button>${installNote()}
    <h2>Name on cards</h2><p>${esc(holder()) || 'No name is printed.'}</p>
    <p><button type="button" class="btn" data-act="holder">${holder() ? 'Change name' : 'Add name'}</button></p>${pushBlock().replaceAll('h3', 'h2')}
    <h2>Backup</h2>${backupDue() ? `<p class="notice"><b>${last ? 'Your last backup is over 30 days old.' : 'You have no backup yet.'}</b> It is the only way to get your records back if you lose the phone or the app.</p>` : ''}
    <p>${last ? `Last backup: ${shortDate(L.toIso(new Date(last)))}. ` : ''}The file is not encrypted, so keep it somewhere private.</p>
    <p class="actions"><button type="button" class="btn primary" data-act="export">Back up now</button><button type="button" class="btn" data-act="import">Restore a backup</button></p>
    <h2>Storage</h2><p>${persisted ? 'Protected storage is on. The system should not clear your data to free up space.' : 'Protected storage has not been granted, so the system could clear your data if space runs low. Back up regularly.'}</p>
    <p>Removing the app from your Home Screen can delete everything in it. Back up first.</p>${sampleSettings()}</section>`;
}

function render() {
  if (!cardOf(ui.active)) { ui.active = null; ui.open = false; }
  view.innerHTML = { manage: manageView, transactions: transactionsView, settings: settingsView }[ui.tab]();
  $('#menu [data-id=settings]').classList.toggle('dot', backupDue());
  setupWallet();
}

function go(change) {
  Object.assign(ui, { open: false }, change);
  render();
  scrollTo(0, 0);
}

// ---------- saving ----------
let toastTimer;
function toast(text, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(text)}</span>`;
  if (undo) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Undo';
    b.onclick = () => { el.className = ''; undo(); };
    el.append(b);
  }
  el.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, undo ? 8000 : 4000);
}

async function save(change, message, undo) {
  try {
    await write(change);
    data = await loadAll();
  } catch (err) {
    console.error(err);
    toast('Could not save. Nothing was changed.');
    return false;
  }
  render();
  updateAlerts();
  if (message) toast(message, undo);
  return true;
}

async function restore(d, message, undo) {
  const more = L.upgrade(d, newId);
  const swap = new Map(more.cards.map((c) => [c.id, c]));
  return replaceAll({ ...d, cards: d.cards.map((c) => swap.get(c.id) || c), entries: [...d.entries, ...more.entries] }, message, undo);
}
const replaceAll = (d, message, undo) => save({
  clear: ['cards', 'entries', 'categories'],
  put: { cards: d.cards, entries: d.entries, categories: d.categories, meta: [{ id: 'lastBackup', value: d.lastBackup || null }, ...(d.holder ? [{ id: 'holder', value: d.holder }] : [])] },
}, message, undo);

// ---------- sheets ----------
function openSheet(title, body, onSubmit, { action = 'Save', remove = '' } = {}) {
  submit = onSubmit;
  sheet.innerHTML = `<form novalidate><h2 id="sheet-title" tabindex="-1" autofocus>${title}</h2>${body}<p class="error" role="alert"></p>
    <p class="actions"><button type="submit" class="btn primary">${action}</button><button type="button" class="btn" data-act="close">Cancel</button>
    ${remove ? `<button type="button" class="btn danger" data-act="${remove}">Delete</button>` : ''}</p></form>`;
  if (!sheet.open) sheet.showModal();
}
const field = (id, label, attrs, hint = '') => `<label for="${id}">${label}<input id="${id}" name="${id}" autocomplete="off" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
const amountValue = (cents) => (cents === null ? '' : L.typeAmount((cents / 100).toFixed(2)));

let draft = { photo: null, design: null }; // the picture in the open card form
function showPicture() {
  const src = pictureOf(draft);
  $('#picture').innerHTML = src ? `<img src="${src}" alt="${draft.design ? esc(DESIGNS[draft.design]) : 'Card picture'}"><p class="links"><button type="button" class="link" data-act="designs">Change design</button><button type="button" class="link" data-act="design-remove">Use a color instead</button></p>`
    : '<button type="button" class="btn choose" data-act="designs">Choose your card<small>Optional. Without one, the card uses a color.</small></button>';
  $('#picture').parentElement.classList.toggle('pictured', Boolean(src));
}
function chooseDesign(id) {
  const name = $('#name');
  // Fills in the name, but never replaces one that was typed.
  if (!name.value.trim() || name.value === DESIGNS[draft.design]) name.value = id ? DESIGNS[id] : '';
  draft = { photo: null, design: id };
  $('#banks').innerHTML = '';
  $('#designs').hidden = true;
  showPicture();
  sheet.scrollTop = 0;
}
const designGrid = () => Object.entries(DESIGNS).map(([id, name]) => `<button type="button" data-act="design" data-id="${id}"><img src="${designFile(id)}" alt="" loading="lazy" width="1062" height="670">${name}</button>`).join('');

function cardSheet(card) {
  const c = card || { name: '', last4: '', statementDay: null, dueDay: null, color: L.COLORS[data.cards.length % L.COLORS.length] };
  draft = { photo: c.photo || null, design: c.design || null };
  openSheet(card ? 'Edit card' : 'Add a card', `<div id="picture"></div><div id="designs" role="group" aria-label="Card designs" hidden>${designGrid()}</div>
    ${field('name', 'Bank or card name', `maxlength="60" autocorrect="off" spellcheck="false" value="${esc(c.name)}"`)}<div id="banks" role="group" aria-label="Suggested banks"></div>
    <div class="two">${field('statementDay', 'Billing day', `class="day" inputmode="numeric" value="${c.statementDay ?? ''}"`, 'Day the bill closes, 1 to 31')}
    ${field('dueDay', 'Due day', `class="day" inputmode="numeric" value="${c.dueDay ?? ''}"`, 'Day payment is due, 1 to 31')}
    </div>${card ? '' : field('balance', 'Balance', `class="amount small" inputmode="decimal" placeholder="₱0.00"`, 'Optional. What you owe now.')}${field('last4', 'Last 4 digits', `inputmode="numeric" maxlength="4" value="${esc(c.last4)}"`, 'Optional')}
    <fieldset class="swatches"><legend>Color</legend>${L.COLORS.map((k) => `<label><input type="radio" name="color" value="${k}" aria-label="${k}" ${k === c.color ? 'checked' : ''}><span class="${k}"></span></label>`).join('')}</fieldset>`,
  async (f) => {
    const text = (k) => f.get(k).trim();
    const name = text('name');
    const last4 = text('last4');
    const [statementDay, dueDay] = ['statementDay', 'dueDay'].map((k) => (/^\d{1,2}$/.test(text(k)) ? Number(text(k)) : 0));
    if (!name) return 'Give the card a name.';
    if (![statementDay, dueDay].every((n) => n >= 1 && n <= 31)) return 'Enter the billing day and due day, each from 1 to 31.';
    if (last4 && !/^\d{4}$/.test(last4)) return 'Enter exactly 4 digits, or leave it empty.';
    const owed = card || !text('balance') ? null : L.parseMoney(text('balance'));
    if (!card && text('balance') && owed === null) return 'Enter the balance as an amount, such as 1500.00.';
    const saved = { opening: null, limit: null, apr: null, created: today(), paid: [], balance: null, ...card, id: card?.id || newId(), name, last4, statementDay, dueDay, color: f.get('color'), ...draft };
    if (!card) saved.balance = owed;
    ui.active = saved.id;
    if (!card) ui.tab = 'manage';
    return save({ put: { cards: [saved] } }, card ? 'Card updated' : 'Card added');
  }, { remove: card ? 'delete-card' : '' });
  showPicture();
  sheet.dataset.id = card?.id || '';
}

// A paid bill is tied to its payment. When the payment changes or is deleted,
// the bill has to follow. Returns the cards that need saving.
function relink(entryId, entry) {
  return data.cards.filter((c) => (c.paid || []).some((m) => m.entryId === entryId)).map((c) => ({
    ...c,
    // Without its payment, the bill is owed again.
    balance: entry ? c.balance : c.balance ?? data.entries.find((e) => e.id === entryId)?.amount ?? null,
    paid: c.paid.flatMap((m) => {
      if (m.entryId !== entryId) return [m];
      return entry ? [{ ...m, on: entry.date }] : [];
    }),
  }));
}

// One tap: records today's date and the balance, which is then cleared.
async function payNow() {
  if (busy) return; // a double tap must not record two payments
  busy = true;
  const card = cardOf(ui.active);
  const b = billOf(card);
  const e = { id: newId(), cardId: card.id, type: 'payment', amount: card.balance || null, date: today(), note: '', categoryId: null, at: Date.now() };
  const paid = { ...card, balance: null, paid: [...(card.paid || []), { due: b.due, on: e.date, entryId: e.id }] };
  await save({ put: { entries: [e], cards: [paid] } }, `Bill due ${shortDate(b.due)} paid`, () => save({ put: { cards: [card] }, del: { entries: [e.id] } }, 'Marked as not paid'));
  busy = false;
}

function balanceSheet() {
  const card = cardOf(ui.active);
  openSheet('Balance', `<p>${esc(card.name)}</p>${field('amount', 'What you owe now', `class="amount" inputmode="decimal" placeholder="₱0.00" value="${amountValue(card.balance ?? null)}"`, 'Leave empty to clear it')}`, (f) => {
    const text = f.get('amount').trim();
    const balance = text ? L.parseMoney(text) : null;
    if (text && balance === null) return 'Enter an amount, such as 1500.00.';
    return save({ put: { cards: [{ ...card, balance }] } }, 'Balance updated');
  });
}

function holderSheet() {
  openSheet('Name on cards', field('holder', 'Name', `maxlength="40" autocapitalize="words" spellcheck="false" value="${esc(holder())}"`, 'Leave empty to remove it'),
    (f) => save({ put: { meta: [{ id: 'holder', value: f.get('holder').trim() }] } }, 'Name saved'));
}

function paymentSheet(entry) {
  openSheet('Edit payment', `<p>${esc(cardOf(entry.cardId).name)}</p>
    ${field('amount', 'Amount paid', `class="amount" inputmode="decimal" placeholder="₱0.00" value="${amountValue(entry.amount)}"`, 'Optional')}
    ${field('date', 'Date paid', `type="date" max="${today()}" value="${entry.date}"`)}
    ${field('note', 'Note', `maxlength="120" value="${esc(entry.note)}"`, 'Optional')}`, (f) => {
    const text = f.get('amount').trim();
    const amount = text ? L.parseMoney(text) : null;
    const date = f.get('date');
    if (text && !(amount > 0)) return 'Enter an amount above zero, such as 1500.00, or leave it empty.';
    if (!L.isDate(date)) return 'Pick a date.';
    if (date > today()) return 'The date cannot be in the future.';
    const saved = { ...entry, amount, date, note: f.get('note').trim() };
    return save({ put: { entries: [saved], cards: relink(entry.id, saved) } }, 'Payment updated');
  }, { remove: 'delete-entry' });
  sheet.dataset.id = entry.id;
}

// Adds commas as an amount is typed and keeps the cursor beside the same digit.
function formatAmount(el, ev) {
  let text = el.value;
  let at = el.selectionStart;
  // Some keypads type a comma for the decimal point.
  if (ev.data === ',' && !text.includes('.')) text = `${text.slice(0, at - 1)}.${text.slice(at)}`;
  // Deleting a comma deletes the digit before it, or the comma would just return.
  if (ev.inputType === 'deleteContentBackward' && L.typeAmount(text) === el.dataset.last) {
    text = text.slice(0, at - 1) + text.slice(at);
    at -= 1;
  }
  const after = text.slice(at).replace(/[^\d.]/g, '').length;
  const next = L.typeAmount(text);
  let pos = next.length;
  for (let left = after; left > 0 && pos > 0; pos--) if (next[pos - 1] !== ',') left--;
  el.value = next;
  el.dataset.last = next;
  el.setSelectionRange(pos, pos);
}

function showBanks(text) {
  $('#banks').innerHTML = L.suggestBanks(text).map((b) => `<button type="button" class="btn" data-act="bank" data-id="${b}">${b}</button>`).join('');
}

sheet.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.id === 'name') showBanks(el.value);
  else if (el.classList.contains('amount')) formatAmount(el, ev);
  else if (el.classList.contains('day')) {
    // Refuses any key that would make a day outside 1 to 31.
    if (L.isDayText(el.value)) el.dataset.last = el.value;
    else el.value = el.dataset.last ?? '';
  } else if (el.id === 'last4') el.value = el.value.replace(/\D/g, '');
});
sheet.addEventListener('focusin', (ev) => {
  const el = ev.target;
  if (el.matches('.day, .amount')) el.dataset.last = el.value;
  if (el.matches('input:not(#name)') && $('#banks')) $('#banks').innerHTML = '';
});
sheet.addEventListener('focusout', (ev) => {
  const el = ev.target;
  if (!el.matches('.amount')) return;
  const cents = el.value ? L.parseMoney(el.value) : null;
  if (cents !== null) el.value = amountValue(cents); // finishes with .00
});

// ---------- files ----------
function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Returns false when the person cancels.
async function shareOrDownload(file) {
  if (isIPhone && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (err) {
      if (err.name === 'AbortError') return false;
    }
  }
  download(file);
  return true;
}

async function exportBackup() {
  const now = new Date().toISOString();
  const file = new File([JSON.stringify(L.makeBackup({ ...data, holder: holder() || null, cards: realCards(), entries: data.entries.filter((e) => !isSample(e.cardId)) }, now), null, 1)], `card-tracker-${today()}.json`, { type: 'application/json' });
  if (!await shareOrDownload(file)) { toast('Backup cancelled.'); return; }
  await save({ put: { meta: [{ id: 'lastBackup', value: now }] } }, 'Backup file created. Check that it saved.');
}

async function importBackup(file) {
  let b;
  try { b = L.readBackup(await file.text()); } catch (err) { toast(err.message); return; }
  const n = (d) => d.entries.filter((e) => e.type === 'payment' && !isSample(e.cardId)).length;
  const c = (d) => d.cards.filter((x) => !isSample(x.id)).length;
  const count = (d) => `${c(d)} card${c(d) === 1 ? '' : 's'} and ${n(d)} payment${n(d) === 1 ? '' : 's'}`;
  openSheet('Restore this backup?', `<p>The file${b.exportedAt ? ` from ${shortDate(L.toIso(new Date(b.exportedAt)))}` : ''} has ${count(b)}.</p>
    <p>It replaces everything on this device now: ${count(data)}.</p>`, () => {
    const old = { ...data, lastBackup: data.meta.lastBackup };
    return restore({ ...b, lastBackup: b.exportedAt }, 'Backup restored', () => replaceAll(old, 'Restore undone'));
  }, { action: 'Replace and restore' });
}

function reminderSheet() {
  const c = cardOf(ui.active);
  const file = () => new File([L.makeCalendar(c, today(), new Date().toISOString())], 'payment-due.ics', { type: 'text/calendar' });
  openSheet('Set reminder', `${pushBlock()}<h3>Calendar</h3>
    <p>Adds a monthly event for ${esc(c.name)} with alerts ${L.ALERT_DAYS.slice(0, -1).join(', ')} and 1 day before, at 9 am. It cannot tell when a bill is paid. If you change the due day, delete the old event and add a new one.</p>
    ${isIPhone && navigator.canShare?.({ files: [file()] }) ? '<p><button type="button" class="link" data-act="share-calendar">Not opening? Share the file instead</button></p>' : ''}`,
  () => { download(file()); return true; }, { action: 'Add to calendar' });
  reminderSheet.share = () => shareOrDownload(file());
}

// ---------- events ----------
const actions = {
  tab: (id) => go({ tab: id }),
  menu: () => { setMenu(true); $('button', menu).focus(); },
  'menu-close': () => setMenu(false),
  card: tapCard,
  shut: shutCard,
  'mark-paid': payNow,
  balance: balanceSheet,
  designs: () => { $('#designs').hidden = !$('#designs').hidden; },
  design: chooseDesign,
  'design-remove': () => chooseDesign(null),
  unmark: () => {
    const c = cardOf(ui.active);
    const { mark } = billOf(c);
    const entry = data.entries.find((e) => e.id === mark.entryId);
    save({ put: { cards: [{ ...c, balance: c.balance ?? entry?.amount ?? null, paid: c.paid.filter((m) => m !== mark) }] }, del: { entries: entry ? [entry.id] : [] } }, 'Marked as not paid. Its payment was removed.',
      () => save({ put: { cards: [c], entries: entry ? [entry] : [] } }, 'Marked as paid'));
  },
  close: () => sheet.close(),
  bank: (name) => { $('#name').value = name; $('#banks').innerHTML = ''; },
  'new-card': () => cardSheet(),
  'edit-entry': (id) => paymentSheet(data.entries.find((e) => e.id === id)),
  'sample-remove': () => save({ del: sampleIds() }, 'Sample cards removed'), // sample
  'sample-add': () => save({ del: sampleIds(), put: sampleData(today()) }, 'Sample cards are in Manage'), // sample
  export: exportBackup,
  import: () => { $('#import-file').value = ''; $('#import-file').click(); },
  page: (i) => setPage(Number(i)),
  holder: holderSheet,
  'tool-edit': tool(() => cardSheet(cardOf(ui.active))),
  'tool-remind': tool(reminderSheet),
  'share-calendar': () => reminderSheet.share(),
  'push-on': () => changePush(pushOn, 'Notifications are on'),
  'push-off': () => changePush(async () => {
    await push.turnOff();
    await write({ put: { meta: [{ id: 'push', value: false }] } });
    data = await loadAll();
  }, 'Notifications are off'),
  'push-test': () => changePush(async () => {
    await write({ put: { meta: [{ id: 'pushTest', value: Date.now() }] } });
    await push.test();
  }, 'Test sent. It should arrive in a moment.'),
  'delete-entry': async () => {
    const e = data.entries.find((x) => x.id === sheet.dataset.id);
    const changed = relink(e.id, null);
    const before = changed.map((c) => cardOf(c.id));
    if (await save({ del: { entries: [e.id] }, put: { cards: changed } }, 'Payment deleted', () => save({ put: { entries: [e], cards: before } }, 'Payment restored'))) sheet.close();
  },
  'delete-card': () => {
    const c = cardOf(sheet.dataset.id);
    const mine = data.entries.filter((e) => e.cardId === c.id);
    const n = mine.filter((e) => e.type === 'payment').length;
    openSheet(`Delete ${esc(c.name)}?`, `<p>This also deletes its ${n} payment${n === 1 ? '' : 's'}.</p>`,
      () => save({ del: { cards: [c.id], entries: mine.map((e) => e.id) } }, 'Card deleted', () => save({ put: { cards: [c], entries: mine } }, 'Card restored')), { action: 'Delete card' });
  },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  if (el.closest('#menu')) setMenu(false);
  actions[el.dataset.act](el.dataset.id, el);
});
sheet.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (busy) return; // a double tap must not save twice
  busy = true;
  try {
    const result = await submit(new FormData(ev.target));
    if (result === true) sheet.close();
    else $('.error', sheet).textContent = result || 'Could not save. Try again.';
  } finally { busy = false; }
});
$('#import-file').addEventListener('change', (ev) => { if (ev.target.files[0]) importBackup(ev.target.files[0]); });
// Coming back to the app: the date may have changed, or another tab saved something.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || sheet.open) return;
  try { data = await loadAll(); render(); updateAlerts(); } catch (err) { console.error(err); }
});

addEventListener('resize', recenter);
// The keyboard can leave the page pushed up after it closes. The cards never scroll the page.
function settlePage() {
  if (ui.tab === 'manage' && !sheet.open) { scrollTo(0, 0); recenter(); }
}
sheet.addEventListener('close', settlePage);
visualViewport?.addEventListener('resize', settlePage);

async function start() {
  try {
    data = await loadAll();
    if (!data.meta.sampleShown) { // sample: fills Manage once, on the first open
      await write({ put: { ...sampleData(today()), meta: [{ id: 'sampleShown', value: true }] } });
      data = await loadAll();
    }
    const more = L.upgrade(data, newId);
    if (more.cards.length) {
      await write({ put: more });
      data = await loadAll();
    }
  } catch (err) {
    console.error(err);
    view.innerHTML = '<section class="body top"><h1>Storage is not available</h1><p>This app cannot open its on-device database. Turn off Private Browsing and try again.</p></section>';
    menu.hidden = true;
    return;
  }
  render();
  try { persisted = await navigator.storage.persist(); } catch { persisted = false; }
  if (ui.tab === 'settings') render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
  updateAlerts();
}
start();
