/* Turns an uploaded file into page images a vision model can read.
   Models take images, not PDFs or TIFFs, so PDFs are rendered and everything is converted to JPEG. */
import sharp from 'sharp';

const MAX_EDGE = Number(process.env.READER_MAX_EDGE || 1600);     // longest side in pixels sent to the model
const MAX_PAGES = Number(process.env.READER_MAX_PAGES || 2);      // name and USN are on the first page or two

const fit = (img) => img.resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();

/** JPG, PNG and TIFF (including multi-page TIFF). `rotate()` applies the orientation stored by the scanner. */
async function fromImage(buffer) {
  const { pages = 1 } = await sharp(buffer, { failOn: 'none' }).metadata();
  const images = [];
  for (let i = 0; i < Math.min(pages, MAX_PAGES); i += 1) {
    images.push(await fit(sharp(buffer, { page: i, failOn: 'none' }).rotate()));
  }
  return { pages, images };
}

async function fromPdf(buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, verbosity: 0 });
  const images = [];
  try {
    const pdf = await task.promise;
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n += 1) {
      const page = await pdf.getPage(n);
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, MAX_EDGE / Math.max(natural.width, natural.height)) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      images.push(await fit(sharp(canvas.toBuffer('image/png'))));
      page.cleanup();
    }
    return { pages: pdf.numPages, images };
  } finally {
    await task.destroy();          // frees the document's memory, also after an error
  }
}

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

/** Returns { pages, images: [Buffer] } or throws an error with status 415 for anything that is not a PDF, JPG, PNG or TIFF. */
export async function toImages(buffer) {
  const kind = kindOf(buffer);
  if (!kind) {
    const err = new Error('Not a PDF, JPG, PNG or TIFF file');
    err.status = 415;
    throw err;
  }
  try {
    return await (kind === 'pdf' ? fromPdf(buffer) : fromImage(buffer));
  } catch (cause) {
    const err = new Error('The file is damaged or cannot be opened');
    err.status = 422;
    err.cause = cause;
    throw err;
  }
}
