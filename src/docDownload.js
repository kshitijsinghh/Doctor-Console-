// Printing and downloading a generated prescription or receipt.
//
// One copy, used by both the clinic console and the patient portal. They had
// a copy each, the console's was fixed and the portal's was not, and the
// portal went on photographing PDFs as text for months afterwards.
//
// The format comes from /generate-pdf and decides everything: a real PDF is
// handed over as-is, and only the HTML fallback is rasterized.

// Rasterize a server-generated HTML document (fetched from its URL) into a jsPDF instance.
export async function renderUrlToPdf(url) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);
  const res = await fetch(url);
  const htmlText = await res.text();
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;background:#fff;z-index:-1;';
  const bodyMatch = htmlText.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const styleMatch = htmlText.match(/<style>([\s\S]*?)<\/style>/g);
  let inner = bodyMatch ? bodyMatch[1] : htmlText;
  inner = inner.replace(/<script[\s\S]*?<\/script>/gi, '');
  inner = inner.replace(/<div id="print-btn"[\s\S]*?<\/div>/i, '');
  if (styleMatch) wrapper.innerHTML = styleMatch.join('') + inner;
  else wrapper.innerHTML = inner;
  document.body.appendChild(wrapper);
  await new Promise(r => setTimeout(r, 300));
  const canvas = await html2canvas(wrapper, { scale: 2, useCORS: true, logging: false });
  document.body.removeChild(wrapper);
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgW = pageW - 10;
  const imgH = (canvas.height * imgW) / canvas.width;
  let y = 0;
  while (y < imgH) {
    if (y > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 5, -y + 5, imgW, imgH);
    y += pageH - 10;
  }
  return pdf;
}

// Capture an already-rendered on-screen element to a PDF (used when there is no
// server-generated docx/pdf URL — the inline HTML prescription/receipt).
export async function downloadElementAsPdf(elementId, filename) {
  const el = document.getElementById(elementId);
  if (!el) { window.print(); return; }
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);
  const canvas = await html2canvas(el, { scale: 2, useCORS: true, logging: false, backgroundColor: '#ffffff' });
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgW = pageW - 10;
  const imgH = (canvas.height * imgW) / canvas.width;
  let y = 0;
  while (y < imgH) {
    if (y > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 5, -y + 5, imgW, imgH);
    y += pageH - 10;
  }
  pdf.save(filename);
}

// Saves the server's file as it stands. The anchor's download attribute is
// ignored cross-origin, so the bytes go through a blob — which the browser
// does honour.
export async function saveUrlAsFile(url, filename) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not fetch the document (' + res.status + ')');
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10000);
}

// `format` is what /generate-pdf reported. Once LibreOffice was in place the
// server started returning real PDFs, and rasterizing one of those re-renders
// the file's own bytes as text: renderUrlToPdf reads the body with
// res.text(), so "%PDF-1.5…" went into innerHTML and html2canvas dutifully
// photographed it over fifteen pages. A PDF is saved as-is; only the HTML
// fallback still needs rasterizing.
export async function downloadAsPdf(url, filename, format) {
  try {
    if (format === 'pdf') { await saveUrlAsFile(url, filename); return; }
    const pdf = await renderUrlToPdf(url);
    pdf.save(filename);
  } catch (e) {
    // Never fail silently — a dead-looking button is worse than a fallback.
    console.error('PDF download failed:', e);
    window.open(url, '_blank');
    alert('Could not build the PDF automatically, so the document was opened in a new tab.\nUse your browser’s Print → "Save as PDF" from there.');
  }
}

// Print a server-generated document by converting it to a real PDF first — networked
// MFP printers reliably print PDFs but often error on browser HTML print jobs.
export async function printAsPdf(url, format) {
  // Open the tab synchronously inside the click gesture so it isn't popup-blocked.
  const win = window.open('', '_blank');
  try {
    if (format === 'pdf') {
      // Already a PDF: hand the browser's own viewer the real file rather
      // than a screenshot of it.
      const res = await fetch(url);
      if (!res.ok) throw new Error('Could not fetch the document (' + res.status + ')');
      const blobUrl = URL.createObjectURL(await res.blob());
      if (win) win.location.href = blobUrl;
      else window.open(blobUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      return;
    }
    const pdf = await renderUrlToPdf(url);
    pdf.autoPrint();
    const blobUrl = pdf.output('bloburl');
    if (win) win.location.href = blobUrl;
    else window.open(blobUrl, '_blank');
  } catch (e) {
    if (win) { try { win.close(); } catch (_) {} }
    window.open(url + '#print', '_blank');
  }
}

// The document used to come back as HTML and the iframe showed the page
// itself. Now that the backend produces a real PDF, the browser wraps it in
// its own viewer — a grey toolbar, a zoom box and a thumbnail rail over what
// should just look like the receipt. These fragment parameters turn that
// furniture off and fit the page to the width of the pop-up. They are a
// fragment, so they never reach S3 and cannot disturb the signed URL.
export function previewSrc(url, format) {
  if (!url) return url;
  return format === 'pdf' ? url + '#toolbar=0&navpanes=0&scrollbar=0&view=FitH' : url;
}
