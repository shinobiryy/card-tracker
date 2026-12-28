import * as L from './logic.js';
import { loadAll, write } from './db.js';
import { isSample, sampleData } from './sample.js'; // sample
import { scanCard } from './scan.js';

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
let ui = { tab: 'manage', active: null, open: false };
let persisted = null;
let busy = false; // a save is running
let submit = null; // handler for the open sheet

// ---------- formatting ----------
const localDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
function shortDate(s) {
  const opts = { month: 'short', day: 'numeric' };
  if (s.slice(0, 4) !== today().slice(0, 4)) opts.year = 'numeric';
  return localDate(s).toLocaleDateString('en-US', opts);
}
const byName = (a, b) => a.name.localeCompare(b.name);
const newest = (a, b) => b.date.localeCompare(a.date) || b.at - a.at;
const paidText = (e) => (e.amount ? money(e.amount) : 'Paid');
const cardOf = (id) => data.cards.find((c) => c.id === id);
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
  return `Due ${shortDate(b.due)}`;
}

// Soonest due date first, so the most urgent card is in front.
const sortedCards = () => data.cards.map((c) => ({ c, due: billOf(c)?.due || '9' }))
  .sort((a, b) => a.due.localeCompare(b.due) || byName(a.c, b.c)).map(({ c }) => c);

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
  if (c.photo) return `${open} class="plastic photo" aria-label="${esc(c.name)}, ${statusText(b)}"><img src="${c.photo}" alt="" draggable="false"><span class="row">${pill}</span></button>`;
  return `${open} class="plastic ${c.color}">
    <span class="row"><b>${esc(c.name)}</b>${pill}</span>
    <span class="chip"></span><span>${digits(c)}&nbsp;</span></button>`;
}

function manageView() {
  if (!data.cards.length) {
    return `<section class="body empty"><h1>No cards yet</h1>${installNote()}<p>Tap Add to put in your first card. You need its name, billing day and due day.</p>
      <p><button type="button" class="link" data-act="import">Restore a backup</button></p></section>`;
  }
  const cards = sortedCards();
  return `<h1 class="sr">Manage</h1><section class="manage"><div class="wallet" id="wallet"><div class="track">
      <div class="stage">${cards.map(plastic).join('')}</div>${cards.map(() => '<i class="stop"></i>').join('')}</div></div>
    <div id="panel"></div></section>`;
}

const paymentRow = (e) => `<button type="button" class="entry" data-act="edit-entry" data-id="${e.id}">
  <span>${shortDate(e.date)}${e.note ? `<small>${esc(e.note)}</small>` : ''}</span><b class="amt">${paidText(e)}</b></button>`;

function panelHtml(c) {
  const b = billOf(c);
  const links = `<p class="links">${b ? '<button type="button" class="link" data-act="calendar">Remind me</button>' : ''}<button type="button" class="link" data-act="edit-card">Edit card</button></p>`;
  const back = `<button type="button" class="sr" data-act="shut">Back to all cards</button>${data.meta.knowsPull ? '' : '<p class="quiet hint">Pull the card down or double tap it to go back</p>'}`;
  if (!b) return `<p>Add this card's billing day and due day to see its bills.</p>${links}${back}`;
  const rows = [...(c.photo ? [['Card', `${esc(c.name)} ${digits(c)}`]] : []),
    ['Due date', `${shortDate(b.due)}${b.state === 'paid' ? '' : `<small class="${b.state === 'late' ? 'late' : ''}">${dueWhen(b)}</small>`}`],
    ['Billing dates', `${shortDate(b.from)} to ${shortDate(b.to)}${b.state === 'open' ? '<small>Still running</small>' : ''}`]];
  rows.push(['Balance', `<button type="button" class="link" data-act="balance">${c.balance === null || c.balance === undefined ? 'Add' : money(c.balance)}</button>`]);
  if (b.state === 'paid' && b.amount) rows.push(['Amount paid', money(b.amount)]);
  const main = b.state === 'paid' ? `<p class="paid"><b>✓ Paid ${shortDate(b.paidOn)}</b>${b.mark ? '<button type="button" class="link" data-act="unmark">Undo</button>' : ''}</p>`
    : '<button type="button" class="btn primary wide" data-act="mark-paid">Mark as paid</button>';
  const past = payments().filter((e) => e.cardId === c.id).sort(newest).slice(0, 24);
  return `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${main}${links}${back}
    ${past.length ? `<h3>Payments</h3>${past.map(paymentRow).join('')}` : ''}`;
}

// ---------- 3D card stack ----------
// The wallet is a normal scrolling area, so swipes keep the phone's own momentum.
// Scroll position decides how far each card is lifted, tilted or pushed back.
const STEP = 120; // how far to swipe per card
const ABOVE = 38; // how much of each card behind stays visible
const BELOW = 58; // the same for cards still to come
const OPEN_TOP = 12;
const flat = matchMedia('(prefers-reduced-motion: reduce)');
let frame = 0;

function setPose(el, y, tilt, scale, opacity, shade = 0) {
  el.style.transform = `perspective(900px) translate3d(0,${y}px,0) rotateX(${flat.matches ? 0 : tilt}deg) scale(${scale})`;
  el.style.opacity = Math.max(0, Math.min(1, opacity));
  el.style.setProperty('--shade', shade);
}

function layoutWallet() {
  frame = 0;
  const w = $('#wallet');
  if (!w) return;
  const els = [...w.querySelectorAll('.plastic')];
  const h = els[0].offsetHeight;
  if (ui.open) {
    const index = els.findIndex((el) => el.dataset.id === ui.active);
    els.forEach((el, i) => {
      if (i === index) setPose(el, OPEN_TOP, 0, 1, 1);
      else if (i < index) setPose(el, -h - 40, 20, 0.9, 0);
      else setPose(el, w.clientHeight + 40, -42, 0.95, 0);
    });
    return;
  }
  const at = Math.max(0, Math.min(els.length - 1, w.scrollTop / STEP));
  // Centers the whole visible stack in the space above the bottom bar.
  const above = Math.min(at, 3) * ABOVE;
  const below = Math.min(els.length - 1 - at, 3) * BELOW;
  const top = Math.max(OPEN_TOP + above, (w.clientHeight - $('#tabs').offsetHeight - h + above - below) / 2);
  els.forEach((el, i) => {
    const d = i - at;
    if (d <= 0) { // already swiped past: slides back behind the front card
      const back = Math.min(-d, 4);
      setPose(el, top - back * ABOVE, Math.min(back, 1) * 6, 1 - back * 0.06, 4 + d, Math.min(back, 3) * 0.18);
    } else { // still to come: lies tilted below, rising as you swipe up
      const near = Math.min(d, 1);
      setPose(el, top + near * (h + 14) + Math.max(0, d - 1) * BELOW, near * -26, 1 - near * 0.05, 4 - d);
    }
  });
  ui.active = els[Math.round(at)].dataset.id;
}

function showOpen() {
  document.body.classList.toggle('focus', ui.open);
  const w = $('#wallet');
  if (!w) return;
  w.classList.toggle('opened', ui.open);
  for (const el of w.querySelectorAll('.plastic')) {
    const mine = ui.open && el.dataset.id === ui.active;
    el.classList.toggle('front', mine);
    el.inert = ui.open && !mine;
  }
  const panel = $('#panel');
  panel.inert = !ui.open;
  if (ui.open) {
    panel.innerHTML = panelHtml(cardOf(ui.active));
    panel.style.top = `${OPEN_TOP + $('.plastic', w).offsetHeight + 18}px`;
  }
}

function setupWallet() {
  const w = $('#wallet');
  showOpen();
  if (!w) return;
  const els = [...w.querySelectorAll('.plastic')];
  $('.track', w).style.height = `${w.clientHeight + (els.length - 1) * STEP}px`;
  $('.stage', w).style.height = `${w.clientHeight}px`;
  w.querySelectorAll('.stop').forEach((el, i) => { el.style.top = `${i * STEP}px`; });
  const index = Math.max(0, els.findIndex((el) => el.dataset.id === ui.active));
  ui.active = els[index].dataset.id;
  w.scrollTop = index * STEP;
  layoutWallet();
  w.onscroll = () => { frame ||= requestAnimationFrame(layoutWallet); };
}

// Plays the move between the stack and a single card.
let settle;
let changedAt = 0;
function glide() {
  const w = $('#wallet');
  w.classList.add('glide');
  clearTimeout(settle);
  settle = setTimeout(() => w.classList.remove('glide'), 560);
  layoutWallet();
}

function openCard(id) {
  const w = $('#wallet');
  const index = [...w.querySelectorAll('.plastic')].findIndex((el) => el.dataset.id === id);
  ui.active = id;
  ui.open = true;
  changedAt = Date.now();
  showOpen();
  $('#panel').scrollTop = 0;
  w.scrollTop = index * STEP; // so closing returns to this card
  glide();
}

function freePanel() {
  $('#panel').style.transition = '';
  $('#panel').style.transform = '';
  $('#panel').style.opacity = '';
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

let lastTap = 0;
let pulled = false;
function tapCard(id) {
  if (pulled) { pulled = false; return; } // the end of a pull is not a tap
  const now = Date.now();
  if (now - changedAt < 350) return; // ignore taps while the card is moving
  if (!ui.open) { lastTap = 0; openCard(id); return; }
  if (now - lastTap < 400) { lastTap = 0; shutCard(); } else lastTap = now;
}

// Pull the open card down to go back. It follows the finger and springs back if let go early.
let pull = null;
view.addEventListener('pointerdown', (ev) => {
  pulled = false;
  const el = ev.target.closest('.plastic.front');
  if (!el || !ev.isPrimary || ev.button) return;
  pull = { el, y: ev.clientY, dy: 0, at: ev.timeStamp };
  el.setPointerCapture(ev.pointerId);
});
view.addEventListener('pointermove', (ev) => {
  if (!pull || !ev.isPrimary) return;
  const dy = ev.clientY - pull.y;
  if (!pulled && Math.abs(dy) < 8) return;
  pulled = true;
  pull.dy = dy;
  const move = dy > 0 ? dy : dy * 0.15;
  setPose(pull.el, OPEN_TOP + move, Math.max(-14, -move * 0.06), 1 - Math.min(0.08, Math.max(0, move) / 2500), 1);
  // The details move with the card and fade, so the two never overlap.
  const panel = $('#panel');
  panel.style.transition = 'none';
  panel.style.transform = `translateY(${move}px)`;
  panel.style.opacity = Math.max(0, 1 - Math.max(0, dy) / 160);
});
function endPull(ev) {
  if (!pull || !ev.isPrimary) return;
  const { dy, at } = pull;
  pull = null;
  if (!pulled) return;
  setTimeout(() => { pulled = false; }, 50); // outlives only the click that ends this pull
  const fast = dy > 30 && dy / Math.max(1, ev.timeStamp - at) > 0.25;
  if (ev.type === 'pointerup' && (dy > 90 || fast)) shutCard();
  else { freePanel(); glide(); }
}
view.addEventListener('pointerup', endPull);
view.addEventListener('pointercancel', endPull);
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !sheet.open) shutCard(); });

// sample
const sampleSettings = () => `<h2>Sample cards (temporary)</h2><p>Made-up cards for testing. Your own cards are not affected.</p>
    <p class="actions"><button type="button" class="btn" data-act="sample-remove" ${data.cards.some((c) => isSample(c.id)) ? '' : 'disabled'}>Remove sample cards</button>
    <button type="button" class="btn" data-act="sample-add">Bring back sample cards</button></p>`;
const sampleIds = () => ({ cards: data.cards.filter((c) => isSample(c.id)).map((c) => c.id), entries: data.entries.filter((e) => isSample(e.cardId)).map((e) => e.id) });

function settingsView() {
  const last = data.meta.lastBackup;
  return `<h1 class="sr">Settings</h1><section class="body">${installNote()}
    <h2>Backup</h2>${backupDue() ? `<p class="notice"><b>${last ? 'Your last backup is over 30 days old.' : 'You have no backup yet.'}</b> It is the only way to get your records back if you lose the phone or the app.</p>` : ''}
    <p>${last ? `Last backup: ${shortDate(L.toIso(new Date(last)))}. ` : ''}The file is not encrypted, so keep it somewhere private.</p>
    <p class="actions"><button type="button" class="btn primary" data-act="export">Back up now</button><button type="button" class="btn" data-act="import">Restore a backup</button></p>
    <h2>Storage</h2><p>${persisted ? 'Protected storage is on. The system should not clear your data to free up space.' : 'Protected storage has not been granted, so the system could clear your data if space runs low. Back up regularly.'}</p>
    <p>Removing the app from your Home Screen can delete everything in it. Back up first.</p>${sampleSettings()}</section>`;
}

function render() {
  if (!cardOf(ui.active)) { ui.active = null; ui.open = false; }
  view.innerHTML = { manage: manageView, settings: settingsView }[ui.tab]();
  for (const b of document.querySelectorAll('#tabs [data-act=tab]')) {
    if (b.dataset.id === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  $('#tabs [data-id=settings]').classList.toggle('dot', backupDue());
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
  put: { cards: d.cards, entries: d.entries, categories: d.categories, meta: [{ id: 'lastBackup', value: d.lastBackup || null }] },
}, message, undo);

// ---------- sheets ----------
function openSheet(title, body, onSubmit, { action = 'Save', remove = '' } = {}) {
  submit = onSubmit;
  sheet.innerHTML = `<form novalidate><h2 id="sheet-title">${title}</h2>${body}<p class="error" role="alert"></p>
    <p class="actions"><button type="submit" class="btn primary">${action}</button><button type="button" class="btn" data-act="close">Cancel</button>
    ${remove ? `<button type="button" class="btn danger" data-act="${remove}">Delete</button>` : ''}</p></form>`;
  if (!sheet.open) sheet.showModal();
}
const field = (id, label, attrs, hint = '') => `<label for="${id}">${label}<input id="${id}" name="${id}" autocomplete="off" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
const amountValue = (cents) => (cents === null ? '' : L.typeAmount((cents / 100).toFixed(2)));

let draftPhoto = null; // the picture in the open card form
function showPhoto() {
  $('#photo').innerHTML = draftPhoto ? `<img src="${draftPhoto}" alt="Card picture"><p class="links"><button type="button" class="link" data-act="scan">Scan again</button><button type="button" class="link" data-act="photo-remove">Remove picture</button></p>`
    : '<button type="button" class="btn scan" data-act="scan">Scan card<small>Optional. Uses a photo as the card design.</small></button>';
  $('#photo').parentElement.classList.toggle('pictured', Boolean(draftPhoto));
}
async function scanPhoto(file) {
  try {
    const picture = await scanCard(file, $('#scan'));
    if (!picture) return;
    draftPhoto = picture;
    showPhoto();
  } catch (err) {
    console.error(err);
    $('.error', sheet).textContent = 'Could not read that picture. Try another one.';
  }
}

function cardSheet(card) {
  const c = card || { name: '', last4: '', statementDay: null, dueDay: null, color: L.COLORS[data.cards.length % L.COLORS.length] };
  draftPhoto = c.photo || null;
  openSheet(card ? 'Edit card' : 'Add a card', `<div id="photo"></div>
    ${field('name', 'Bank or card name', `maxlength="60" autocorrect="off" spellcheck="false" value="${esc(c.name)}"`)}<div id="banks" role="group" aria-label="Suggested banks"></div>
    <div class="two">${field('statementDay', 'Billing day', `class="day" inputmode="numeric" value="${c.statementDay ?? ''}"`, 'Day the bill closes, 1 to 31')}
    ${field('dueDay', 'Due day', `class="day" inputmode="numeric" value="${c.dueDay ?? ''}"`, 'Day payment is due, 1 to 31')}
    </div>${card ? '' : field('balance', 'Balance', `class="amount small" inputmode="decimal" placeholder="₱0.00"`, 'Optional. What you owe now.')}${field('last4', 'Last 4 digits', `inputmode="numeric" maxlength="4" value="${esc(c.last4)}"`, 'Optional')}
    <fieldset class="swatches"><legend>Color</legend>${L.COLORS.map((k) => `<label><input type="radio" name="color" value="${k}" ${k === c.color ? 'checked' : ''}><span class="${k}">${k}</span></label>`).join('')}</fieldset>`,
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
    const saved = { opening: null, limit: null, apr: null, created: today(), paid: [], balance: null, ...card, id: card?.id || newId(), name, last4, statementDay, dueDay, color: f.get('color'), photo: draftPhoto };
    if (!card) saved.balance = owed;
    ui.active = saved.id;
    if (!card) ui.tab = 'manage';
    return save({ put: { cards: [saved] } }, card ? 'Card updated' : 'Card added');
  }, { remove: card ? 'delete-card' : '' });
  showPhoto();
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
  $('#amount').focus();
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
  const file = new File([JSON.stringify(L.makeBackup({ ...data, cards: realCards(), entries: data.entries.filter((e) => !isSample(e.cardId)) }, now), null, 1)], `card-tracker-${today()}.json`, { type: 'application/json' });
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

function calendarSheet() {
  const c = cardOf(ui.active);
  const file = () => new File([L.makeCalendar(c, today(), new Date().toISOString())], 'payment-due.ics', { type: 'text/calendar' });
  openSheet('Due date reminder', `<p>This makes a monthly calendar event for ${esc(c.name)}, with alerts at 9 am three days before and on the due date.</p>
    <p>If you change the due day later, delete the old event and add a new one.</p>
    ${isIPhone && navigator.canShare?.({ files: [file()] }) ? '<p><button type="button" class="link" data-act="share-calendar">Not opening? Share the file instead</button></p>' : ''}`,
  () => { download(file()); return true; }, { action: 'Add to calendar' });
  calendarSheet.share = () => shareOrDownload(file());
}

// ---------- events ----------
const actions = {
  tab: (id) => go({ tab: id }),
  card: tapCard,
  shut: shutCard,
  'mark-paid': payNow,
  balance: balanceSheet,
  scan: () => { $('#photo-file').value = ''; $('#photo-file').click(); },
  'photo-remove': () => { draftPhoto = null; showPhoto(); },
  unmark: () => {
    const c = cardOf(ui.active);
    const { mark } = billOf(c);
    const entry = data.entries.find((e) => e.id === mark.entryId);
    save({ put: { cards: [{ ...c, balance: c.balance ?? entry?.amount ?? null, paid: c.paid.filter((m) => m !== mark) }] }, del: { entries: entry ? [entry.id] : [] } }, 'Marked as not paid. Its payment was removed.',
      () => save({ put: { cards: [c], entries: entry ? [entry] : [] } }, 'Marked as paid'));
  },
  close: () => sheet.close(),
  bank: (name) => { $('#name').value = name; $('#banks').innerHTML = ''; $('#statementDay').focus(); },
  'new-card': () => cardSheet(),
  'edit-card': () => cardSheet(cardOf(ui.active)),
  'edit-entry': (id) => paymentSheet(data.entries.find((e) => e.id === id)),
  'sample-remove': () => save({ del: sampleIds() }, 'Sample cards removed'), // sample
  'sample-add': () => save({ del: sampleIds(), put: sampleData(today()) }, 'Sample cards are in Manage'), // sample
  export: exportBackup,
  import: () => { $('#import-file').value = ''; $('#import-file').click(); },
  calendar: calendarSheet,
  'share-calendar': () => calendarSheet.share(),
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
  if (el) actions[el.dataset.act](el.dataset.id, el);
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
$('#photo-file').addEventListener('change', (ev) => { if (ev.target.files[0]) scanPhoto(ev.target.files[0]); });
$('#import-file').addEventListener('change', (ev) => { if (ev.target.files[0]) importBackup(ev.target.files[0]); });
// Coming back to the app: the date may have changed, or another tab saved something.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || sheet.open) return;
  try { data = await loadAll(); render(); } catch (err) { console.error(err); }
});

let resizing;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(setupWallet, 100); });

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
    $('#tabs').hidden = true;
    return;
  }
  render();
  try { persisted = await navigator.storage.persist(); } catch { persisted = false; }
  if (ui.tab === 'settings') render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
}
start();
