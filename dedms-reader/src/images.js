/* Turns an uploaded file into page images that OCR, a vision model or a browser can read.
   None of them take every format, so PDFs are rendered and everything is converted to JPEG. */
import sharp from 'sharp';
import { number } from './env.js';

const MAX_EDGE = number('READER_MAX_EDGE', 2200, 200, 10000);     // longest side in pixels of the page that is read
export const MAX_PAGES = number('READER_MAX_PAGES', 2, 1);      // that a model is shown: name and USN are on the first page or two
const TEXT_PAGES = Math.max(MAX_PAGES, number('READER_MAX_TEXT_PAGES', 20, 1));      // that OCR reads, to be searched

const fit = (img, edge) => img.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();

/** Fails if a package used here is missing. The backend asks this when it starts. */
export const ready = () => Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('@napi-rs/canvas')]);

/** Runs `work` on an opened PDF and always frees its memory afterwards. */
async function withPdf(buffer, work) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, verbosity: 0 });
  try {
    return await work(await task.promise);
  } finally {
    await task.destroy();
  }
}

async function pdfPage(pdf, n, edge) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const page = await pdf.getPage(n);
  const natural = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(3, edge / Math.max(natural.width, natural.height)) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  const image = await fit(sharp(canvas.toBuffer('image/png')), edge);
  page.cleanup();
  return image;
}

/** The text a PDF already carries. Empty for a PDF that only holds scanned pictures. Nobody can see it, so it need not be what the pages show. */
async function pdfText(pdf) {
  const out = [];
  for (let n = 1; n <= Math.min(pdf.numPages, TEXT_PAGES); n += 1) {
    const page = await pdf.getPage(n);
    const { items } = await page.getTextContent();
    out.push(items.map((i) => (i.str || '') + (i.hasEOL ? '\n' : '')).join(''));
    page.cleanup();
  }
  return out.join('\n').trim();
}

/** `rotate()` applies the orientation stored by the scanner. `failOn`: a picture that is cut off is an error when it is read or filed, and is shown as far as it goes in the viewer. */
const imagePage = (buffer, n, edge, failOn = 'truncated') => fit(sharp(buffer, { page: n - 1, failOn }).rotate(), edge);
const imagePages = async (buffer) => (await sharp(buffer, { failOn: 'none' }).metadata()).pages || 1;

/** Runs `work` with the file's kind. Refuses anything that is not a PDF, JPG, PNG or TIFF (415) or is damaged (422). */
async function open(buffer, work) {
  const kind = kindOf(buffer);
  if (!kind) throw Object.assign(new Error('Not a PDF, JPG, PNG or TIFF file'), { status: 415 });
  try {
    return await work(kind);
  } catch (cause) {
    throw Object.assign(new Error('The file is damaged or cannot be opened'), { status: 422, cause });
  }
}

/** Page `n` (from 1) as a JPEG. The backend's document viewer uses this too. */
export const renderPage = (buffer, n, edge) => open(buffer, (kind) => (
  kind === 'pdf' ? withPdf(buffer, (pdf) => pdfPage(pdf, n, edge)) : imagePage(buffer, n, edge, 'none')));

/** Returns { kind, pages }. Used by the backend to check an upload. */
export const inspect = (buffer) => open(buffer, async (kind) => {
  if (kind === 'jpg' || kind === 'png') await imagePage(buffer, 1, 200);      // the size is at the front, so a picture that is cut off looks whole until it is drawn
  return { kind, pages: kind === 'pdf' ? await withPdf(buffer, (pdf) => pdf.numPages) : await imagePages(buffer) };
});

/** What the bytes really are, whatever the file was named. */
export function kindOf(buffer) {
  const head = buffer.subarray(0, 8);
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpg';
  if (head.subarray(0, 4).toString('latin1') === '\x89PNG') return 'png';
  const tiff = head.subarray(0, 4).toString('latin1');
  if (tiff === 'II*\x00' || tiff === 'MM\x00*') return 'tiff';
  return '';
}

/** Returns { pages, images: [Buffer], own }: the first pages as images, and the text a PDF carries, if any. */
export const toImages = (buffer) => open(buffer, async (kind) => {
  const first = async (pages, draw) => {
    const images = [];
    for (let n = 1; n <= Math.min(pages, TEXT_PAGES); n += 1) images.push(await draw(n));
    return images;
  };
  if (kind === 'pdf') {
    return withPdf(buffer, async (pdf) => {
      const own = await pdfText(pdf);
      return { pages: pdf.numPages, images: await first(pdf.numPages, (n) => pdfPage(pdf, n, MAX_EDGE)), own };
    });
  }
  const pages = await imagePages(buffer);
  return { pages, images: await first(pages, (n) => imagePage(buffer, n, MAX_EDGE)), own: '' };
});
