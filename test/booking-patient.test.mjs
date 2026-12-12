// A patient created from the booking panel has to be findable by that panel.
//
// The bug this covers: booking for a new patient wrote them to the Sheet but
// not to the console's snapshot. The panel's own search then could not offer
// them, and adding them again as a new patient hit the SERVER's duplicate
// check — so the clinic was told the patient was already registered by the
// same screen that could not produce them. Cancelling the appointment made no
// difference, because the patient record was never the thing missing.

import { addPatient } from '../src/patientStore.js';
import { searchPatients, duplicatePatient } from '../src/whatsapp/appointments/slotMath.js';

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(JSON.stringify(got)).slice(0, 200)); }
};

const DB = () => ({
  patients: { P0001: { patientId: 'P0001', name: 'Ananya Rao', mobile: '9876543210', visits: [] } },
  order: ['P0001'],
  seq: 1,
  upiQr: '',
});
const NEW = { patientId: 'P0002', name: 'Kshitij M', mobile: '9013427242', age: 27, gender: 'Male' };
const listOf = (db) => (db.order || []).map((id) => db.patients[id]).filter(Boolean);

/* ══ the merge ══════════════════════════════════════════════════════════ */
let db = addPatient(DB(), NEW);
check('the new patient is in the snapshot', !!db.patients.P0002);
check('...and in the order the console lists by', db.order.includes('P0002'));
check('...keeping the patients already there', !!db.patients.P0001 && db.order.length === 2);
check('...with an empty visit list, not undefined',
  Array.isArray(db.patients.P0002.visits) && db.patients.P0002.visits.length === 0, db.patients.P0002.visits);
check('...and the details that were typed',
  db.patients.P0002.name === 'Kshitij M' && db.patients.P0002.mobile === '9013427242'
  && db.patients.P0002.age === 27 && db.patients.P0002.gender === 'Male', db.patients.P0002);
check('the rest of the snapshot is untouched', db.seq === 1 && db.upiQr === '');

// Re-rendering the whole console on every booking for an existing patient
// would be a visible stutter on a clinic with real history.
check('adding the same patient twice changes nothing', addPatient(db, NEW) === db);
check('a patient with no id is ignored', addPatient(db, { name: 'No id' }) === db);
check('null is ignored', addPatient(db, null) === db);
check('an empty snapshot does not throw', addPatient(null, NEW) === null);

/* ══ what the panel does with it ════════════════════════════════════════
   These two are the actual bug. Both read the same list, so before the fix
   they agreed that the patient did not exist — while the Sheet said it did. */
const before = listOf(DB());
check('BEFORE the merge, the panel cannot find them', searchPatients(before, 'Kshitij').length === 0);

const after = listOf(db);
check('AFTER the merge, searching the name finds them',
  searchPatients(after, 'Kshitij').length === 1, searchPatients(after, 'Kshitij'));
check('...and searching the number finds them',
  searchPatients(after, '9013427242').length === 1);
check('...and part of the number is enough',
  searchPatients(after, '901342').length === 1);
check('the other patient is still findable', searchPatients(after, 'Ananya').length === 1);
check('a name nobody has finds nobody', searchPatients(after, 'Nobody').length === 0);

// The client-side duplicate warning and the search now agree. Before the fix
// the client found nothing and the SERVER raised the duplicate, which is why
// the message had no "switch to Existing patient" suffix.
check('the duplicate check now sees them too',
  !!duplicatePatient(after, '9013427242', 'Kshitij M'));
check('...and still allows a second person on the same number',
  duplicatePatient(after, '9013427242', 'Someone Else') === null);

/* ══ recovering from the server's duplicate answer ══════════════════════
   For a patient already stuck in this state, the console's snapshot is
   missing them and only a reload would fix it. The server answers the create
   with the existing patient's id so the booking can go ahead anyway. */
process.env.TZ = 'Asia/Kolkata';
globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] === undefined ? null : this._d[k]; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; },
};
localStorage.setItem('pp_session', JSON.stringify({
  accessToken: 'test-token', refreshToken: 'test-refresh',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  user: { email: 'staff@clinic.test', role: 'staff' },
}));

const api = await import('../src/api.js');

globalThis.fetch = async () => ({
  ok: true, status: 200,
  headers: { get: () => 'application/json' },
  text: async () => JSON.stringify({
    ok: false,
    error: 'Kshitij M is already registered on this number.',
    duplicate: true,
    patientId: 'P0002',
  }),
});

let thrown = null;
try {
  await api.createPatient({ name: 'Kshitij M', mobile: '9013427242', age: 27, gender: 'Male' });
} catch (e) { thrown = e; }

check('a duplicate still throws', !!thrown);
check('...carrying the duplicate flag', thrown && thrown.duplicate === true, thrown && thrown.duplicate);
check('...and the id of the patient already on that number',
  thrown && thrown.patientId === 'P0002', thrown && thrown.patientId);
check('...and the message the clinic sees',
  thrown && /already registered/.test(thrown.message), thrown && thrown.message);

// An ordinary failure must not look like a recoverable duplicate, or the
// panel would book an appointment against an empty patient id.
globalThis.fetch = async () => ({
  ok: true, status: 200,
  headers: { get: () => 'application/json' },
  text: async () => JSON.stringify({ ok: false, error: 'Name, age and gender are required.' }),
});
let plain = null;
try {
  await api.createPatient({ name: '', mobile: '9013427242' });
} catch (e) { plain = e; }
check('an ordinary error is not flagged as a duplicate',
  plain && plain.duplicate === false, plain && plain.duplicate);
check('...and carries no patient id', plain && !plain.patientId, plain && plain.patientId);

/* ══ the cached snapshot must not outlive the session ═══════════════════
   Separate from the bug above, and reported right after it: a patient
   deleted from the Sheet by hand kept coming back after a logout and login,
   because the clinic snapshot sat in localStorage and nothing ever removed
   it. It also holds every patient's name, number and address, which should
   not survive a sign-out on a shared reception machine. */
const { LIST_CACHE_KEY } = await import('../src/storageKeys.js');
check('the cache key is the one api.js has always used',
  LIST_CACHE_KEY === 'patientpad_list_cache', LIST_CACHE_KEY);

const auth = await import('../src/auth.js');

localStorage.setItem(LIST_CACHE_KEY, JSON.stringify({ patients: { P0002: { name: 'Kshitij M' } } }));
localStorage.setItem('pp_session', JSON.stringify({ accessToken: 'x', refreshToken: 'y', expiresAt: 1, user: {} }));
check('the snapshot is cached before signing out', !!localStorage.getItem(LIST_CACHE_KEY));

auth.clearSession();
check('signing out clears the session', localStorage.getItem('pp_session') === null);
// This is the one that was missing.
check('...and the cached clinic snapshot with it',
  localStorage.getItem(LIST_CACHE_KEY) === null, localStorage.getItem(LIST_CACHE_KEY));

// Must not throw when there is nothing to clear.
auth.clearSession();
check('clearing twice is harmless', localStorage.getItem(LIST_CACHE_KEY) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
