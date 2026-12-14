// Acceptance criterion 1, proved by rendering rather than by reading source.
//
// "With clinic.dictation_enabled = false, the form renders exactly as today —
// no mic, no extra DOM, no mic permission prompt ever." A source-level check
// can show the flag is passed; only a render can show the DOM is unchanged.
//
// It also fails if getUserMedia is so much as touched during a render, because
// a clinic with the flag off must never see a permission prompt.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'https://clinic.test/', pretendToBeVisual: true,
});
global.window = dom.window;
global.document = dom.window.document;
try { Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true }); } catch { /* Node already provides one */ }
global.localStorage = dom.window.localStorage;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.getComputedStyle = dom.window.getComputedStyle;
global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
global.cancelAnimationFrame = clearTimeout;
global.IS_REACT_ACT_ENVIRONMENT = true;

let micAsked = 0;
Object.defineProperty(dom.window.navigator, 'mediaDevices', {
  value: { getUserMedia: () => { micAsked++; return Promise.reject(new Error('should never be called on render')); } },
  configurable: true,
});

const { createRoot } = await import('react-dom/client');
const { act, createElement: h } = await import('react');
const Clinical = (await import('../src/views/Clinical.jsx')).default;
const { FormConfigContext } = await import('../src/settings/FormConfigContext.jsx');
const { WaProvider } = await import('../src/whatsapp/WaContext.jsx');
const { defaultConfig } = await import('../src/settings/formConfig.js');

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(got).slice(0, 200)); }
};

const baseCform = () => ({
  chiefComplaint: [], treatment: [], advisedTreatment: [], treatmentGroup: [],
  medicines: [], treatmentTeeth: {}, advisedTeeth: {}, paySplits: [], documents: [],
  treatmentStage: '', nextAppointment: '', nextAppointmentTime: '', labName: '',
  comments: '', medicalHistory: '', diagnosis: '', investigation: '', chiefDescription: '',
  treatmentCost: '', amountPaid: '', paymentMode: '', toothNumber: [],
});

function props(cform, dictationEnabled) {
  return {
    cur: { visitId: 'P0001_9', name: 'Kshitij Singh', mobile: '9110968006', date: '2026-10-13' },
    hasHistory: false, cform, onSetField() {},
    prevPending: 0, prevPendingLabel: '₹0', amountToCollect: 0, amountToCollectLabel: '₹0',
    computedBalance: 0, computedBalanceLabel: '₹0', balanceColor: '#12805a',
    hasPending: false, noPending: true, pendingTotalLabel: '₹0', pendingList: [],
    hasQr: false, noQr: true, qrUrl: '', qrUploadLabel: 'Upload scanner',
    onUploadQr() {}, showQr: false, onOpenQr() {}, onCloseQr() {},
    savedFlash: false, onGoBack() {}, onSaveClinical() {}, onSaveAndNext() {}, saving: false,
    error: '', apptCountText: '', showApptCount: false,
    db: { patients: {}, order: [] }, curPatientId: 'P0001',
    labNames: ['DentCare Lab'], readOnly: false, onCreateNewVisit() {},
    clinicName: 'Example Dental', clinicAddress: 'X', doctorName: 'Mehta', doctorQualification: 'BDS',
    rxTemplateUrl: null, hasDocxTemplate: false, hasReceiptTemplate: false, onPaymentSaved() {},
    dictationEnabled,
  };
}

async function render(dictationEnabled) {
  const host = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(h(FormConfigContext.Provider, { value: { config: defaultConfig(), medicines: [] } },
      h(WaProvider, null, h(Clinical, props(baseCform(), dictationEnabled)))));
  });
  return { host, root };
}

const mics = (host) => host.querySelectorAll('button[aria-label^="Record "]');

/* ══ flag off ══════════════════════════════════════════════════════════ */
const off = await render(false);
check('with the flag off, not one mic is rendered', mics(off.host).length === 0, mics(off.host).length);
check('with the flag off, nothing asked for the microphone', micAsked === 0, micAsked);
const offHtml = off.host.innerHTML;
check('with the flag off, no dictation markup reaches the DOM',
  !/Listening…|Undo dictation|is not in the list/.test(offHtml));

/* undefined is the real-world case: an old clinic record has no such field */
const absent = await render(undefined);
check('a clinic record with no such field behaves as off', mics(absent.host).length === 0);
check('...and its markup is identical to the explicit false',
  absent.host.innerHTML === offHtml);

/* ══ flag on ═══════════════════════════════════════════════════════════ */
const on = await render(true);
const names = [...mics(on.host)].map((b) => b.getAttribute('aria-label'));
// Step 1 only: Comments and Lab description live on the billing step, which
// is internal state and not rendered until that tab is clicked.
const STEP1 = ['Medical history', 'Chief complaint', 'Description', 'Diagnosis',
  'Advised treatment', 'Investigation', 'Treatment group', 'Current treatment'];
check('with the flag on, every step 1 field gains a mic',
  STEP1.every((f) => names.includes(`Record ${f}`)),
  STEP1.filter((f) => !names.includes(`Record ${f}`)));
check('...and that is 11 mics in all: 8 fields, 2 tooth blocks, 1 prescription',
  names.length === 11, names);
check('...including the prescription heading',
  names.some((n) => /whole prescription line/.test(n)), names);
check('...and the tooth-number headings', names.filter((n) => /tooth numbers/.test(n)).length === 2, names);
check('turning it on still asked nothing of the microphone', micAsked === 0, micAsked);
check('each mic starts unpressed', [...mics(on.host)].every((b) => b.getAttribute('aria-pressed') === 'false'));
check('each mic is a real button, not a div',
  [...mics(on.host)].every((b) => b.tagName === 'BUTTON' && b.getAttribute('type') === 'button'));
check('the mic touch target is at least 40px',
  [...mics(on.host)].every((b) => parseFloat(b.style.width) >= 40), [...mics(on.host)][0]?.style.width);

/* The fields themselves must be untouched by any of this. */
const countFields = (host) => host.querySelectorAll('input, textarea').length;
check('turning dictation on adds no input and removes none',
  countFields(on.host) === countFields(off.host), `${countFields(on.host)} vs ${countFields(off.host)}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
