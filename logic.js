// Money and date rules. No browser APIs here, so it can be tested with Node.
// Amounts are whole cents. Dates are local "YYYY-MM-DD" strings.

// Only payments are used now. The others can still appear in data from earlier
// versions, which is kept but not shown.
const TYPES = ['payment', 'purchase', 'refund', 'interest', 'fee'];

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
  const t = String(text).trim().replace(/^(-?)[₱$]/, '$1');
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)?(\.\d{0,2})?$/.test(t) || !/\d/.test(t)) return null;
  const neg = t.startsWith('-');
  const [whole, frac = ''] = t.replace(/[-,]/g, '').split('.');
  const cents = Number(whole || 0) * 100 + Number(frac.padEnd(2, '0'));
  if (cents > 1e11) return null;
  return neg && cents ? -cents : cents;
}

export function fmtMoney(cents) {
  const s = (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cents < 0 ? '-' : ''}₱${s}`;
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

export function addDays(s, n) {
  const [y, m, d] = parts(s);
  return toIso(new Date(y, m - 1, d + n));
}

// There is one due date per calendar month, so marks still match if the due day is edited.
const markFor = (card, due) => (card.paid || []).find((m) => m.due.slice(0, 7) === due.slice(0, 7));

function bill(card, entries, due, today) {
  const to = lastBefore(card.statementDay, due);
  const from = addDays(lastBefore(card.statementDay, to), 1);
  const nextTo = lastBefore(card.statementDay, nextOn(card.dueDay, addDays(due, 1)));
  const mark = markFor(card, due);
  // A payment tied to a bill counts for that bill only. Others count for the
  // bill that was out on the day they were made.
  const tied = new Set((card.paid || []).map((m) => m.entryId));
  const paid = entries.filter((e) => e.cardId === card.id && e.type === 'payment'
    && (tied.has(e.id) ? mark?.entryId === e.id : e.date > to && e.date <= nextTo && e.date <= today));
  const amount = paid.reduce((sum, e) => sum + (e.amount || 0), 0) || null;
  const dates = paid.map((e) => e.date).sort();
  return { due, from, to, mark, amount, state: mark || paid.length ? 'paid' : 'due', paidOn: mark?.on || dates.at(-1) || null };
}

// The bill to show now. States: late (due date passed, no payment), due, paid,
// open (billing period still running).
export function currentBill(card, entries, today) {
  if (!card.dueDay || !card.statementDay) return null;
  const previous = bill(card, entries, lastBefore(card.dueDay, today), today);
  if (previous.due >= card.created && previous.state === 'due') return { ...previous, state: 'late' };
  const next = bill(card, entries, nextOn(card.dueDay, today), today);
  return next.to >= today && !next.mark ? { ...next, state: 'open' } : next;
}

// Earlier versions could mark a bill as paid without a payment entry. Gives each
// of those an entry, so every payment shows in Record. Returns only what changed.
export function upgrade({ cards, entries }, makeId) {
  const out = { cards: [], entries: [] };
  const known = new Set(entries.map((e) => e.id));
  for (const c of cards) {
    if (!(c.paid || []).some((m) => !known.has(m.entryId))) continue;
    out.cards.push({ ...c, paid: c.paid.map((m) => {
      if (known.has(m.entryId)) return m;
      const e = { id: makeId(), cardId: c.id, type: 'payment', amount: null, date: m.on, note: '', categoryId: null, at: 0 };
      out.entries.push(e);
      return { ...m, entryId: e.id };
    }) });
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
      || !(c.opening === null || Number.isSafeInteger(c.opening)) || !(c.limit === null || (Number.isSafeInteger(c.limit) && c.limit >= 0))
      || !(c.apr === null || (Number.isFinite(c.apr) && c.apr >= 0 && c.apr <= 100))
      || !day(c.statementDay) || !day(c.dueDay) || !COLORS.includes(c.color) || !isDate(c.created)) bad('a card is invalid');
    const { name, last4, opening, limit, apr, statementDay, dueDay, color, created } = c;
    // Backups made before bills could be marked as paid have no "paid" list.
    const paid = list(c.paid ?? [], 'paid bills').map((m) => {
      if (!m || !isDate(m.due) || !isDate(m.on) || !(m.entryId === null || id(m.entryId))) bad('a paid bill is invalid');
      return { due: m.due, on: m.on, entryId: m.entryId };
    });
    return { id: c.id, name, last4, opening, limit, apr, statementDay, dueDay, color, created, paid };
  }), 'cards');
  const categories = unique(list(b.categories, 'categories').map((c) => {
    if (!c || !id(c.id) || !str(c.name, 40) || !c.name) bad('a category is invalid');
    return { id: c.id, name: c.name };
  }), 'categories');
  const cardIds = new Set(cards.map((c) => c.id));
  const catIds = new Set(categories.map((c) => c.id));
  const entries = unique(list(b.entries, 'entries').map((e) => {
    if (!e || !id(e.id) || !cardIds.has(e.cardId) || !TYPES.includes(e.type)
      || !((e.amount === null && e.type === 'payment') || (Number.isSafeInteger(e.amount) && e.amount > 0)) || !isDate(e.date) || !str(e.note, 120)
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
