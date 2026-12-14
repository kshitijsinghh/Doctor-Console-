/* What a transcript does to the form.
 *
 * Pure functions only: no React, no DOM, no network. Everything the dictation
 * feature actually changes about a visit happens here, so it can be tested
 * without a microphone.
 *
 * The backend returns a result shaped by the field that was spoken for, because
 * the same words mean different things in different fields ("RCT" is a chip in
 * Current treatment and a word in Description). The shapes:
 *
 *   { kind: 'text',        text: string }
 *   { kind: 'list',        matched: string[], custom: string[] }
 *   { kind: 'teeth',       teeth: string[], forTreatment: string|null }
 *   { kind: 'medicines',   medicines: [{ name, unit, dose, freq, food, duration, remarks }] }
 *   { kind: 'directions',  unit, dose, freq, food, duration, remarks }
 *
 * `custom` exists because every dropdown here allows a typed-in value. A phrase
 * the clinic's list does not contain is offered to the doctor, never selected
 * for them and never silently dropped.
 */

/* Tooth numbers we will accept. Anything else is a transcription slip, and a
 * wrong tooth on a prescription is worse than no tooth, so it is discarded. */
const ADULT = [];
for (const q of [1, 2, 3, 4]) for (let t = 1; t <= 8; t++) ADULT.push(`${q}-${t}`);
const PRIMARY = [];
for (const q of [5, 6, 7, 8]) for (let t = 1; t <= 5; t++) PRIMARY.push(`${q}-${t}`);
export const VALID_TEETH = new Set([...ADULT, ...PRIMARY, 'Maxillary arch', 'Mandibular arch']);

/* "36" and "3-6" are the same tooth; the form stores the hyphenated form. */
export function normaliseTooth(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  if (VALID_TEETH.has(s)) return s;
  const m = /^([1-8])\s*[-–—]?\s*([1-8])$/.exec(s);
  if (m) {
    const t = `${m[1]}-${m[2]}`;
    if (VALID_TEETH.has(t)) return t;
  }
  return null;
}

/* Spec §3.2: insert, never replace. A doctor who typed half a line and then
 * dictated the rest must keep both. A new sentence is separated by one space. */
export function appendText(prev, next) {
  const a = String(prev == null ? '' : prev).trim();
  const b = String(next == null ? '' : next).trim();
  if (!b) return a;
  if (!a) return b;
  return `${a} ${b}`;
}

/* Chips already on the field are kept; matches already present are not
 * duplicated. Comparison is case-insensitive because the clinic's list and the
 * transcript can disagree on capitals, but the stored value is always the
 * clinic's own spelling, never the transcript's. */
export function mergeList(current, matched) {
  const out = Array.isArray(current) ? current.slice() : [];
  const seen = new Set(out.map((v) => String(v).toLowerCase()));
  for (const m of matched || []) {
    const s = String(m == null ? '' : m).trim();
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
  }
  return out;
}

/* Spec §5: with a treatment named, tag only that one; with none named, tag
 * every treatment in the block. Returns a new map — the caller's is untouched. */
export function applyTeeth(map, treatments, teeth, forTreatment) {
  const clean = [];
  const seen = new Set();
  for (const t of teeth || []) {
    const n = normaliseTooth(t);
    if (n && !seen.has(n)) { seen.add(n); clean.push(n); }
  }
  const list = Array.isArray(treatments) ? treatments : [];
  if (!clean.length || !list.length) return { map: { ...(map || {}) }, applied: [], teeth: clean };

  let targets = list;
  if (forTreatment) {
    const hit = list.find((t) => String(t).toLowerCase() === String(forTreatment).toLowerCase());
    // A named treatment that is not actually selected is not a reason to tag
    // every other treatment instead — that would put teeth on the wrong work.
    if (!hit) return { map: { ...(map || {}) }, applied: [], teeth: clean, unknownTreatment: forTreatment };
    targets = [hit];
  }
  const next = { ...(map || {}) };
  for (const t of targets) next[t] = mergeList(next[t], clean);
  return { map: next, applied: targets, teeth: clean };
}

/* A medicine row the heading mic created. Only keys the form knows are kept,
 * so a provider that invents a field cannot write junk into the visit. */
export function medicineRow(m) {
  const pick = (v) => (v == null ? '' : String(v).trim());
  return {
    name: pick(m && m.name),
    unit: pick(m && m.unit),
    dose: pick(m && m.dose),
    freq: pick(m && m.freq),
    food: pick(m && m.food),
    duration: pick(m && m.duration),
    remarks: pick(m && m.remarks),
  };
}

/* Spec §3.2: a second dictation on a row REPLACES that row's directions.
 * Merging a half-heard dose line into an existing one risks "500mg" plus
 * "twice daily" becoming a dose nobody said. The name is never touched —
 * the doctor typed or picked it from the library. */
export function applyDirections(row, dir) {
  const r = { ...(row || {}) };
  const set = (k, v) => { if (v != null && String(v).trim() !== '') r[k] = String(v).trim(); };
  set('unit', dir && dir.unit);
  set('dose', dir && dir.dose);
  set('freq', dir && dir.freq);
  set('food', dir && dir.food);
  set('duration', dir && dir.duration);
  set('remarks', dir && dir.remarks);
  return r;
}

/* Does this result actually change anything? A clip of silence comes back a
 * valid 200 with nothing in it, and the UI must say "Nothing was heard"
 * rather than show an Undo button that undoes nothing. */
export function isEmptyResult(res) {
  if (!res) return true;
  switch (res.kind) {
    case 'text': return !String(res.text || '').trim();
    case 'list': return !(res.matched || []).length && !(res.custom || []).length;
    case 'teeth': return !(res.teeth || []).length;
    case 'medicines': return !(res.medicines || []).length;
    case 'directions': return !['unit', 'dose', 'freq', 'food', 'duration', 'remarks']
      .some((k) => String(res[k] || '').trim());
    default: return true;
  }
}

/* What the backend needs to build this field's prompt: the clinic's own
 * dropdown values, so a clinic that disabled "Braces" is never offered it. The
 * free-text fields send nothing — their prompt is fixed server-side. */
export const DICT_FIELD_LIST = {
  chiefComplaint: 'chiefComplaint',
  treatmentGroup: 'treatmentGroup',
  treatment: 'treatment',
  advisedTreatment: 'advised',
  advisedTeeth: 'advised',
  treatmentTeeth: 'treatment',
};
