// Printing and downloading a generated prescription or receipt.
//
// The bug this guards: the patient portal kept its own copy of these helpers.
// The console's copy was fixed when the backend started returning real PDFs;
// the portal's was not. It fetched the PDF with res.text(), found no <body>,
// put "%PDF-1.5…" into innerHTML and had html2canvas photograph it — which a
// patient received as a 15-page, 18MB file of binary.
//
// There is one copy now. These tests are about the rule that made it wrong:
// a PDF is handed over as-is and never rasterized.

import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://clinic.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.Blob = dom.window.Blob;

const PDF_BYTES = '%PDF-1.5\n%\xe4\xfc\xf6\xdf\n2 0 obj <> stream\nbinary-ish\nendstream';

let created = [];
global.URL = dom.window.URL;
global.URL.createObjectURL = (blob) => { created.push(blob); return 'blob:fake-' + created.length; };
global.URL.revokeObjectURL = () => {};

let clicked = [];
const realCreate = dom.window.document.createElement.bind(dom.window.document);
dom.window.document.createElement = (tag) => {
  const el = realCreate(tag);
  if (tag === 'a') el.click = () => clicked.push({ href: el.href, download: el.download });
  return el;
};

// The fallback path calls these; without them a regression crashes the run
// instead of failing an assertion, and a crash is harder to read.
global.alert = () => {};
dom.window.open = () => null;

let fetched = [];
global.fetch = async (url) => {
  fetched.push(url);
  return { ok: true, status: 200,
    blob: async () => new dom.window.Blob([PDF_BYTES], { type: 'application/pdf' }),
    text: async () => PDF_BYTES };
};

const D = await import('../src/docDownload.js');

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(JSON.stringify(got)).slice(0, 200)); }
};

/* ══ previewing ════════════════════════════════════════════════════════ */
const signed = 'https://s3.example.com/clinic/pdfs/R1.pdf?X-Amz-Signature=abc';
check('a PDF preview hides the browser viewer furniture',
  /#toolbar=0/.test(D.previewSrc(signed, 'pdf')) && /navpanes=0/.test(D.previewSrc(signed, 'pdf')));
// Those parameters are a fragment, so they never reach S3 and cannot break
// the signature.
check('...without disturbing the signed URL',
  D.previewSrc(signed, 'pdf').split('#')[0] === signed, D.previewSrc(signed, 'pdf'));
check('an HTML document is shown as-is', D.previewSrc(signed, 'html') === signed);
check('an unknown format is shown as-is', D.previewSrc(signed, undefined) === signed);
check('no url stays no url', D.previewSrc(null, 'pdf') === null);

/* ══ downloading a PDF ═════════════════════════════════════════════════
   The whole point: the server already made the file, so hand it over. */
created = []; clicked = []; fetched = [];
await D.downloadAsPdf(signed, 'Receipt_P0001_104.pdf', 'pdf');

check('the file is fetched once', fetched.length === 1 && fetched[0] === signed, fetched);
check('...saved under the name given',
  clicked.length === 1 && clicked[0].download === 'Receipt_P0001_104.pdf', clicked);
check('...through a blob, which is what honours the download attribute',
  /^blob:/.test(clicked[0].href), clicked[0]);
check('...as a PDF, not an image of one',
  created.length === 1 && created[0].type === 'application/pdf', created.map((b) => b.type));
// If this is ever wrong again, the patient gets the 18MB file back.
check('...and the bytes are the server’s, unaltered',
  (await created[0].text()) === PDF_BYTES);

/* ══ saveUrlAsFile on its own ══════════════════════════════════════════ */
created = []; clicked = [];
await D.saveUrlAsFile(signed, 'direct.pdf');
check('saveUrlAsFile saves the fetched bytes', clicked[0].download === 'direct.pdf');
check('...and reports a failure rather than saving nothing',
  await (async () => {
    global.fetch = async () => ({ ok: false, status: 403 });
    try { await D.saveUrlAsFile(signed, 'x.pdf'); return false; } catch (e) { return /403/.test(e.message); }
  })());

/* ══ the call sites ═════════════════════════════════════════════════════
   The helpers above can be perfectly right while the portal calls them
   without the format — which is exactly what was wrong. Mounting the portal
   to prove it would mean standing up its whole auth flow, so these read the
   source. Blunt, but they fail when the mistake comes back. */
const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');
const portal = readFileSync(join(process.cwd(), 'src/PortalApp.jsx'), 'utf8');
const clinical = readFileSync(join(process.cwd(), 'src/views/Clinical.jsx'), 'utf8');

check('there is one copy of these helpers, not one per app',
  !/function renderUrlToPdf\(/.test(portal) && !/function renderUrlToPdf\(/.test(clinical));
check('the portal uses the shared module',
  /from '\.\/docDownload'/.test(portal), null);
check('the console uses it too',
  /from '\.\.\/docDownload'/.test(clinical), null);

// The server answers 'pdf' or 'html'. Relabelling anything non-html as
// 'docx' is what hid the preview and produced the raw S3 link.
check('the portal keeps the format the server reported',
  !/format: 'docx'/.test(portal));
check('the portal previews whatever came back', /previewSrc\(docxContent\.url/.test(portal));
check('...and no longer offers a bare link to the file',
  !/Download DOCX/.test(portal));

check('the portal passes the format when downloading',
  /downloadAsPdf\([^)]*docxContent\.format\)/.test(portal));
check('...and when printing', /printAsPdf\(docxContent\.url, docxContent\.format\)/.test(portal));
check('the console passes it too', /downloadAsPdf\(docxUrl[^)]*docxFormat\)/.test(clinical));

check('the download button says when it is working', /Saving…/.test(portal));

/* ══ Google sign-in ═════════════════════════════════════════════════════ */
check('the portal no longer offers Google sign-in', !/Continue with Google/.test(portal));
check('...and the button that started it is gone', !/function handleGoogleSignIn/.test(portal));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
