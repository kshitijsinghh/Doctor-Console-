/* The only things dictation adds to the form: a mic beside each heading, and
 * one line under the field while it is live or has something to say.
 *
 * Visual spec from the prototype: a 28px borderless mic, coral while
 * recording, a four-bar equaliser and a Stop button on the live line. The
 * button itself is 40px with a negative margin so the touch target clears the
 * 40px minimum on a phone while the visible chrome stays 28px and the heading
 * keeps its spacing (spec §9).
 */

const TEAL = '#0e756c';
const CORAL = '#ef5a3c';

function MicGlyph({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v4" />
    </svg>
  );
}

export function MicButton({ label, phase = 'idle', size = 28, disabled, onClick }) {
  const rec = phase === 'rec';
  const busy = phase === 'busy';
  const pad = Math.max(0, Math.round((40 - size) / 2));
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      aria-label={rec ? 'Stop recording' : `Record ${label}`}
      aria-pressed={rec}
      title={rec ? 'Stop recording' : `Record ${label}`}
      style={{
        width: size + pad * 2, height: size + pad * 2, margin: -pad, padding: 0,
        border: 0, background: 'none', cursor: disabled ? 'not-allowed' : 'pointer',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <span
        className={rec ? 'pp-mic-rec' : undefined}
        style={{
          width: size, height: size, borderRadius: 9,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          border: `1px solid ${rec ? CORAL : '#dfece9'}`,
          background: rec ? CORAL : 'transparent',
          color: rec ? '#fff' : TEAL,
        }}
      >
        {rec && <span style={{ width: 9, height: 9, borderRadius: 2, background: '#fff' }} />}
        {busy && (
          <span style={{
            width: 13, height: 13, borderRadius: '50%',
            border: '2px solid #cfe3df', borderTopColor: TEAL,
            animation: 'spin .8s linear infinite',
          }} />
        )}
        {!rec && !busy && <MicGlyph size={size >= 32 ? 17 : 15} />}
      </span>
    </button>
  );
}

/* A heading with its mic. Replaces a bare <label> so the form's markup barely
 * changes, and renders exactly the old label when dictation is off. */
export function DictLabel({ children, sub, fieldKey, dict, label, size, disabled }) {
  const base = { fontWeight: 700, fontSize: 13.5, color: '#0e3b39' };
  if (!dict || !dict.enabled) {
    return <label style={{ display: 'block', fontWeight: 700, fontSize: 13.5, marginBottom: 7 }}>{children}{sub}</label>;
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 7 }}>
      <label style={base}>{children}</label>
      {sub}
      <MicButton
        label={label || (typeof children === 'string' ? children : fieldKey)}
        phase={dict.phaseFor(fieldKey)}
        size={size}
        disabled={disabled}
        onClick={() => dict.start(fieldKey)}
      />
    </div>
  );
}

function Equaliser({ level = 0 }) {
  // Four bars that lean on the measured level, so the doctor can see the mic
  // is actually hearing them rather than just that it is on.
  const h = (i) => 4 + Math.round(level * 10 * (i === 1 || i === 2 ? 1 : 0.7));
  return (
    <span style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 14 }} aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <i key={i} style={{
          width: 3, height: Math.max(3, h(i)), borderRadius: 2, background: CORAL,
          display: 'block', transition: 'height .1s linear',
        }} />
      ))}
    </span>
  );
}

/* Everything that can appear under a field: the live line while recording, then
 * Undo, an unmatched-words note, or one error line. Never more than one. */
export function DictNotice({ fieldKey, dict }) {
  if (!dict || !dict.enabled) return null;
  const phase = dict.phaseFor(fieldKey);
  const notice = dict.noticeFor(fieldKey);

  if (phase === 'rec') {
    return (
      <div style={{ marginTop: 7, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Equaliser level={dict.level} />
        <span aria-live="polite" style={{ flex: '1 1 160px', minWidth: 0, fontSize: 13, color: '#8a5b2a', fontStyle: 'italic' }}>
          Listening…
        </span>
        <button type="button" onClick={() => dict.stop()} style={{
          padding: '5px 12px', borderRadius: 8, border: 0, background: TEAL,
          color: '#fff', fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
        }}>Stop</button>
      </div>
    );
  }
  if (phase === 'busy') {
    return <p style={{ marginTop: 6, fontSize: 12.5, color: '#5c7a76' }} aria-live="polite">Writing it down…</p>;
  }
  if (!notice) return null;

  const linkBtn = {
    border: 0, background: 'none', color: TEAL, fontWeight: 700,
    fontSize: 12.5, cursor: 'pointer', padding: 0,
  };

  if (notice.kind === 'undo') {
    return (
      <button type="button" onClick={dict.undo} style={{ ...linkBtn, marginTop: 6, display: 'block' }}>
        ↺ Undo dictation
      </button>
    );
  }
  if (notice.kind === 'unmatched') {
    return (
      <div style={{ marginTop: 6, fontSize: 12.5, color: '#5c7a76', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>“{notice.words.join('”, “')}” {notice.words.length > 1 ? 'are' : 'is'} not in the list</span>
        <button type="button" style={linkBtn} onClick={() => dict.putInDescription(notice.words)}>Put in Description</button>
        <button type="button" style={{ ...linkBtn, color: '#8aa8a3' }} onClick={dict.dismiss}>Ignore</button>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 6, fontSize: 12.5, color: '#8a5b2a', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} aria-live="polite">
      <span>{notice.message}</span>
      {notice.retry && <button type="button" style={linkBtn} onClick={notice.retry}>Retry</button>}
      {notice.code === 'mic-blocked' && (
        <span style={{ color: '#8aa8a3' }}>Allow the microphone in your browser’s site settings.</span>
      )}
    </div>
  );
}
