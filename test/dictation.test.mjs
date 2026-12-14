// Dictation: what a transcript does to the form.
//
// The pure core plus source-level checks on the call sites. Both halves are
// needed: on this project a helper has twice been correct while the caller
// still passed the wrong thing, and a test that only exercises the helper
// stays green through exactly that bug.

import fs from 'node:fs';
import {
  appendText, mergeList, applyTeeth, normaliseTooth, medicineRow,
  applyDirections, isEmptyResult, VALID_TEETH,
} from '../src/dictation/applyResult.js';

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(JSON.stringify(got)).slice(0, 200)); }
};

/* ══ append, never replace (spec §3.2) ═════════════════════════════════ */
check('dictating into an empty field writes the text', appendText('', 'Deep caries') === 'Deep caries');
check('dictating into a typed field keeps what was typed',
  appendText('Sharp pain', 'Worse at night') === 'Sharp pain Worse at night');
check('a second dictation appends again',
  appendText(appendText('', 'A'), 'B') === 'A B');
check('nothing heard leaves the field exactly as it was', appendText('Sharp pain', '') === 'Sharp pain');
check('null previous value is not printed as "null"', appendText(null, 'X') === 'X');
check('surrounding space never doubles up', appendText('  A  ', '  B  ') === 'A B');

/* ══ dropdown merging ══════════════════════════════════════════════════ */
check('matches are added as chips', JSON.stringify(mergeList([], ['Pain', 'Swelling'])) === '["Pain","Swelling"]');
check('chips already chosen by hand are kept',
  JSON.stringify(mergeList(['Sensitivity'], ['Pain'])) === '["Sensitivity","Pain"]');
check('the same match twice does not duplicate the chip',
  JSON.stringify(mergeList(['Pain'], ['Pain'])) === '["Pain"]');
check('a case difference is still the same chip',
  JSON.stringify(mergeList(['Pain'], ['pain'])) === '["Pain"]');
check("the clinic's spelling wins over the transcript's",
  mergeList(['Scaling & Polishing'], ['scaling & polishing'])[0] === 'Scaling & Polishing');
check('a non-array current value does not throw', Array.isArray(mergeList(undefined, ['A'])));

/* ══ teeth ═════════════════════════════════════════════════════════════ */
check('"36" becomes the stored form 3-6', normaliseTooth('36') === '3-6');
check('"3-6" is already the stored form', normaliseTooth('3-6') === '3-6');
check('an en dash is accepted', normaliseTooth('3–6') === '3-6');
check('a primary tooth is valid', normaliseTooth('5-1') === '5-1');
check('an arch is kept as written', normaliseTooth('Maxillary arch') === 'Maxillary arch');
check('a tooth that does not exist is discarded', normaliseTooth('9-9') === null);
check('a mis-heard number is discarded, not guessed', normaliseTooth('three six') === null);
check('the valid set is 32 adult + 20 primary + 2 arches', VALID_TEETH.size === 54, VALID_TEETH.size);

let t = applyTeeth({}, ['RCT', 'Crown'], ['36'], null);
check('with no treatment named, every treatment is tagged',
  JSON.stringify(t.map) === '{"RCT":["3-6"],"Crown":["3-6"]}', t.map);
t = applyTeeth({}, ['RCT', 'Crown'], ['36'], 'RCT');
check('with a treatment named, only that one is tagged',
  JSON.stringify(t.map) === '{"RCT":["3-6"]}', t.map);
t = applyTeeth({}, ['RCT', 'Crown'], ['36'], 'Extraction');
check('naming a treatment that is not selected tags nothing',
  JSON.stringify(t.map) === '{}' && t.unknownTreatment === 'Extraction', t);
t = applyTeeth({ RCT: ['3-6'] }, ['RCT'], ['37'], null);
check('a tooth tagged earlier is kept', JSON.stringify(t.map.RCT) === '["3-6","3-7"]', t.map);
t = applyTeeth({ RCT: ['3-6'] }, ['RCT'], ['36'], null);
check('the same tooth twice does not duplicate', JSON.stringify(t.map.RCT) === '["3-6"]', t.map);
t = applyTeeth({ RCT: ['3-6'] }, ['RCT'], ['99'], null);
check('an invalid tooth leaves the existing tags alone',
  JSON.stringify(t.map.RCT) === '["3-6"]', t.map);
const before = { RCT: ['3-6'] };
applyTeeth(before, ['RCT'], ['37'], null);
check("the caller's map is not mutated", JSON.stringify(before) === '{"RCT":["3-6"]}', before);
check('with no treatment selected nothing is tagged',
  JSON.stringify(applyTeeth({}, [], ['36'], null).map) === '{}');

/* ══ medicines ═════════════════════════════════════════════════════════ */
const row = medicineRow({ name: 'Amoxicillin 500mg', unit: 'Capsule', freq: 'M-A-N', evil: 'DROP ME' });
check('a dictated medicine keeps the fields the form knows',
  row.name === 'Amoxicillin 500mg' && row.unit === 'Capsule' && row.freq === 'M-A-N');
check('a field the form does not have is not written into the visit', row.evil === undefined);
check('missing fields become empty, never undefined', row.duration === '' && row.remarks === '');

const typed = { name: 'Ibuprofen 400mg', unit: '', freq: '', duration: '' };
const filled = applyDirections(typed, { unit: 'Tablet', freq: 'M-N', duration: '3', food: 'After Food' });
check('dictating directions fills the row', filled.unit === 'Tablet' && filled.freq === 'M-N');
check('the medicine name the doctor typed is never touched', filled.name === 'Ibuprofen 400mg');
const second = applyDirections(filled, { freq: 'M-A-N' });
check('a second dictation replaces the direction it heard', second.freq === 'M-A-N');
check('...and leaves the ones it did not hear alone', second.unit === 'Tablet' && second.duration === '3');
check("applyDirections does not mutate the caller's row", filled.freq === 'M-N');

/* ══ silence (spec §7) ═════════════════════════════════════════════════ */
check('a silent clip counts as empty text', isEmptyResult({ kind: 'text', text: '   ' }));
check('a silent clip counts as empty for a dropdown',
  isEmptyResult({ kind: 'list', matched: [], custom: [] }));
check('custom-only is NOT empty — the doctor said something',
  !isEmptyResult({ kind: 'list', matched: [], custom: ['metallic taste'] }));
check('no teeth heard counts as empty', isEmptyResult({ kind: 'teeth', teeth: [] }));
check('empty directions count as empty', isEmptyResult({ kind: 'directions' }));
check('a direction that was heard is not empty', !isEmptyResult({ kind: 'directions', freq: 'M-N' }));
check('an unknown result shape is treated as empty', isEmptyResult({ kind: 'nonsense' }));

/* ══ the call sites — the half that the helpers alone cannot prove ═════ */
const CLIN = fs.readFileSync(new URL('../src/views/Clinical.jsx', import.meta.url), 'utf8');
const APP = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const HOOK = fs.readFileSync(new URL('../src/dictation/useDictation.js', import.meta.url), 'utf8');
const UI = fs.readFileSync(new URL('../src/dictation/DictationUI.jsx', import.meta.url), 'utf8');

check('the flag comes from the clinic record, not a constant',
  /dictationEnabled=\{org\?\.dictationEnabled === true\}/.test(APP), 'App.jsx');
check('the form only dictates when the flag is on',
  /enabled: !!dictationEnabled && !readOnly/.test(CLIN));
check('free text goes through appendText, so typing is never lost',
  /onSetField\(fieldKey, appendText\(cform\[fieldKey\], res\.text\)\)/.test(CLIN));
check('dropdowns go through mergeList, so chips are never lost',
  /onSetField\(fieldKey, mergeList\(cform\[fieldKey\], res\.matched\)\)/.test(CLIN));
check('dictating Current treatment recomputes the derived tooth number',
  /fieldKey === 'treatment'[\s\S]{0,200}deriveToothNumber/.test(CLIN));
check('dictating teeth onto Current treatment recomputes it too',
  /fieldKey === 'treatmentTeeth'\) onSetField\('toothNumber', deriveToothNumber/.test(CLIN));
check('a dictated medicine row never writes the name',
  /applyDirections\(m, res\)/.test(CLIN) && !/applyDirections[\s\S]{0,120}name:/.test(CLIN));
check('every dictatable field has a mic',
  [...'medicalHistory chiefComplaint chiefDescription diagnosis advisedTreatment advisedTeeth investigation treatmentGroup treatment treatmentTeeth comments labDescription'.split(' ')]
    .every((k) => CLIN.includes(`<DictLabel fieldKey="${k}"`)), 'missing a DictLabel');
check('every dictatable field has somewhere to show its result',
  [...'medicalHistory chiefComplaint chiefDescription diagnosis advisedTreatment advisedTeeth investigation treatmentGroup treatment treatmentTeeth comments labDescription'.split(' ')]
    .every((k) => CLIN.includes(`<DictNotice fieldKey="${k}"`)), 'missing a DictNotice');
check('the prescription heading and each medicine row have their own mic',
  /dict\.start\('medicines'\)/.test(CLIN) && /dict\.start\(`med:\$\{i\}`\)/.test(CLIN));
check('teeth cannot be dictated before a treatment is chosen',
  /Select a treatment first, then dictate the teeth\./.test(CLIN));
check("the service is told the clinic's own options, not a hard-coded list",
  /options: enabledValues\(formCfg, key\)/.test(CLIN));
check('starting a second mic stops the first (one at a time)',
  /if \(active\) await stop\(\);/.test(HOOK));
check('the mic is its own stop button',
  /active\.fieldKey === fieldKey\) \{ await stop\(\); return; \}/.test(HOOK));
// Not just "the branch exists" — the early return must come BEFORE apply(),
// or a silent clip would still write an empty value over the doctor's typing.
const emptyBranch = HOOK.slice(HOOK.indexOf('isEmptyResult(result)'), HOOK.indexOf('apply(fieldKey, result)'));
check('a silent clip says so and never reaches apply()',
  /Nothing was heard\./.test(emptyBranch) && /return;/.test(emptyBranch), emptyBranch.slice(0, 120));
check('Undo restores the snapshot taken before the insert',
  /undoSnap\.current = snapshot\(\);[\s\S]{0,60}apply\(fieldKey, result\)/.test(HOOK));
check('Undo removes itself after 7 seconds',
  /undoSnap\.current = null;[\s\S]{0,200}\}, 7000\)/.test(HOOK));
check('a failed send offers Retry rather than asking the doctor to repeat',
  /session\.current\.retry\(\)/.test(HOOK));
check('unmatched words are offered, never selected or dropped',
  /kind: 'unmatched', words: custom/.test(HOOK) && /Put in Description/.test(UI) && /Ignore/.test(UI));
check('each mic is a real button a screen reader can announce',
  /aria-label=\{rec \? 'Stop recording'/.test(UI) && /aria-pressed=\{rec\}/.test(UI));
check('the mic touch target clears 40px on a phone',
  /Math\.max\(0, Math\.round\(\(40 - size\) \/ 2\)\)/.test(UI));
check('with dictation off a plain label renders and no mic exists',
  /if \(!dict \|\| !dict\.enabled\) \{\s*\n\s*return <label/.test(UI));
check('the capture code is only fetched on the first mic tap',
  /await import\('\.\/client'\)/.test(HOOK) && !/^import .*from '\.\/client'/m.test(HOOK));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
