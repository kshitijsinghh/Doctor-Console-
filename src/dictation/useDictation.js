import { useCallback, useEffect, useRef, useState } from 'react';
import { isEmptyResult } from './applyResult';

/* The capture client is loaded on the first mic tap, never before. A clinic
 * with dictation off therefore downloads no MediaRecorder or AudioContext code
 * at all, which is what spec §1 means by the form being unchanged for them. */
let clientMod = null;
async function loadClient() {
  if (!clientMod) clientMod = await import('./client');
  return clientMod;
}
/* Before the module is loaded there is nothing to compare against, so an error
 * raised here is matched by shape rather than by class. */
const asDictError = (err) => (err && typeof err.code === 'string'
  ? err : { code: 'failed', message: 'Dictation failed.', retryable: false });

/* The state behind every mic on the form.
 *
 * Only one recording exists at a time (spec §3.1), so this hook holds one
 * session, not one per field. Starting a second mic stops the first and keeps
 * what it heard, which is why `start` awaits the previous `stop` instead of
 * cancelling it.
 *
 * Form knowledge stays in the caller: this hook never reads or writes a visit.
 * It asks for a snapshot before applying and hands it back on undo.
 */
export default function useDictation({ enabled, apply, snapshot, restore, onPutInDescription }) {
  const [active, setActive] = useState(null);      // { fieldKey, phase: 'rec'|'busy' }
  const [level, setLevel] = useState(0);
  const [notice, setNotice] = useState(null);      // { fieldKey, kind, ... }
  const session = useRef(null);
  const undoSnap = useRef(null);
  const undoTimer = useRef(null);
  const blocked = useRef(false);                   // permission refused this session
  const alive = useRef(true);

  useEffect(() => () => {
    alive.current = false;
    clearTimeout(undoTimer.current);
    if (session.current) { try { session.current.cancel(); } catch { /* gone */ } }
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const showUndo = useCallback((fieldKey) => {
    setNotice({ fieldKey, kind: 'undo' });
    clearTimeout(undoTimer.current);
    // Seven seconds, then it removes itself (spec §2). The snapshot goes with
    // it: an Undo that reappears later would restore the wrong state.
    undoTimer.current = setTimeout(() => {
      if (!alive.current) return;
      undoSnap.current = null;
      setNotice((n) => (n && n.kind === 'undo' && n.fieldKey === fieldKey ? null : n));
    }, 7000);
  }, []);

  const land = useCallback((fieldKey, result) => {
    if (isEmptyResult(result)) {
      // A clip of silence is a valid 200 with nothing in it. Say so, and leave
      // whatever the doctor typed exactly as it was (spec §3.3).
      setNotice({ fieldKey, kind: 'error', message: 'Nothing was heard.' });
      return;
    }
    undoSnap.current = snapshot();
    apply(fieldKey, result);
    const custom = (result.kind === 'list' && (result.custom || []).length) ? result.custom : null;
    if (custom) setNotice({ fieldKey, kind: 'unmatched', words: custom });
    else showUndo(fieldKey);
  }, [apply, snapshot, showUndo]);

  const finish = useCallback(async (fieldKey, run) => {
    setActive({ fieldKey, phase: 'busy' });
    try {
      const result = await run();
      if (!alive.current) return;
      land(fieldKey, result);
    } catch (err) {
      if (!alive.current) return;
      const e = asDictError(err);
      if (e.code === 'mic-blocked') blocked.current = true;
      setNotice({
        fieldKey, kind: 'error', message: e.message, code: e.code,
        // Retry re-sends the clip already in memory, so the doctor never
        // repeats themselves for a network blip (spec §7).
        retry: e.retryable && session.current ? () => finish(fieldKey, () => session.current.retry()) : null,
      });
    } finally {
      if (alive.current) setActive(null);
      setLevel(0);
    }
  }, [land]);

  const stop = useCallback(async () => {
    const s = session.current;
    const cur = active;
    if (!s || !cur) return;
    session.current = null;
    await finish(cur.fieldKey, () => s.stop());
  }, [active, finish]);

  const start = useCallback(async (fieldKey, opts = {}) => {
    if (!enabled) return;
    // The mic is its own stop button (spec §3.4).
    if (active && active.fieldKey === fieldKey) { await stop(); return; }
    if (active) await stop();

    if (opts.blockedReason) { setNotice({ fieldKey, kind: 'error', message: opts.blockedReason }); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setNotice({ fieldKey, kind: 'error', message: 'No connection — dictation needs the network.' });
      return;
    }

    clearNotice();
    setActive({ fieldKey, phase: 'rec' });
    try {
      const { startDictation } = await loadClient();
      session.current = await startDictation({
        fieldKey,
        language: opts.language || 'auto',
        context: opts.context,
        visitId: opts.visitId,
        patientId: opts.patientId,
        treatments: opts.treatments,
        onLevel: (v) => { if (alive.current) setLevel(v); },
        // Silence and the 28s cap both end the clip the same way the Stop
        // button does, so the doctor is never left recording into nothing.
        onAutoStop: () => { setTimeout(() => { if (alive.current) stopRef.current(); }, 0); },
      });
    } catch (err) {
      const e = asDictError(err);
      if (e.code === 'mic-blocked') blocked.current = true;
      if (alive.current) {
        setActive(null);
        setNotice({ fieldKey, kind: 'error', message: e.message, code: e.code });
      }
    }
  }, [enabled, active, stop, clearNotice]);

  // `start` schedules a stop for auto-stop, but `stop` is defined after it in
  // the dependency chain; a ref keeps the latest without a circular callback.
  const stopRef = useRef(stop);
  useEffect(() => { stopRef.current = stop; }, [stop]);

  const undo = useCallback(() => {
    const snap = undoSnap.current;
    if (!snap) return;
    restore(snap);
    undoSnap.current = null;
    clearTimeout(undoTimer.current);
    setNotice(null);
  }, [restore]);

  const putInDescription = useCallback((words) => {
    if (onPutInDescription) onPutInDescription(words);
    setNotice(null);
  }, [onPutInDescription]);

  return {
    enabled: !!enabled,
    micBlocked: blocked.current,
    level,
    phaseFor: (fieldKey) => (active && active.fieldKey === fieldKey ? active.phase : 'idle'),
    noticeFor: (fieldKey) => (notice && notice.fieldKey === fieldKey ? notice : null),
    start, stop, undo, putInDescription, dismiss: clearNotice,
  };
}
