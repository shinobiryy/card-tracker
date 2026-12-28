import * as L from './logic.js';
import { loadAll, write } from './db.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const sheet = $('#sheet');
const money = L.fmtMoney;
const today = () => L.toIso(new Date());
const newId = () => crypto.randomUUID();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DEFAULT_CATEGORIES = ['Groceries', 'Dining', 'Gas and transport', 'Bills', 'Shopping', 'Health', 'Entertainment', 'Travel', 'Other'];

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);

let data = { cards: [], entries: [], categories: [], meta: {} };
let ui = { tab: 'cards', cardId: null, month: today().slice(0, 7), search: '', filter: '', limit: 100 };
let persisted = null;
let submit = null; // handler for the open sheet

// ---------- formatting ----------
const localDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
function shortDate(s) {
  const opts = { month: 'short', day: 'numeric' };
  if (s.slice(0, 4) !== today().slice(0, 4)) opts.year = 'numeric';
  return localDate(s).toLocaleDateString('en-US', opts);
}
const monthName = (ym, style = 'long') => localDate(`${ym}-01`).toLocaleDateString('en-US', { month: style, ...(style === 'long' && { year: 'numeric' }) });
const byName = (a, b) => a.name.localeCompare(b.name);
const cardOf = (id) => data.cards.find((c) => c.id === id);
const catName = (id) => data.categories.find((c) => c.id === id)?.name || 'Uncategorized';
const digits = (c) => (c.last4 ? `•••• ${esc(c.last4)}` : '');

function dueText(card) {
  const d = L.dueInfo(card, data.entries, today());
  if (!d) return { text: 'No due date set', cls: '' };
  const days = L.daysBetween(today(), d.due);
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `${shortDate(d.due)}, in ${days} days`;
  if (d.state === 'late') return { text: `No payment recorded for ${shortDate(d.due)}. ${money(d.left)} was due.`, cls: 'late', info: d };
  if (d.state === 'clear') return { text: `Nothing left to pay for ${shortDate(d.due)}`, cls: 'ok', info: d };
  if (d.state === 'open') return { text: `Statement closes ${shortDate(d.closes)}, due ${shortDate(d.due)}`, cls: '', info: d };
  const amount = d.state === 'partial' ? `${money(d.left)} of statement left` : `${money(d.left)} statement balance`;
  return { text: `${amount}, due ${when}`, cls: days <= 7 && d.state === 'due' ? 'soon' : '', info: d };
}

// ---------- views ----------
function banners() {
  let html = '';
  if (isIPhone && !standalone) {
    html += `<div class="notice"><strong>Add this to your Home Screen before entering anything.</strong>
      <p>In Safari, tap Share, then Add to Home Screen, and open it from the new icon. Data typed here in Safari may not carry over.</p></div>`;
  }
  const last = data.meta.lastBackup;
  if (data.entries.length && (!last || Date.now() - Date.parse(last) > 30 * 86400000)) {
    html += `<div class="notice"><strong>${last ? 'Your last backup is over 30 days old.' : 'You have no backup yet.'}</strong>
      <p>If the phone or the app is lost, a backup is the only way to get your records back.</p>
      <button type="button" class="btn" data-act="export">Back up now</button></div>`;
  }
  return html;
}

function plastic(c, tag = 'button') {
  const bal = L.balance(c, data.entries, today());
  const used = c.limit ? Math.round((bal / c.limit) * 100) : null;
  return `<${tag} ${tag === 'button' ? `type="button" data-act="open-card" data-id="${c.id}"` : ''} class="plastic ${c.color}">
    <span class="row"><b>${esc(c.name)}</b><span>${digits(c)}</span></span>
    <span class="big">${money(bal)}</span>
    ${used === null ? '<span class="small">No limit set</span>' : `<span class="meter"><i style="width:${Math.max(0, Math.min(100, used))}%"></i></span>
    <span class="row small"><span>${used}% used</span><span>${money(c.limit - bal)} available</span></span>`}
  </${tag}>`;
}

function cardsView() {
  if (!data.cards.length) {
    return `<header class="hero"><h1>Card Tracker</h1><p>Your cards, payments and spending, kept only on this device.</p></header>
      <section class="body">${banners()}<div class="empty"><h2>Start with your first card</h2>
      <p>You need its name, balance, statement day and due day. Never enter the full card number.</p>
      <p class="actions"><button type="button" class="btn primary" data-act="new-card">Add a card</button>
      <button type="button" class="btn" data-act="import">Restore a backup</button></p></div></section>`;
  }
  const total = data.cards.reduce((s, c) => s + L.balance(c, data.entries, today()), 0);
  const limited = data.cards.filter((c) => c.limit);
  const free = limited.reduce((s, c) => s + c.limit - L.balance(c, data.entries, today()), 0);
  const order = data.cards.map((c) => ({ c, d: dueText(c) }))
    .sort((a, b) => (a.d.info?.due || '9').localeCompare(b.d.info?.due || '9') || byName(a.c, b.c));
  const next = order.find(({ d }) => ['late', 'due', 'partial'].includes(d.info?.state));
  return `<header class="hero"><h1>Total owed</h1><p class="total">${money(total)}</p>
      <p>${limited.length ? `${money(free)} available credit. ` : ''}${next ? `Next: ${esc(next.c.name)}, ${shortDate(next.d.info.due)}.` : 'No payments waiting.'}</p></header>
    <section class="body">${banners()}<div class="cards">
      ${order.map(({ c, d }) => `<article>${plastic(c)}<p class="due ${d.cls}">${d.text}</p></article>`).join('')}
    </div><p><button type="button" class="btn" data-act="new-card">Add a card</button></p></section>`;
}

function entryRow(e, showCard = true) {
  const plus = L.TYPES[e.type].sign < 0;
  const main = e.note || (e.type === 'purchase' ? catName(e.categoryId) : L.TYPES[e.type].label);
  const sub = [e.type === 'purchase' ? (e.note ? catName(e.categoryId) : '') : (e.note ? L.TYPES[e.type].label : ''), showCard ? cardOf(e.cardId)?.name : ''].filter(Boolean).join(', ');
  return `<button type="button" class="entry" data-act="edit-entry" data-id="${e.id}">
    <span><b>${esc(main)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
    <span class="amt ${plus ? 'credit' : ''}">${plus ? '-' : ''}${money(e.amount)}</span></button>`;
}

function entryList(entries, showCard) {
  if (!entries.length) return '<p class="quiet">Nothing here yet.</p>';
  const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  let html = '';
  let day = '';
  for (const e of sorted.slice(0, ui.limit)) {
    if (e.date !== day) { day = e.date; html += `<h3>${day === today() ? 'Today' : shortDate(day)}</h3>`; }
    html += entryRow(e, showCard);
  }
  if (sorted.length > ui.limit) html += `<p><button type="button" class="btn" data-act="more">Show more (${sorted.length - ui.limit} left)</button></p>`;
  return `<div class="entries">${html}</div>`;
}

function cardView() {
  const c = cardOf(ui.cardId);
  const bal = L.balance(c, data.entries, today());
  const d = dueText(c);
  const mine = data.entries.filter((e) => e.cardId === c.id);
  const interest = L.monthlyInterest(bal, c.apr);
  return `<section class="body top"><p><button type="button" class="link" data-act="back">‹ All cards</button></p>
    <div class="split"><div>${plastic(c, 'div')}<p class="due ${d.cls}">${d.text}</p>
      ${interest ? `<p class="quiet">At ${c.apr}% APR, carrying this balance costs roughly ${money(interest)} a month.</p>` : ''}
      <p class="actions"><button type="button" class="btn primary" data-act="new-entry" data-type="payment">Record payment</button>
      <button type="button" class="btn" data-act="new-entry">Add purchase</button>
      ${c.dueDay ? '<button type="button" class="btn" data-act="calendar">Due date reminder</button>' : ''}
      <button type="button" class="btn" data-act="edit-card">Edit card</button></p></div>
    <div><h2>Activity</h2>${entryList(mine, false)}</div></div></section>`;
}

const matching = () => {
  const q = ui.search.trim().toLowerCase();
  return data.entries.filter((e) => (!ui.filter || e.type === ui.filter)
    && (!q || [e.note, catName(e.categoryId), cardOf(e.cardId)?.name, (e.amount / 100).toFixed(2)].some((s) => (s || '').toLowerCase().includes(q))));
};

function activityView() {
  return `<section class="body top"><h1>Activity</h1>
    <div class="filters"><input id="search" type="search" placeholder="Search notes, cards, amounts" aria-label="Search" value="${esc(ui.search)}">
    <select id="filter" aria-label="Type"><option value="">All types</option>${Object.entries(L.TYPES).map(([k, t]) => `<option value="${k}" ${ui.filter === k ? 'selected' : ''}>${t.label}</option>`).join('')}</select></div>
    <div id="results">${entryList(matching(), true)}</div></section>`;
}

function bars(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<ul class="bars">${rows.map((r) => `<li><span class="row"><span>${esc(r.label)}</span><b>${money(r.value)}</b></span>
    <span class="bar"><i style="width:${Math.max(0, (r.value / max) * 100)}%"></i></span></li>`).join('')}</ul>`;
}

function spendingView() {
  const s = L.monthSummary(data.entries, ui.month);
  const year = L.monthSummary(data.entries, ui.month.slice(0, 4));
  const rows = (obj, label) => Object.entries(obj).map(([k, value]) => ({ label: label(k), value })).sort((a, b) => b.value - a.value);
  const months = [-5, -4, -3, -2, -1, 0].map((n) => L.shiftMonth(ui.month, n)).map((ym) => ({ ym, v: L.monthSummary(data.entries, ym).spent }));
  const max = Math.max(1, ...months.map((m) => m.v));
  const any = Object.keys(s.byCategory).length;
  return `<header class="hero"><div class="month"><button type="button" data-act="month" data-id="-1" aria-label="Previous month">‹</button>
      <h1>${monthName(ui.month)}</h1><button type="button" data-act="month" data-id="1" aria-label="Next month" ${ui.month >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>
      <p class="total">${money(s.spent)}</p><p>Purchases minus refunds</p></header>
    <section class="body"><div class="split"><div><h2>By category</h2>${any ? bars(rows(s.byCategory, catName)) : '<p class="quiet">No purchases this month.</p>'}
      ${any ? `<h2>By card</h2>${bars(rows(s.byCard, (id) => cardOf(id)?.name || ''))}` : ''}</div>
    <div><h2>Last six months</h2><div class="columns">${months.map((m) => `<div><span>${m.v ? `$${Math.round(m.v / 100).toLocaleString('en-US')}` : ''}</span><i class="${m.ym === ui.month ? 'now' : ''}" style="height:${Math.max(1, (m.v / max) * 120)}px"></i><small>${monthName(m.ym, 'short')}</small></div>`).join('')}</div>
      <h2>Interest and fees</h2><dl><dt>Interest this month</dt><dd>${money(s.interest)}</dd><dt>Fees this month</dt><dd>${money(s.fees)}</dd>
      <dt>Both in ${ui.month.slice(0, 4)}</dt><dd>${money(year.interest + year.fees)}</dd><dt>Payments this month</dt><dd>${money(s.paid)}</dd></dl></div></div></section>`;
}

function settingsView() {
  const last = data.meta.lastBackup;
  return `<section class="body top"><h1>Settings</h1><div class="split"><div>
    <h2>Backup</h2><p>${last ? `Last backup: ${shortDate(L.toIso(new Date(last)))}.` : 'No backup yet.'} The file is not encrypted, so keep it somewhere private.</p>
    <p class="actions"><button type="button" class="btn primary" data-act="export">Back up now</button><button type="button" class="btn" data-act="import">Restore a backup</button></p>
    <h2>Storage</h2><p>${persisted ? 'Protected storage is on. The system should not clear your data to free up space.' : 'Protected storage has not been granted, so the system could clear your data if space runs low. Back up regularly.'}</p>
    <p>Removing the app from your Home Screen can delete everything in it. Back up first.</p></div>
    <div><h2>Categories</h2><div class="entries">${[...data.categories].sort(byName).map((c) => `<button type="button" class="entry" data-act="edit-category" data-id="${c.id}"><b>${esc(c.name)}</b><span class="quiet">Edit</span></button>`).join('')}</div>
    <p><button type="button" class="btn" data-act="new-category">Add a category</button></p></div></div></section>`;
}

function render() {
  if (ui.cardId && !cardOf(ui.cardId)) ui.cardId = null;
  view.innerHTML = { cards: ui.cardId ? cardView : cardsView, activity: activityView, spending: spendingView, settings: settingsView }[ui.tab]();
  for (const b of document.querySelectorAll('#tabs [data-act=tab]')) {
    if (b.dataset.id === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}

function go(change) {
  Object.assign(ui, { limit: 100 }, change);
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
const amountValue = (cents) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2));

function cardSheet(card) {
  const c = card || { name: '', last4: '', opening: null, limit: null, apr: null, statementDay: null, dueDay: null, color: L.COLORS[data.cards.length % L.COLORS.length] };
  openSheet(card ? 'Edit card' : 'Add a card', `
    ${field('name', 'Card name', `maxlength="60" value="${esc(c.name)}"`)}
    <div class="two">${field('last4', 'Last 4 digits', `inputmode="numeric" maxlength="4" value="${esc(c.last4)}"`, 'Optional')}
    ${field('opening', card ? 'Starting balance' : 'Balance today', `inputmode="decimal" placeholder="0.00" value="${amountValue(c.opening)}"`, card ? 'Before any entries here' : 'What you owe right now')}
    ${field('limit', 'Credit limit', `inputmode="decimal" value="${amountValue(c.limit)}"`, 'Optional')}
    ${field('apr', 'APR %', `inputmode="decimal" value="${c.apr ?? ''}"`, 'Optional')}
    ${field('statementDay', 'Statement day', `inputmode="numeric" maxlength="2" value="${c.statementDay ?? ''}"`, 'Day of month, 1 to 31')}
    ${field('dueDay', 'Due day', `inputmode="numeric" maxlength="2" value="${c.dueDay ?? ''}"`, 'Day of month, 1 to 31')}</div>
    <fieldset class="swatches"><legend>Color</legend>${L.COLORS.map((k) => `<label><input type="radio" name="color" value="${k}" ${k === c.color ? 'checked' : ''}><span class="${k}">${k}</span></label>`).join('')}</fieldset>`,
  async (f) => {
    const text = (k) => f.get(k).trim();
    const name = text('name');
    const last4 = text('last4');
    const opening = text('opening') === '' ? 0 : L.parseMoney(text('opening'));
    const limit = text('limit') === '' ? null : L.parseMoney(text('limit'));
    const apr = text('apr') === '' ? null : Number(text('apr'));
    const days = ['statementDay', 'dueDay'].map((k) => (text(k) === '' ? null : Number(text(k))));
    if (!name) return 'Give the card a name.';
    if (last4 && !/^\d{4}$/.test(last4)) return 'Enter exactly 4 digits, or leave it empty.';
    if (opening === null) return 'Enter the balance as an amount, such as 250.00.';
    if (text('limit') && (limit === null || limit < 0)) return 'Enter the credit limit as an amount, such as 5000.';
    if (apr !== null && !(apr >= 0 && apr <= 100)) return 'Enter the APR as a number from 0 to 100.';
    if (days.some((n) => n !== null && !(Number.isInteger(n) && n >= 1 && n <= 31))) return 'Statement day and due day must be from 1 to 31.';
    if ((days[0] === null) !== (days[1] === null)) return 'Enter both the statement day and the due day, or neither.';
    const saved = { id: card?.id || newId(), name, last4, opening, limit, apr, statementDay: days[0], dueDay: days[1], color: f.get('color'), created: card?.created || today() };
    return save({ put: { cards: [saved] } }, card ? 'Card updated' : 'Card added');
  }, { remove: card ? 'delete-card' : '' });
  sheet.dataset.id = card?.id || '';
}

function entrySheet(entry, preset = {}) {
  if (!data.cards.length) { toast('Add a card first.'); return; }
  const e = entry || { type: 'purchase', cardId: ui.tab === 'cards' && ui.cardId ? ui.cardId : data.meta.lastCard, amount: null, date: today(), categoryId: null, note: '', ...preset };
  openSheet(entry ? 'Edit entry' : 'Add an entry', `
    <fieldset class="types"><legend>Type</legend>${Object.entries(L.TYPES).map(([k, t]) => `<label><input type="radio" name="type" value="${k}" ${k === e.type ? 'checked' : ''}><span>${t.label}</span></label>`).join('')}</fieldset>
    ${field('amount', 'Amount', `class="amount" inputmode="decimal" placeholder="0.00" value="${amountValue(e.amount)}"`)}
    <div class="two"><label for="cardId">Card<select id="cardId" name="cardId">${[...data.cards].sort(byName).map((c) => `<option value="${c.id}" ${c.id === e.cardId ? 'selected' : ''}>${esc(c.name)} ${esc(c.last4)}</option>`).join('')}</select></label>
    ${field('date', 'Date', `type="date" max="${today()}" value="${e.date}"`)}</div>
    <label for="categoryId" class="category">Category<select id="categoryId" name="categoryId"><option value="">Uncategorized</option>${[...data.categories].sort(byName).map((c) => `<option value="${c.id}" ${c.id === e.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    ${field('note', 'Note', `maxlength="120" value="${esc(e.note)}"`, 'Optional')}`,
  async (f) => {
    const amount = L.parseMoney(f.get('amount'));
    const date = f.get('date');
    const type = f.get('type');
    if (amount === null || amount <= 0) return 'Enter an amount above zero, such as 12.50.';
    if (!L.isDate(date)) return 'Pick a date.';
    if (date > today()) return 'The date cannot be in the future.';
    const saved = { id: entry?.id || newId(), cardId: f.get('cardId'), type, amount, date, note: f.get('note').trim(),
      categoryId: (type === 'purchase' || type === 'refund') && f.get('categoryId') ? f.get('categoryId') : null, at: entry?.at || Date.now() };
    return save({ put: { entries: [saved], meta: [{ id: 'lastCard', value: saved.cardId }] } }, entry ? 'Entry updated' : `${L.TYPES[type].label} added`);
  }, { remove: entry ? 'delete-entry' : '' });
  sheet.dataset.id = entry?.id || '';
  if (!entry) $('#amount').focus();
}

function categorySheet(cat) {
  openSheet(cat ? 'Edit category' : 'Add a category', field('name', 'Name', `maxlength="40" value="${esc(cat?.name || '')}"`), async (f) => {
    const name = f.get('name').trim();
    if (!name) return 'Give the category a name.';
    if (data.categories.some((c) => c.id !== cat?.id && c.name.toLowerCase() === name.toLowerCase())) return 'That category already exists.';
    return save({ put: { categories: [{ id: cat?.id || newId(), name }] } }, 'Category saved');
  }, { remove: cat ? 'delete-category' : '' });
  sheet.dataset.id = cat?.id || '';
}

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
  const file = new File([JSON.stringify(L.makeBackup(data, now), null, 1)], `card-tracker-${today()}.json`, { type: 'application/json' });
  if (!await shareOrDownload(file)) { toast('Backup cancelled.'); return; }
  await save({ put: { meta: [{ id: 'lastBackup', value: now }] } }, 'Backup file created. Check that it saved.');
}

async function importBackup(file) {
  let b;
  try { b = L.readBackup(await file.text()); } catch (err) { toast(err.message); return; }
  const count = (d) => `${d.cards.length} card${d.cards.length === 1 ? '' : 's'} and ${d.entries.length} entr${d.entries.length === 1 ? 'y' : 'ies'}`;
  openSheet('Restore this backup?', `<p>The file${b.exportedAt ? ` from ${shortDate(L.toIso(new Date(b.exportedAt)))}` : ''} has ${count(b)}.</p>
    <p>It replaces everything on this device now: ${count(data)}.</p>`, () => {
    const old = { ...data, lastBackup: data.meta.lastBackup };
    ui.cardId = null;
    return replaceAll({ ...b, lastBackup: b.exportedAt }, 'Backup restored', () => replaceAll(old, 'Restore undone'));
  }, { action: 'Replace and restore' });
}

function calendarSheet() {
  const c = cardOf(ui.cardId);
  const file = () => new File([L.makeCalendar(c, today(), new Date().toISOString())], 'payment-due.ics', { type: 'text/calendar' });
  openSheet('Due date reminder', `<p>This makes a monthly calendar event for ${esc(c.name)}, with alerts at 9 am three days before and on the due date.</p>
    <p>If you change the due day later, delete the old event and add a new one.</p>
    ${isIPhone && navigator.canShare?.({ files: [file()] }) ? '<p><button type="button" class="link" data-act="share-calendar">Not opening? Share the file instead</button></p>' : ''}`,
  () => { download(file()); return true; }, { action: 'Add to calendar' });
  calendarSheet.share = () => shareOrDownload(file());
}

// ---------- events ----------
const actions = {
  tab: (id) => go({ tab: id, cardId: null }),
  'open-card': (id) => go({ cardId: id }),
  back: () => go({ cardId: null }),
  more: () => { ui.limit += 100; render(); },
  month: (by) => go({ month: L.shiftMonth(ui.month, Number(by)) }),
  close: () => sheet.close(),
  'new-card': () => cardSheet(),
  'edit-card': () => cardSheet(cardOf(ui.cardId)),
  'new-entry': (_, el) => entrySheet(null, el.dataset.type ? { type: el.dataset.type } : {}),
  'edit-entry': (id) => entrySheet(data.entries.find((e) => e.id === id)),
  'new-category': () => categorySheet(),
  'edit-category': (id) => categorySheet(data.categories.find((c) => c.id === id)),
  export: exportBackup,
  import: () => { $('#import-file').value = ''; $('#import-file').click(); },
  calendar: calendarSheet,
  'share-calendar': () => calendarSheet.share(),
  'delete-entry': async () => {
    const e = data.entries.find((x) => x.id === sheet.dataset.id);
    if (await save({ del: { entries: [e.id] } }, 'Entry deleted', () => save({ put: { entries: [e] } }, 'Entry restored'))) sheet.close();
  },
  'delete-card': () => {
    const c = cardOf(sheet.dataset.id);
    const mine = data.entries.filter((e) => e.cardId === c.id);
    openSheet(`Delete ${esc(c.name)}?`, `<p>This also deletes its ${mine.length} entr${mine.length === 1 ? 'y' : 'ies'}, and removes them from your spending totals.</p>`,
      () => save({ del: { cards: [c.id], entries: mine.map((e) => e.id) } }, 'Card deleted', () => save({ put: { cards: [c], entries: mine } }, 'Card restored')), { action: 'Delete card' });
  },
  'delete-category': async () => {
    const c = data.categories.find((x) => x.id === sheet.dataset.id);
    const used = data.entries.filter((e) => e.categoryId === c.id);
    if (await save({ del: { categories: [c.id] }, put: { entries: used.map((e) => ({ ...e, categoryId: null })) } },
      `Category deleted. ${used.length} now uncategorized.`, () => save({ put: { categories: [c], entries: used } }, 'Category restored'))) sheet.close();
  },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (el) actions[el.dataset.act](el.dataset.id, el);
});
let busy = false;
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
view.addEventListener('input', (ev) => {
  if (ev.target.id === 'search') ui.search = ev.target.value;
  else if (ev.target.id === 'filter') ui.filter = ev.target.value;
  else return;
  ui.limit = 100;
  $('#results').innerHTML = entryList(matching(), true);
});
$('#import-file').addEventListener('change', (ev) => { if (ev.target.files[0]) importBackup(ev.target.files[0]); });
// Coming back to the app: the date may have changed, or another tab saved something.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || sheet.open || document.activeElement?.id === 'search') return;
  try { data = await loadAll(); render(); } catch (err) { console.error(err); }
});

async function start() {
  try {
    data = await loadAll();
    if (!data.meta.ready) {
      await write({ put: { categories: DEFAULT_CATEGORIES.map((name) => ({ id: newId(), name })), meta: [{ id: 'ready', value: true }] } });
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
