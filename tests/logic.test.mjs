import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';
import { existsSync, readFileSync } from 'node:fs';
import { DESIGNS, designFile } from '../designs.js';
import { sampleData } from '../sample.js';

const card = { id: 'c1', name: 'Visa', last4: '1234', opening: 10000, limit: 500000, apr: 24, statementDay: 10, dueDay: 5, color: 'plum', created: '2026-01-01', balance: null, photo: null, design: null };
let n = 0;
const entry = (type, amount, date, extra = {}) => ({ id: `e${++n}`, cardId: 'c1', type, amount, date, note: '', categoryId: null, at: n, ...extra });

test('parseMoney', () => {
  const cases = { '12': 1200, '12.5': 1250, '.99': 99, '1,234.56': 123456, '$40': 4000, '₱1,500': 150000, '-₱5': -500, '-5': -500, '-$5': -500, '0.29': 29 };
  for (const [k, v] of Object.entries(cases)) assert.equal(L.parseMoney(k), v, k);
  for (const k of ['', '.', '-', 'abc', '1.234', '1,23', '1e5']) assert.equal(L.parseMoney(k), null, k);
});

test('fmtMoney uses pesos', () => {
  assert.equal(L.fmtMoney(123456), '₱1,234.56');
  assert.equal(L.fmtMoney(-500), '-₱5.00');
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
const owing = { ...fresh, balance: 5000 };

test('billing dates and states', () => {
  const t = '2026-03-20';
  const b = at(owing, [], t);
  assert.deepEqual([b.state, b.due, b.from, b.to], ['due', '2026-04-05', '2026-02-11', '2026-03-10']);
  const paid = at(fresh, [entry('payment', 900, '2026-03-15'), entry('payment', null, '2026-03-16')], t);
  assert.deepEqual([paid.state, paid.paidOn, paid.amount], ['paid', '2026-03-16', 900]);
  assert.equal(at(owing, [entry('purchase', 7000, '2026-03-12')], t).state, 'due'); // old data is ignored
  assert.equal(at(owing, [entry('payment', 900, '2026-03-10')], t).state, 'due'); // before this bill closed
  assert.equal(at(owing, [], '2026-03-10').state, 'open');
  const end = at({ ...owing, statementDay: 31, dueDay: 25 }, [], '2026-03-20');
  assert.deepEqual([end.from, end.to], ['2026-02-01', '2026-02-28']);
});

test('marking a bill as paid', () => {
  const t = '2026-03-20';
  const mark = (due) => [{ due, on: '2026-03-18', entryId: null }];
  assert.equal(at({ ...fresh, paid: mark('2026-04-05') }, [], t).state, 'paid');
  assert.equal(at({ ...fresh, paid: mark('2026-04-05'), dueDay: 3 }, [], t).state, 'paid');
  assert.equal(at({ ...fresh, balance: 5000, paid: mark('2026-03-05') }, [], t).state, 'due');
  const later = at({ ...owing, paid: mark('2026-04-05') }, [], '2026-04-20');
  assert.deepEqual([later.due, later.state], ['2026-05-05', 'due']);
});

test('a late payment tied to one bill does not pay the next', () => {
  // bill due 04-05 is paid on 04-12, after the next bill closed on 04-10
  const e = entry('payment', 500, '2026-04-12');
  const c = { ...fresh, paid: [{ due: '2026-04-05', on: '2026-04-12', entryId: e.id }] };
  assert.equal(at(owing, [], '2026-04-12').due, '2026-04-05');
  assert.deepEqual([at(c, [e], '2026-04-12').due, at(c, [e], '2026-04-12').state], ['2026-04-05', 'paid']); // same day
  const b = at({ ...c, balance: 700 }, [e], '2026-04-13');
  assert.deepEqual([b.due, b.state], ['2026-05-05', 'due']);
});

test('with no balance there is no due bill, only the next billing date', () => {
  for (const balance of [null, undefined, 0]) {
    const b = at({ ...fresh, balance }, [], '2026-03-20');
    assert.deepEqual([b.state, b.from, b.to], ['idle', '2026-03-11', '2026-04-10']);
    assert.equal(at({ ...card, balance }, [], '2026-03-08').state, 'idle'); // never late
  }
  assert.equal(at(fresh, [], '2026-04-10').to, '2026-04-10'); // still that bill on its last day
  assert.equal(at(fresh, [], '2026-04-11').to, '2026-05-10');
  // a balance added after paying is due with the next bill
  const again = at({ ...owing, paid: [{ due: '2026-04-05', on: '2026-03-20', entryId: null }] }, [], '2026-03-20');
  assert.deepEqual([again.state, again.due], ['open', '2026-05-05']);
});

test('late only when nothing was paid and the card already existed', () => {
  const card = { ...owing, created: '2026-01-01' };
  const late = at(card, [], '2026-03-08');
  assert.deepEqual([late.state, late.due], ['late', '2026-03-05']);
  assert.notEqual(at({ ...card, created: '2026-03-08' }, [], '2026-03-08').state, 'late');
  assert.notEqual(at(card, [entry('payment', 2500, '2026-03-07')], '2026-03-08').state, 'late');
  assert.notEqual(at({ ...card, created: '2026-02-20' }, [], '2026-03-05').state, 'late'); // due today
  assert.equal(at({ ...card, dueDay: null }, [], '2026-03-08'), null);
});

test('upgrade gives old paid marks an entry, once', () => {
  let k = 0;
  const cards = [{ ...card, paid: [{ due: '2026-02-05', on: '2026-02-01', entryId: null }] }, { ...card, id: 'c2' }];
  const more = L.upgrade({ cards, entries: [] }, () => `n${++k}`);
  assert.deepEqual([more.cards.length, more.entries.length, more.cards[0].paid[0].entryId, more.entries[0].date], [1, 1, 'n1', '2026-02-01']);
  assert.deepEqual(L.upgrade({ cards: more.cards, entries: more.entries }, () => 'x'), { cards: [], entries: [] });
});

test('backup round trip and rejection', () => {
  const data = { cards: [{ ...card, paid: [{ due: '2026-02-05', on: '2026-02-01', entryId: null }] }, { ...card, id: 'c2', opening: null, paid: [], balance: 125000, photo: 'data:image/jpeg;base64,AAAA' }], categories: [{ id: 'food', name: 'Food' }], entries: [entry('purchase', 5000, '2026-02-01', { categoryId: 'food' }), entry('payment', null, '2026-02-02')] };
  const good = L.makeBackup(data, '2026-02-02T00:00:00.000Z');
  const { exportedAt, holder, ...back } = L.readBackup(JSON.stringify(good));
  assert.deepEqual(back, data);
  assert.equal(exportedAt, '2026-02-02T00:00:00.000Z');
  const broken = (f) => { const c = structuredClone(good); f(c); return () => L.readBackup(JSON.stringify(c)); };
  const old = structuredClone(good);
  delete old.cards[0].paid; // made by the first version of the app
  assert.deepEqual(L.readBackup(JSON.stringify(old)).cards[0].paid, []);
  assert.throws(broken((c) => { c.cards[0].paid[0].on = 'x'; }));
  assert.throws(broken((c) => { c.cards[1].photo = 'data:image/jpeg;base64,AA" onerror="x'; }));
  assert.throws(broken((c) => { c.cards[1].photo = 'https://example.com/a.jpg'; }));
  assert.throws(broken((c) => { c.cards[1].balance = -1; }));
  assert.throws(() => L.readBackup('nope'));
  assert.throws(() => L.readBackup('null'));
  assert.throws(broken((c) => { c.app = 'x'; }));
  assert.throws(broken((c) => { c.version = 2; }));
  assert.throws(broken((c) => { delete c.entries; }));
  assert.throws(broken((c) => { c.entries[0].amount = 1.5; }));
  assert.throws(broken((c) => { c.entries[0].amount = null; }));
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

test('sample cards show every situation on any day', () => {
  for (let i = 0; i < 800; i++) {
    const day = L.addDays('2026-01-01', i);
    const { cards, entries } = sampleData(day);
    const states = cards.map((c) => L.currentBill(c, entries, day).state);
    assert.deepEqual(states, ['late', 'due', 'paid', 'idle', 'open', 'open'], day);
    L.readBackup(JSON.stringify(L.makeBackup({ cards, entries, categories: [] }, `${day}T00:00:00.000Z`)));
  }
});

test('amounts get commas while typing', () => {
  const cases = { '': '', '1': '1', '1234': '1,234', '12000000': '12,000,000', '12000000.00': '12,000,000.00', '1,2345': '12,345',
    '5.': '5.', '.5': '0.5', '1.239': '1.23', '1.2.3': '1.23', '007': '7', '0': '0', '₱1,500.50': '1,500.50', 'abc': '', '1234567890': '123,456,789' };
  for (const [k, v] of Object.entries(cases)) assert.equal(L.typeAmount(k), v, k);
  assert.equal(L.parseMoney('12,000,000.00'), 1200000000);
});

test('days accept only 1 to 31', () => {
  for (let i = 1; i <= 31; i++) assert(L.isDayText(String(i)));
  for (const k of ['0', '00', '05', '32', '40', '99', '311', 'a', '-1', '1.']) assert(!L.isDayText(k), k);
});

test('bank suggestions', () => {
  const first = { bd: 'BDO', bdo: 'BDO', east: 'EastWest', 'east west': 'EastWest', metor: 'Metrobank', metrobnk: 'Metrobank', landbank: 'Land Bank', unoin: 'UnionBank',
    chna: 'ChinaBank', securty: 'Security Bank', gotime: 'GoTyme', atom: 'Atome', samlon: 'Salmon', rcb: 'RCBC', pn: 'PNB' };
  for (const [k, v] of Object.entries(first)) assert.equal(L.suggestBanks(k)[0], v, k);
  assert.deepEqual(L.suggestBanks('s'), ['Salmon', 'Security Bank']);
  for (const k of ['', '  ', 'BDO', 'xyz', 'my wallet', 'BDO Gold', 'citi', 'hsbc']) assert.deepEqual(L.suggestBanks(k), [], k);
});

test('every design has its picture and is kept for offline use', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const id of Object.keys(DESIGNS)) {
    assert(existsSync(new URL(`../${designFile(id)}`, import.meta.url)), id);
    assert(sw.includes(`'${id}'`), id);
  }
  const file = (design) => JSON.stringify(L.makeBackup({ cards: [{ ...card, paid: [], design }], entries: [], categories: [] }, '2026-03-20T00:00:00.000Z'));
  assert.equal(L.readBackup(file('bpi-gold-rewards')).cards[0].design, 'bpi-gold-rewards');
  for (const bad of ['../x', 'toString', 5]) assert.throws(() => L.readBackup(file(bad)));
});

test('alerts come 15, 10, 5, 2 and 1 days before, and stop once paid', () => {
  const t = '2026-03-20'; // due 04-05
  const list = L.alertsFor([owing], [], t);
  assert.deepEqual(list.slice(0, 5).map((a) => [a.date, a.days]), [['2026-03-21', 15], ['2026-03-26', 10], ['2026-03-31', 5], ['2026-04-03', 2], ['2026-04-04', 1]]);
  assert.equal(list.length, 13 * 5);
  const paid = L.alertsFor([{ ...owing, paid: [{ due: '2026-04-05', on: t, entryId: null }] }], [], t);
  assert.deepEqual([paid.length, paid[0].due], [12 * 5, '2026-05-05']);
  assert.equal(L.alertsFor([owing], [], '2026-04-04')[0].days, 1); // today still counts
  assert.equal(L.alertsFor([{ ...owing, balance: null }], [], t).length, 0); // nothing to pay
  assert.equal(L.alertsFor([{ ...owing, dueDay: null }], [], t).length, 0);
});
