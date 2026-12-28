import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const card = { id: 'c1', name: 'Visa', last4: '1234', opening: 10000, limit: 500000, apr: 24, statementDay: 10, dueDay: 5, color: 'plum', created: '2026-01-01' };
let n = 0;
const entry = (type, amount, date, extra = {}) => ({ id: `e${++n}`, cardId: 'c1', type, amount, date, note: '', categoryId: null, at: n, ...extra });

test('parseMoney', () => {
  const cases = { '12': 1200, '12.5': 1250, '.99': 99, '1,234.56': 123456, '$40': 4000, '-5': -500, '-$5': -500, '0.29': 29 };
  for (const [k, v] of Object.entries(cases)) assert.equal(L.parseMoney(k), v, k);
  for (const k of ['', '.', '-', 'abc', '1.234', '1,23', '1e5']) assert.equal(L.parseMoney(k), null, k);
});

test('balance adds charges and subtracts payments and refunds', () => {
  const e = [entry('purchase', 5000, '2026-02-01'), entry('interest', 200, '2026-02-02'), entry('fee', 300, '2026-02-03'),
    entry('payment', 4000, '2026-02-04'), entry('refund', 500, '2026-02-05'), entry('purchase', 999, '2026-02-01', { cardId: 'other' })];
  assert.equal(L.balance(card, e), 11000);
  assert.equal(L.balance(card, e, '2026-02-01'), 15000);
});

test('days clamp to short months and cross years', () => {
  assert.equal(L.nextOn(31, '2026-02-10'), '2026-02-28');
  assert.equal(L.nextOn(31, '2028-02-10'), '2028-02-29');
  assert.equal(L.nextOn(5, '2026-12-28'), '2027-01-05');
  assert.equal(L.nextOn(5, '2026-12-05'), '2026-12-05');
  assert.equal(L.lastBefore(10, '2027-01-05'), '2026-12-10');
  assert.equal(L.lastBefore(5, '2026-12-05'), '2026-11-05');
  assert.equal(L.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(L.shiftMonth('2026-12', 1), '2027-01');
});

test('due states', () => {
  const t = '2026-03-20'; // statement closed 03-10, due 04-05
  const paidFeb = entry('payment', 100, '2026-02-20'); // keeps the previous cycle from being late
  assert.equal(L.dueInfo(card, [paidFeb], t).state, 'due');
  assert.equal(L.dueInfo(card, [paidFeb], t).due, '2026-04-05');
  assert.equal(L.dueInfo(card, [paidFeb], t).left, 9900);
  assert.equal(L.dueInfo(card, [paidFeb, entry('payment', 900, '2026-03-15')], t).state, 'partial');
  assert.equal(L.dueInfo(card, [paidFeb, entry('payment', 9900, '2026-03-15')], t).state, 'clear');
  // new purchases after the statement closed are not due yet
  assert.equal(L.dueInfo(card, [paidFeb, entry('purchase', 7000, '2026-03-12')], t).left, 9900);
  assert.equal(L.dueInfo(card, [paidFeb], '2026-03-08').state, 'open');
});

test('late only when nothing was paid and the card already existed', () => {
  const late = L.dueInfo(card, [], '2026-03-08');
  assert.equal(late.state, 'late');
  assert.equal(late.due, '2026-03-05');
  assert.notEqual(L.dueInfo({ ...card, created: '2026-03-08' }, [], '2026-03-08').state, 'late');
  assert.notEqual(L.dueInfo({ ...card, opening: 0 }, [], '2026-03-08').state, 'late');
  assert.notEqual(L.dueInfo(card, [entry('payment', 2500, '2026-03-07')], '2026-03-08').state, 'late');
  assert.notEqual(L.dueInfo({ ...card, created: '2026-02-20' }, [], '2026-03-05').state, 'late'); // due today is not late
  assert.equal(L.dueInfo({ ...card, dueDay: null }, [], '2026-03-08'), null);
});

test('month summary', () => {
  const s = L.monthSummary([entry('purchase', 5000, '2026-02-01', { categoryId: 'food' }), entry('refund', 1000, '2026-02-09', { categoryId: 'food' }),
    entry('purchase', 300, '2026-02-10'), entry('fee', 50, '2026-02-10'), entry('payment', 700, '2026-02-10'), entry('purchase', 9, '2026-03-01')], '2026-02');
  assert.deepEqual([s.spent, s.fees, s.paid, s.byCategory.food, s.byCategory[''], s.byCard.c1], [4300, 50, 700, 4000, 300, 4300]);
});

test('interest estimate', () => {
  assert.equal(L.monthlyInterest(100000, 24), 2000);
  assert.equal(L.monthlyInterest(-100, 24), 0);
  assert.equal(L.monthlyInterest(100, null), 0);
});

test('backup round trip and rejection', () => {
  const data = { cards: [card], categories: [{ id: 'food', name: 'Food' }], entries: [entry('purchase', 5000, '2026-02-01', { categoryId: 'food' })] };
  const good = L.makeBackup(data, '2026-02-02T00:00:00.000Z');
  const { exportedAt, ...back } = L.readBackup(JSON.stringify(good));
  assert.deepEqual(back, data);
  assert.equal(exportedAt, '2026-02-02T00:00:00.000Z');
  const broken = (f) => { const c = structuredClone(good); f(c); return () => L.readBackup(JSON.stringify(c)); };
  assert.throws(() => L.readBackup('nope'));
  assert.throws(() => L.readBackup('null'));
  assert.throws(broken((c) => { c.app = 'x'; }));
  assert.throws(broken((c) => { c.version = 2; }));
  assert.throws(broken((c) => { delete c.entries; }));
  assert.throws(broken((c) => { c.entries[0].amount = 1.5; }));
  assert.throws(broken((c) => { c.entries[0].cardId = 'gone'; }));
  assert.throws(broken((c) => { c.entries[0].date = '2026-02-30'; }));
  assert.throws(broken((c) => { c.entries[0].type = 'constructor'; }));
  assert.throws(broken((c) => { c.cards[0].id = '"><img>'; }));
  assert.throws(broken((c) => { c.cards.push(c.cards[0]); }));
});

test('calendar', () => {
  const ics = L.makeCalendar({ ...card, name: 'A, B' }, '2026-12-28', '2026-12-28T10:00:00.000Z');
  assert.match(ics, /DTSTART;VALUE=DATE:20270105\r\nDTEND;VALUE=DATE:20270106/);
  assert.match(ics, /BYMONTHDAY=5\r\n/);
  assert.match(ics, /SUMMARY:A\\, B payment due/);
  assert.match(ics, /DTSTAMP:20261228T100000Z/);
  assert.match(L.makeCalendar({ ...card, dueDay: 30 }, '2026-12-28', '2026-12-28T10:00:00.000Z'), /BYMONTHDAY=28,29,30;BYSETPOS=-1/);
});
