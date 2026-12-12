import * as pdfjs from '/assets/pdfjs/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/assets/pdfjs/pdf.worker.mjs';
const status = document.getElementById('status');
const pages = document.getElementById('pages');
const download = document.getElementById('download');
const parent = window.opener;
let objectUrl;
let received = false;

window.addEventListener('message', async (event) => {
  if (received || !parent || event.origin !== location.origin || event.source !== parent || event.data?.type !== 'contract-pdf' || !(event.data.buffer instanceof ArrayBuffer)) return;
  received = true;
  window.opener = null;
  try {
    const buffer = event.data.buffer;
    objectUrl = URL.createObjectURL(new Blob([buffer], {type: 'application/pdf'}));
    download.href = objectUrl;
    download.hidden = false;
    const pdf = await pdfjs.getDocument({data: buffer, isEvalSupported: false}).promise;
    const containerWidth = Math.min(928, Math.max(280, pages.clientWidth));
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const unit = page.getViewport({scale: 1});
      const displayScale = containerWidth / unit.width;
      const viewport = page.getViewport({scale: displayScale * Math.min(devicePixelRatio || 1, 2)});
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute('aria-label', `Страница ${number} из ${pdf.numPages}`);
      pages.append(canvas);
      await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
    }
    status.hidden = true;
  } catch {
    status.textContent = 'Не удалось отобразить договор. Попробуйте скачать PDF.';
  }
});
window.addEventListener('pagehide', () => { if (objectUrl) URL.revokeObjectURL(objectUrl); });
if (parent) parent.postMessage({type: 'contract-viewer-ready'}, location.origin);
else status.textContent = 'Откройте договор из личного кабинета.';
