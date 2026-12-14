/* Capturing a clip and getting text back.
 *
 * The provider key never reaches the browser (spec §4). Audio goes to our own
 * Lambda, which holds the key and decides the per-field prompt; the browser
 * only ever knows which field it recorded for.
 *
 * There are no interim results. The clip endpoint we use returns one finished
 * transcript, and the finishing pass that turns "four six" into "4-6" needs the
 * whole utterance — so the live line shows the equaliser without text and the
 * spinner on stop, which spec §4 allows for a batch provider.
 */

import { getAccessToken } from '../auth';

const AWS_URL = import.meta.env.VITE_AWS_API_URL;
const CLINIC_ID = import.meta.env.VITE_CLINIC_ID;

/* The clip endpoint rejects anything over 30 seconds, so the spec's 60s cap
 * cannot be honoured: a 60s clip would come back 400 and the doctor would lose
 * the lot. We stop at 28s with room to spare and let them dictate again — the
 * text appends, so a second take continues the first. */
export const MAX_CLIP_MS = 28000;
export const SILENCE_MS = 2500;
const SILENCE_RMS = 0.012;          // below this is room noise, not speech

export class DictationError extends Error {
  constructor(code, message, opts = {}) {
    super(message);
    this.code = code;            // mic-blocked | no-mic | no-speech | unreachable | too-long | failed
    this.retryable = !!opts.retryable;
  }
}

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  // Safari has no Opus in WebM; audio/mp4 is what it will actually produce.
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac']) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* older browser */ }
  }
  return '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new DictationError('failed', 'Could not read the recording.'));
    // readAsDataURL gives "data:audio/webm;base64,AAAA" — we post the tail only.
    r.onload = () => resolve(String(r.result || '').split(',')[1] || '');
    r.readAsDataURL(blob);
  });
}

async function postClip({ fieldKey, audioBase64, mimeType, language, context, visitId, patientId, treatments }) {
  if (!AWS_URL || !CLINIC_ID) throw new DictationError('unreachable', 'Dictation is not configured.', { retryable: false });

  // The endpoint sits behind the same authorizer as every other staff call.
  // Without this header the gateway answers a bare 403, which reads as
  // "dictation is broken" when the real problem is the session.
  const token = await getAccessToken();
  if (!token) throw new DictationError('signed-out', 'Your session has expired — sign in again.');

  let res;
  try {
    res = await fetch(`${AWS_URL}/dictate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        clinicId: CLINIC_ID, fieldKey, audioBase64, mimeType, language, context,
        // Lets the record be found later from the visit it belongs to, and
        // lets a tooth number be tied to the treatment that was named.
        visitId, patientId, treatments,
      }),
    });
  } catch {
    // The blob is still in memory, so Retry re-sends it rather than asking the
    // doctor to say it again (spec §7).
    throw new DictationError('unreachable', 'Could not reach the dictation service.', { retryable: true });
  }
  if (res.status === 401 || res.status === 403) {
    throw new DictationError('signed-out', 'Your session has expired — sign in again.');
  }
  if (res.status === 413) throw new DictationError('too-long', 'That was too long — try a shorter burst.');
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).error || ''; } catch { /* non-JSON error body */ }
    throw new DictationError('failed', msg || 'Dictation failed.', { retryable: res.status >= 500 });
  }
  return res.json();
}

/* One recording. Resolves with the backend's structured result for this field. */
export async function startDictation({ fieldKey, language = 'auto', context, visitId, patientId, treatments, onLevel, onAutoStop }) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new DictationError('no-mic', 'This browser cannot record audio.');
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true },
    });
  } catch (err) {
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    throw new DictationError(denied ? 'mic-blocked' : 'no-mic',
      denied ? 'Microphone is blocked.' : 'No microphone was found.');
  }

  const mimeType = pickMimeType();
  let rec;
  try {
    rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new DictationError('no-mic', 'This browser cannot record audio.');
  }

  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

  /* Level metering drives the equaliser and the silence auto-stop. Wrapped
   * because an AudioContext can be refused (an old browser, a locked-down
   * WebView) and that must not cost the doctor their recording — without it
   * the clip simply runs to the 28s cap. */
  let audioCtx = null; let analyser = null; let levelTimer = null; let quietSince = 0;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctx();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    quietSince = Date.now();
    levelTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      if (onLevel) onLevel(Math.min(1, rms * 12));
      if (rms >= SILENCE_RMS) { quietSince = Date.now(); return; }
      if (Date.now() - quietSince >= SILENCE_MS && rec.state === 'recording') {
        if (onAutoStop) onAutoStop('silence');
        rec.stop();
      }
    }, 100);
  } catch { /* no metering; the hard cap still applies */ }

  const capTimer = setTimeout(() => {
    if (rec.state === 'recording') { if (onAutoStop) onAutoStop('cap'); rec.stop(); }
  }, MAX_CLIP_MS);

  const finished = new Promise((resolve) => { rec.onstop = () => resolve(); });
  rec.start();

  const release = () => {
    clearTimeout(capTimer);
    if (levelTimer) clearInterval(levelTimer);
    if (audioCtx && audioCtx.state !== 'closed') { try { audioCtx.close(); } catch { /* already gone */ } }
    // Releasing the tracks turns the browser's recording indicator off. Holding
    // the stream open for the page would leave it lit between dictations.
    stream.getTracks().forEach((t) => t.stop());
  };

  let lastBlob = null;

  async function send() {
    const blob = lastBlob || new Blob(chunks, mimeType ? { type: mimeType } : undefined);
    lastBlob = blob;
    if (!blob.size) throw new DictationError('no-speech', 'Nothing was heard.');
    const audioBase64 = await blobToBase64(blob);
    return postClip({
      fieldKey, audioBase64, mimeType: blob.type || mimeType, language, context,
      visitId, patientId, treatments,
    });
  }

  return {
    /* Stop and transcribe. Rejects with a DictationError the caller renders. */
    async stop() {
      if (rec.state === 'recording') rec.stop();
      await finished;
      release();
      return send();
    },
    /* Re-send what was already recorded — the doctor does not repeat themselves. */
    retry() { return send(); },
    /* Discarded: nothing is kept and nothing is sent. */
    cancel() {
      if (rec.state === 'recording') { try { rec.stop(); } catch { /* already stopped */ } }
      chunks.length = 0; lastBlob = null;
      release();
    },
  };
}
