// The balance printed on a payment receipt.
//
// The bug: buildReceipt worked the balance out as treatmentCost − amountPaid,
// leaving out money carried over from earlier visits. A visit that only
// clears an old due has a treatment cost of 0, so a ₹1,401 payment against a
// ₹1,401 carry-over printed "Balance Due: Rs. -1401" — on a receipt whose own
// billing panel, two inches above, correctly read ₹0.
//
// The balance is now passed in from the panel, so the receipt and the screen
// cannot disagree.

import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://clinic.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.localStorage = dom.window.localStorage;

const { buildReceipt } = await import('../src/views/Clinical.jsx');

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(JSON.stringify(got)).slice(0, 200)); }
};

const META = { visitId: 'P0001_104', dateLabel: '12 Dec 2026', name: 'Kshitij New Test',
  mobile: '9110968006', patientId: 'P0001', ageGender: '27 yrs · Male' };

const SPLITS = [
  { category: 'Custom', custom: 'Scaling & Polishing', amount: '1000' },
  { category: 'Custom', custom: 'Composite Restoration', amount: '401' },
];

/* ══ the reported case ══════════════════════════════════════════════════
   Nothing new treated, ₹1,401 carried over from before, ₹1,401 paid.
   The panel computes 0 + 1401 − 1401 = 0 and passes it in. */
let r = buildReceipt({ treatmentCost: '', amountPaid: '1401', paymentMode: 'Cash', paySplits: SPLITS }, META, 0);
check('clearing an old due leaves nothing owing', r.balanceDue === '0', r.balanceDue);
check('...and is not shown as the payment back to front', r.balanceDue !== '-1401', r.balanceDue);
check('...and reads as settled, not overdue', r.balanceColor === '#12805a', r.balanceColor);
check('...while the total is still what was paid', r.totalLabel === '₹1,401', r.totalLabel);
check('...matching the rows above it',
  r.lines.length === 2 && r.lines[0].amountLabel === '₹1,000' && r.lines[1].amountLabel === '₹401');

/* ══ still owing after this payment ═════════════════════════════════════
   ₹2,000 carried over, ₹1,401 paid against it: ₹599 left.
   A rule of "cost is 0, so the balance is 0" would wrongly print nothing. */
r = buildReceipt({ treatmentCost: '', amountPaid: '1401', paySplits: SPLITS }, META, 599);
check('a part payment against an old due still shows the remainder',
  r.balanceDue === '599', r.balanceDue);
check('...and is flagged as outstanding', r.balanceColor === '#c0392b', r.balanceColor);

/* ══ an ordinary visit ══════════════════════════════════════════════════ */
r = buildReceipt({ treatmentCost: '2500', amountPaid: '2000', paySplits: [{ category: 'RCT', amount: '2000' }] }, META, 500);
check('a part-paid treatment shows what is left', r.balanceDue === '500', r.balanceDue);
r = buildReceipt({ treatmentCost: '2500', amountPaid: '2500', paySplits: [{ category: 'RCT', amount: '2500' }] }, META, 0);
check('a fully paid treatment shows nothing owing', r.balanceDue === '0', r.balanceDue);

/* ══ overpayment ════════════════════════════════════════════════════════
   Paying more than is owed is a credit, and the clinic should see it. */
r = buildReceipt({ treatmentCost: '500', amountPaid: '1000', paySplits: [{ category: 'RCT', amount: '1000' }] }, META, -500);
check('paying more than owed shows a credit', r.balanceDue === '-500', r.balanceDue);
check('...and is not treated as overdue', r.balanceColor === '#12805a', r.balanceColor);

/* ══ the fallback ═══════════════════════════════════════════════════════
   Only reached by a caller that does not know the carried-over amount. */
r = buildReceipt({ treatmentCost: '2500', amountPaid: '2000', balanceDue: '500', paySplits: SPLITS }, META);
check('with no balance passed, a saved one is used', r.balanceDue === '500', r.balanceDue);
r = buildReceipt({ treatmentCost: '2500', amountPaid: '2000', paySplits: SPLITS }, META);
check('...and with neither, it falls back to cost minus paid', r.balanceDue === '500', r.balanceDue);

/* ══ what the receipt carries to the PDF ════════════════════════════════ */
r = buildReceipt({ treatmentCost: '', amountPaid: '1401', paymentMode: 'Cash', paySplits: SPLITS }, META, 0);
check('amountPaid goes out as the figure paid', r.amountPaid === '1401', r.amountPaid);
check('treatmentCost goes out as zero, not blank', r.treatmentCost === '0', r.treatmentCost);
check('the splits carry through for the template rows',
  r.paySplits.length === 2 && r.paySplits[0].custom === 'Scaling & Polishing', r.paySplits);
check('the payment mode carries', r.mode === 'Cash', r.mode);

/* ══ the wiring ═════════════════════════════════════════════════════════
   buildReceipt can be entirely correct while the form calls it without the
   balance — which IS the bug. Asserting on the call site is blunt, but the
   alternative is mounting the whole clinical form, and a helper that is right
   while its caller is wrong has shipped on this project before. */
const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');
const src = readFileSync(join(process.cwd(), 'src/views/Clinical.jsx'), 'utf8');

check('the form passes the on-screen balance into the receipt',
  /buildReceipt\(\s*cform\s*,\s*meta\s*,\s*computedBalance\s*\)/.test(src));
check('...and nothing calls it with the balance left out',
  !/buildReceipt\(\s*cform\s*,\s*meta\s*\)/.test(src));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
