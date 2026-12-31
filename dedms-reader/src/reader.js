/* Reads one document: file -> page images -> OCR text (and a model, if one is set) -> cleaned fields.

   This only reads. Whether the document really belongs to that student is decided afterwards by the
   portal's cross-check against the student register, which is plain rules. */
import { toImages } from './images.js';
import { ask } from './ollama.js';
import { answerFromText, recognise } from './ocr.js';
import { SYSTEM, buildPrompt, buildSchema } from './prompt.js';

export const MODEL = process.env.READER_MODEL || '';
const NUM_CTX = Number(process.env.READER_NUM_CTX || 8192);
const TIMEOUT_MS = Number(process.env.READER_TIMEOUT_SECONDS || 180) * 1000;

const USN = /^(\d)([A-Z]{2})(\d{2})([SP]?)([A-Z]{2})(\d{2,3})$/;
const TO_DIGIT = { O: '0', I: '1', L: '1', Z: '2', S: '5', B: '8' };
const TO_LETTER = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B' };
// Which positions must be a digit (D) or a letter (L). In a 10-character USN the 8th character is a digit
// for undergraduates (1BM20CS001) and a letter for postgraduates (1BM21SCS03), whose 6th is S or P (or a misread 5).
const shapeOf = (s) => (s.length === 11 ? 'DLLDDLLLDDD' : s.length !== 10 ? '' : /[SP5]/.test(s[5]) ? 'DLLDDLL?DD' : 'DLLDDLLDDD');

/**
 * Tidies a USN as read from a scan. Scans often confuse O with 0, I with 1, S with 5 and B with 8.
 * Where a position is known to be a digit or a letter, such a slip is put right.
 * Returns { usn, valid, repaired }. A repaired USN is always sent to a person to check (see `normalise`).
 */
export function tidyUsn(raw) {
  const text = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (USN.test(text)) return { usn: text, valid: true, repaired: false };
  const shape = shapeOf(text);
  if (!shape) return { usn: text, valid: false, repaired: false };
  const fixed = [...text].map((ch, i) => (shape[i] === 'L' ? TO_LETTER[ch] || ch : shape[i] === 'D' ? TO_DIGIT[ch] || ch : ch)).join('');
  return USN.test(fixed) ? { usn: fixed, valid: true, repaired: true } : { usn: text, valid: false, repaired: false };
}

const academicYear = (batch, sem) => {
  const start = batch + Math.floor((sem - 1) / 2);
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

/**
 * Turns the model's raw answer into the fields the portal uses.
 * `sources` says where each value came from: "OCR" (read from the scan) or "From USN" (worked out from the USN).
 * `confidence` starts from the model's own legibility figure and is capped when a format rule fails.
 */
export function normalise(answer, context) {
  const fields = {};
  const sources = {};
  const put = (key, value, source) => { if (value !== '' && value != null) { fields[key] = value; sources[key] = source; } };

  const type = context.types.find((t) => t.code === answer.document_type);
  put('type', type ? type.code : '', 'OCR');
  const forStudent = !type || type.link === 'student';
  let confidence = Math.max(0, Math.min(100, Math.round(Number(answer.legibility) || 0)));
  if (!type) confidence = Math.min(confidence, 40);

  const name = String(answer.student_name || '').replace(/\s+/g, ' ').trim();
  const { usn, valid, repaired } = tidyUsn(answer.usn);
  if (forStudent) {
    put('name', name, 'OCR');
    put('usn', usn, 'OCR');
    if (!name || !valid) confidence = Math.min(confidence, 50);
    if (repaired) confidence = Math.min(confidence, 80);
  } else {
    put('title', String(answer.title || '').replace(/\s+/g, ' ').trim(), 'OCR');
  }

  const known = (code) => context.departments.some((d) => d.code === code);
  const parts = valid ? usn.match(USN) : null;
  if (known(answer.department_code)) put('dept', answer.department_code, 'OCR');
  if (parts) {
    if (!fields.dept && known(parts[5])) put('dept', parts[5], 'From USN');
    put('batch', 2000 + Number(parts[3]), 'From USN');
    put('prog', parts[4] === 'S' ? 'PG' : parts[4] === 'P' ? 'PHD' : 'UG', 'From USN');
  }

  const sem = Number(answer.semester);
  if (Number.isInteger(sem) && sem >= 1 && sem <= 8) put('sem', sem, 'OCR');
  const year = String(answer.academic_year || '').trim();
  if (/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(year)) put('ay', year.replace(/\s+/g, '').replace(/[–/]/, '-'), 'OCR');
  else if (fields.batch && fields.sem) put('ay', academicYear(fields.batch, fields.sem), 'From USN');

  return { fields, sources, confidence };
}

/**
 * Reads one file. `context` = { types: [{ code, name, link, notes }], departments: [{ code, name }] }.
 * The text comes from the PDF itself if it has any, otherwise from OCR. The fields are picked out of that
 * text by rules, unless READER_MODEL names a vision model, which then reads them from the page images.
 */
export async function readDocument(buffer, context) {
  const started = Date.now();
  const { pages, images, text: own } = await toImages(buffer);
  const { text, confidence } = own.trim().length > 40 ? { text: own, confidence: 99 } : await recognise(images);
  let answer;
  if (MODEL) {
    const schema = buildSchema(context);
    answer = await ask({ model: MODEL, system: SYSTEM, prompt: buildPrompt(context, schema), images, schema, numCtx: NUM_CTX, timeoutMs: TIMEOUT_MS });
  } else {
    answer = answerFromText(text, confidence, context, tidyUsn);
  }
  return { ...normalise(answer, context), text, pages, model: MODEL || 'built-in OCR', ms: Date.now() - started };
}
