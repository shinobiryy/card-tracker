// TEMPORARY: made-up cards for trying the app. To remove this feature, delete
// this file and every line marked "sample" in app.js and sw.js.
import { addDays } from './logic.js';

export const isSample = (id) => String(id).startsWith('sample-');

// Built around today's date, so each card shows a different situation.
export function sampleData(today) {
  const cards = [];
  const entries = [];
  const add = (key, name, last4, color, dueIn, payments = [], balance = null, settled = false) => {
    const id = `sample-${key}`;
    const due = addDays(today, dueIn);
    const mine = payments.map(([daysAgo, amount, note], i) => ({
      id: `${id}-${i}`, cardId: id, type: 'payment', amount, date: addDays(today, -daysAgo), note: note || '', categoryId: null, at: -i,
    }));
    entries.push(...mine);
    cards.push({
      id, name, last4, color, opening: null, limit: null, apr: null,
      statementDay: Number(addDays(due, -20).slice(8)), dueDay: Number(due.slice(8)),
      created: dueIn < 0 ? addDays(today, -40) : today,
      balance, photo: null,
      paid: settled ? [{ due, on: mine[0].date, entryId: mine[0].id }] : [],
    });
  };
  add('late', 'Sample Shopping', '3310', 'coral', -3, [[35, 215000]], 348025);
  add('soon', 'Sample Visa', '4242', 'plum', 4, [[27, 864050, 'GCash'], [58, 720000]], 1245000);
  add('paid', 'Sample Mastercard', '1881', 'cobalt', 9, [[2, 1532075, 'Bank transfer'], [31, 990000]], null, true);
  add('due', 'Sample Cashback', '7005', 'forest', 16, [[18, 450000]]);
  add('many', 'Sample Rewards', '6402', 'teal', 21, [[13, 310000], [44, 275050, 'GCash'], [74, 501000], [105, 188000], [135, 420000, 'Bank transfer'], [166, 365000]], 612575);
  add('open', 'Sample Gold', '1001', 'ochre', 25, [[8, 1200000]], 89900);
  return { cards, entries };
}
