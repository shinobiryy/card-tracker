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

const at = (c, e, t) => L.currentBill(c, e, t);
const fresh = { ...card, created: '2026-03-06' }; // no older bill can be late

test('billing dates and states', () => {
  const t = '2026-03-20';
  const b = at(fresh, [], t);
  assert.deepEqual([b.state, b.due, b.from, b.to, b.left], ['due', '2026-04-05', '2026-02-11', '2026-03-10', 10000]);
  assert.equal(at(fresh, [entry('payment', 900, '2026-03-15')], t).state, 'partial');
  const full = at(fresh, [entry('payment', 10000, '2026-03-15')], t);
  assert.deepEqual([full.state, full.paidOn], ['paid', '2026-03-15']);
  assert.equal(at(fresh, [entry('purchase', 7000, '2026-03-12')], t).left, 10000); // next bill's purchase
  assert.equal(at(fresh, [], '2026-03-08').state, 'open');
  assert.equal(at({ ...fresh, opening: 0 }, [], t).state, 'clear');
  const end = at({ ...fresh, statementDay: 31, dueDay: 25 }, [], '2026-03-20');
  assert.deepEqual([end.from, end.to], ['2026-02-01', '2026-02-28']);
});

test('marking a bill as paid', () => {
  const t = '2026-03-20';
  const mark = (due) => [{ due, on: '2026-03-18', entryId: null }];
  assert.equal(at({ ...fresh, paid: mark('2026-04-05') }, [], t).state, 'paid');
  assert.equal(at({ ...fresh, paid: mark('2026-04-05'), dueDay: 3 }, [], t).state, 'paid');
  assert.equal(at({ ...fresh, paid: mark('2026-03-05') }, [], t).state, 'due');
  // the next month starts unpaid again
  assert.equal(at({ ...fresh, paid: mark('2026-04-05') }, [], '2026-04-20').due, '2026-05-05');
  assert.equal(at({ ...fresh, paid: mark('2026-04-05') }, [], '2026-04-20').state, 'due');
});

test('due dates only, without a balance', () => {
  const c = { ...fresh, opening: null };
  assert.deepEqual([at(c, [], '2026-03-20').state, at(c, [], '2026-03-20').left], ['due', null]);
  assert.equal(at(c, [entry('payment', 1, '2026-03-19')], '2026-03-20').state, 'paid');
  assert.equal(at(c, [], '2026-04-06').state, 'late');
});

test('late only when nothing was recorded and the card already existed', () => {
  const late = at(card, [], '2026-03-08');
  assert.deepEqual([late.state, late.due], ['late', '2026-03-05']);
  assert.notEqual(at({ ...card, created: '2026-03-08' }, [], '2026-03-08').state, 'late');
  assert.notEqual(at({ ...card, opening: 0 }, [], '2026-03-08').state, 'late');
  assert.notEqual(at(card, [entry('payment', 2500, '2026-03-07')], '2026-03-08').state, 'late');
  assert.notEqual(at({ ...card, created: '2026-02-20' }, [], '2026-03-05').state, 'late'); // due today
  assert.equal(at({ ...card, dueDay: null }, [], '2026-03-08'), null);
});

test('backup round trip and rejection', () => {
  const data = { cards: [{ ...card, paid: [{ due: '2026-02-05', on: '2026-02-01', entryId: null }] }, { ...card, id: 'c2', opening: null, paid: [] }], categories: [{ id: 'food', name: 'Food' }], entries: [entry('purchase', 5000, '2026-02-01', { categoryId: 'food' })] };
  const good = L.makeBackup(data, '2026-02-02T00:00:00.000Z');
  const { exportedAt, ...back } = L.readBackup(JSON.stringify(good));
  assert.deepEqual(back, data);
  assert.equal(exportedAt, '2026-02-02T00:00:00.000Z');
  const broken = (f) => { const c = structuredClone(good); f(c); return () => L.readBackup(JSON.stringify(c)); };
  const old = structuredClone(good);
  delete old.cards[0].paid; // made by the first version of the app
  assert.deepEqual(L.readBackup(JSON.stringify(old)).cards[0].paid, []);
  assert.throws(broken((c) => { c.cards[0].paid[0].on = 'x'; }));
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
