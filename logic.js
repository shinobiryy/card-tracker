// Money and date rules. No browser APIs here, so it can be tested with Node.
// Amounts are whole cents. Dates are local "YYYY-MM-DD" strings.

export const TYPES = {
  purchase: { label: 'Purchase', sign: 1 },
  payment: { label: 'Payment', sign: -1 },
  refund: { label: 'Refund', sign: -1 },
  interest: { label: 'Interest', sign: 1 },
  fee: { label: 'Fee', sign: 1 },
};

export const COLORS = ['plum', 'coral', 'cobalt', 'forest', 'ink', 'ochre'];

const pad = (n) => String(n).padStart(2, '0');
export const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export const toIso = (date) => iso(date.getFullYear(), date.getMonth() + 1, date.getDate());
const parts = (s) => s.split('-').map(Number);
const daysIn = (y, m) => new Date(y, m, 0).getDate();

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = parts(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
}

export function daysBetween(a, b) {
  const [y1, m1, d1] = parts(a);
  const [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function shiftMonth(ym, by) {
  const [y, m] = ym.split('-').map(Number);
  const n = y * 12 + (m - 1) + by;
  return `${Math.floor(n / 12)}-${pad((n % 12) + 1)}`;
}

// "1,234.5" -> 123450. Returns null when it is not a valid amount.
export function parseMoney(text) {
  const t = String(text).trim().replace(/^(-?)\$/, '$1');
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)?(\.\d{0,2})?$/.test(t) || !/\d/.test(t)) return null;
  const neg = t.startsWith('-');
  const [whole, frac = ''] = t.replace(/[-,]/g, '').split('.');
  const cents = Number(whole || 0) * 100 + Number(frac.padEnd(2, '0'));
  if (cents > 1e11) return null;
  return neg && cents ? -cents : cents;
}

export function fmtMoney(cents) {
  const s = (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cents < 0 ? '-' : ''}$${s}`;
}

export function balance(card, entries, upTo) {
  let sum = card.opening;
  for (const e of entries) {
    if (e.cardId === card.id && (!upTo || e.date <= upTo)) sum += TYPES[e.type].sign * e.amount;
  }
  return sum;
}

// A day such as 31 falls on the last day of shorter months.
const onDay = (ym, day) => {
  const [y, m] = ym.split('-').map(Number);
  return iso(y, m, Math.min(day, daysIn(y, m)));
};

export function nextOn(day, from) {
  const d = onDay(from.slice(0, 7), day);
  return d >= from ? d : onDay(shiftMonth(from.slice(0, 7), 1), day);
}

export function lastBefore(day, before) {
  const d = onDay(before.slice(0, 7), day);
  return d < before ? d : onDay(shiftMonth(before.slice(0, 7), -1), day);
}

function cycle(card, entries, due, today) {
  const closes = lastBefore(card.statementDay, due);
  const statement = balance(card, entries, closes);
  let credits = 0;
  let paid = 0;
  for (const e of entries) {
    if (e.cardId !== card.id || e.date <= closes || e.date > today) continue;
    if (TYPES[e.type].sign < 0) credits += e.amount;
    if (e.type === 'payment') paid += e.amount;
  }
  return { due, closes, statement, paid, left: Math.max(0, statement - credits) };
}

// states: late (due date passed with no payment recorded), open (statement not
// closed yet), clear (nothing left to pay), partial, due
export function dueInfo(card, entries, today) {
  if (!card.dueDay || !card.statementDay) return null;
  const previous = cycle(card, entries, lastBefore(card.dueDay, today), today);
  if (previous.due >= card.created && previous.left > 0 && previous.paid === 0) {
    return { ...previous, state: 'late' };
  }
  const next = cycle(card, entries, nextOn(card.dueDay, today), today);
  if (next.closes >= today) return { ...next, state: 'open', left: Math.max(0, balance(card, entries, today)) };
  if (next.left === 0) return { ...next, state: 'clear' };
  return { ...next, state: next.paid > 0 ? 'partial' : 'due' };
}

// Rough: one month of interest on the whole balance.
export const monthlyInterest = (bal, apr) => (bal > 0 && apr ? Math.round((bal * apr) / 1200) : 0);

// Spending is purchases minus refunds. Interest and fees are counted apart.
export function monthSummary(entries, ym) {
  const out = { spent: 0, interest: 0, fees: 0, paid: 0, byCategory: {}, byCard: {} };
  for (const e of entries) {
    if (!e.date.startsWith(ym)) continue;
    if (e.type === 'interest') out.interest += e.amount;
    else if (e.type === 'fee') out.fees += e.amount;
    else if (e.type === 'payment') out.paid += e.amount;
    else {
      const v = TYPES[e.type].sign * e.amount;
      const cat = e.categoryId || '';
      out.spent += v;
      out.byCategory[cat] = (out.byCategory[cat] || 0) + v;
      out.byCard[e.cardId] = (out.byCard[e.cardId] || 0) + v;
    }
  }
  return out;
}

export function makeBackup({ cards, entries, categories }, when) {
  return { app: 'card-tracker', version: 1, exportedAt: when, cards, entries, categories };
}

// Checks every field and copies only known ones. Throws a readable message.
export function readBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { throw new Error('This file is not a Card Tracker backup.'); }
  if (!b || b.app !== 'card-tracker') throw new Error('This file is not a Card Tracker backup.');
  if (b.version !== 1) throw new Error('This backup comes from a different version of the app.');
  const bad = (what) => { throw new Error(`The backup is damaged: ${what}.`); };
  const list = (v, what) => (Array.isArray(v) ? v : bad(`${what} are missing`));
  const id = (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
  const str = (v, max) => typeof v === 'string' && v.length <= max;
  const day = (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 31);
  const unique = (items, what) => {
    if (new Set(items.map((i) => i.id)).size !== items.length) bad(`duplicate ${what}`);
    return items;
  };

  const cards = unique(list(b.cards, 'cards').map((c) => {
    if (!c || !id(c.id) || !str(c.name, 60) || !c.name || !/^(\d{4})?$/.test(c.last4 ?? 'x')
      || !Number.isSafeInteger(c.opening) || !(c.limit === null || (Number.isSafeInteger(c.limit) && c.limit >= 0))
      || !(c.apr === null || (Number.isFinite(c.apr) && c.apr >= 0 && c.apr <= 100))
      || !day(c.statementDay) || !day(c.dueDay) || !COLORS.includes(c.color) || !isDate(c.created)) bad('a card is invalid');
    const { name, last4, opening, limit, apr, statementDay, dueDay, color, created } = c;
    return { id: c.id, name, last4, opening, limit, apr, statementDay, dueDay, color, created };
  }), 'cards');
  const categories = unique(list(b.categories, 'categories').map((c) => {
    if (!c || !id(c.id) || !str(c.name, 40) || !c.name) bad('a category is invalid');
    return { id: c.id, name: c.name };
  }), 'categories');
  const cardIds = new Set(cards.map((c) => c.id));
  const catIds = new Set(categories.map((c) => c.id));
  const entries = unique(list(b.entries, 'entries').map((e) => {
    if (!e || !id(e.id) || !cardIds.has(e.cardId) || !Object.hasOwn(TYPES, e.type)
      || !Number.isSafeInteger(e.amount) || e.amount <= 0 || !isDate(e.date) || !str(e.note, 120)
      || !(e.categoryId === null || catIds.has(e.categoryId)) || !Number.isFinite(e.at)) bad('an entry is invalid');
    const { cardId, type, amount, date, note, categoryId, at } = e;
    return { id: e.id, cardId, type, amount, date, note, categoryId, at };
  }), 'entries');
  const exportedAt = typeof b.exportedAt === 'string' && !Number.isNaN(Date.parse(b.exportedAt)) ? b.exportedAt : null;
  return { cards, entries, categories, exportedAt };
}

// One repeating all-day event with alerts at 9 am, three days before and on the day.
export function makeCalendar(card, today, stamp) {
  const text = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, ' ');
  const start = nextOn(card.dueDay, today);
  const [y, m, d] = parts(start);
  const end = toIso(new Date(y, m - 1, d + 1));
  const compact = (s) => s.replaceAll('-', '');
  // Days 29 to 31 use the last matching day, so short months are not skipped.
  let rule = `FREQ=MONTHLY;BYMONTHDAY=${card.dueDay}`;
  if (card.dueDay > 28) {
    const days = [28, 29, 30, 31].filter((n) => n <= card.dueDay);
    rule = `FREQ=MONTHLY;BYMONTHDAY=${days.join(',')};BYSETPOS=-1`;
  }
  const alarm = (trigger) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Credit card payment', `TRIGGER:${trigger}`, 'END:VALARM'];
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Card Tracker//EN', 'BEGIN:VEVENT',
    `UID:${card.id}@card-tracker`, `DTSTAMP:${stamp.replace(/[-:]|\.\d+/g, '')}`,
    `DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${compact(end)}`,
    `RRULE:${rule}`, `SUMMARY:${text(card.name)} payment due`,
    ...alarm('-P2DT15H'), ...alarm('PT9H'),
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
