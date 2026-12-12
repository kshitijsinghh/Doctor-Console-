// Generating a receipt saves the visit.
//
// A visit raised only to take a payment was lost whenever someone generated
// the receipt and moved on without pressing Save: the patient had the receipt
// on their phone and the clinic had no record of the money. Once a receipt
// exists the visit is real, so that is the moment to store it.

import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'https://clinic.test/', pretendToBeVisual: true,
});
global.window = dom.window;
global.document = dom.window.document;
try { Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true }); } catch { /* provided */ }
global.localStorage = dom.window.localStorage;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.getComputedStyle = dom.window.getComputedStyle;
global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
global.cancelAnimationFrame = clearTimeout;
global.IS_REACT_ACT_ENVIRONMENT = true;
global.fetch = async () => { throw new Error('no network in this test'); };

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(JSON.stringify(got)).slice(0, 200)); }
};

/* ══ the wiring ═════════════════════════════════════════════════════════
   The save has to happen where the receipt is generated. Mounting the whole
   clinical form needs its full prop set and a FormConfig provider, so these
   read the source — the same approach used for the other receipt fixes, and
   for the same reason: on this project the helper has been right and the
   caller wrong three times. */
const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');
const clinical = readFileSync(join(process.cwd(), 'src/views/Clinical.jsx'), 'utf8');
const app = readFileSync(join(process.cwd(), 'src/App.jsx'), 'utf8');

check('generating a receipt saves the visit first',
  /async function openReceipt\(\)[\s\S]{0,900}await onSaveVisitQuietly\(\)/.test(clinical));
check('...and the form is given something to save with',
  /onSaveVisitQuietly/.test(clinical) && /onSaveVisitQuietly=\{saveVisitQuietly\}/.test(app));
check('App provides the quiet save', /async function saveVisitQuietly\(\)/.test(app));

// onSaveClinical flashes and then replaces the view with the dashboard. Using
// it here would pull the screen out from under the receipt as it opens.
const quiet = app.slice(app.indexOf('async function saveVisitQuietly()'),
                        app.indexOf('async function onSaveClinical()'));
check('the quiet save does not navigate away', !/replaceView\(/.test(quiet), quiet.length);
check('...and does not flash "Saved"', !/setSavedFlash\(true\)/.test(quiet));
check('...but does write to the server', /await saveClinical\(/.test(quiet), null);
check('...and updates the console’s own copy',
  /applySnapshot\(res\)/.test(quiet) && /applyClinicalLocally\(/.test(quiet));
check('...and keeps the appointment in step', /syncAppointment\(saveForm\)/.test(quiet));
check('...and reports the error rather than throwing',
  /return msg;/.test(quiet) && /return '';/.test(quiet));

/* ══ a save that fails ══════════════════════════════════════════════════
   The patient is at the desk. Holding the receipt back would be worse than
   the problem being fixed — but losing the payment silently is what this is
   for, so the sheet has to say so. */
const afterSave = clinical.slice(clinical.indexOf('await onSaveVisitQuietly()'),
                                 clinical.indexOf('setRcOpen(true);') + 20);
check('a failed save records the warning',
  /setRcSaveWarning\(failed\)/.test(afterSave), afterSave);
// The receipt must open either way — no early return between the two.
check('...and the receipt opens anyway',
  /setRcOpen\(true\);/.test(afterSave) && !/\breturn\b/.test(afterSave), afterSave);
check('...and the sheet is told', /saveWarning=\{rcSaveWarning\}/.test(clinical));
check('...and says the visit was not saved', /This visit was not saved/.test(clinical));
check('...and tells the clinic what to do about it',
  /press Save on the visit/.test(clinical));

/* ══ the checks that already guarded the receipt ════════════════════════ */
check('an empty amount is still refused before anything is saved',
  /openReceipt\(\)[\s\S]{0,200}Enter an amount paid before generating a receipt/.test(clinical));
check('...and so is a split that does not match',
  /splitBlocked[\s\S]{0,300}must match the amount paid/.test(clinical));
// Those run before the save, so a rejected receipt writes nothing.
const body = clinical.slice(clinical.indexOf('async function openReceipt()'),
                            clinical.indexOf('await onSaveVisitQuietly()'));
check('every validation runs before the save does',
  /Enter an amount paid/.test(body) && /must match the amount paid/.test(body)
  && /Select a treatment/.test(body));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
