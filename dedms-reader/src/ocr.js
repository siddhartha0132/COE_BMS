/* Built-in reading: OCR on this machine's processor (Tesseract, English; the
   language data is an installed package, so nothing is downloaded), then, when no model is set, plain rules that pick the fields
   out of the text. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { createScheduler, createWorker } from 'tesseract.js';
import { number } from './env.js';

const langPath = path.join(path.dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
export const AT_ONCE = number('READER_AT_ONCE', 1, 1, 64);            // files read at the same time

// Without an errorHandler, Tesseract throws a second time where nobody can catch it, and the service stops.
let engine;                        // started by the first scan, then kept: starting takes about a second
function start() {
  engine ??= (async () => {
    const scheduler = createScheduler();
    for (let i = 0; i < AT_ONCE; i += 1) scheduler.addWorker(await createWorker('eng', 1, { langPath, cacheMethod: 'none', errorHandler: () => {} }));
    return scheduler;
  })().catch((err) => { engine = undefined; throw err; });
  return engine;
}
export async function stopOcr() { if (engine) await (await engine).terminate(); engine = undefined; }

/** Text of the page images, and how sure the OCR is of it (0 to 100, the least sure page counts, empty ones aside). */
export async function recognise(images) {
  const scheduler = await start();
  const pages = [];
  for (const image of images) pages.push((await scheduler.addJob('recognize', image).catch((cause) => { throw new Error('A page could not be read', { cause }); })).data);
  const sure = pages.filter((p) => p.text.trim()).map((p) => p.confidence);
  return { text: pages.map((p) => p.text).join('\n\f'), confidence: sure.length ? Math.min(...sure) : 0 };
}

const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };
const plain = (s) => ` ${String(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()} `;

function findName(text) {
  const found = text.match(/\bname\b(?:\s+of\s+(?:the\s+)?(?:student|candidate))?[ \t]*[:;.\-–|]*[ \t]*([^\n]+)/i)
    || text.match(/certify\s+that\s+([^\n,]+)/i);
  if (!found) return '';
  return found[1].split(/\s{3,}|\||\b(?:USN|Reg(?:ister)?\b|Univ|Sem|Branch|Dep|bearing|son of|daughter of|has)\b/i)[0]
    .replace(/^\s*(?:(?:mr|ms|mrs|kum|sri|smt)\b[./ ]*)+/i, '').replace(/[^\p{L}. ']/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[ ]+$/g, '');
}

function findUsn(text, tidyUsn) {
  // OCR nearly always prints the leading 1 as I or L, and the I of a department (IS) as 1. The first place is always a
  // digit and a department always letters, so these two slips need no person to look.
  const read = [...text.matchAll(/[A-Z0-9]{10,12}/gi)].map(([seen]) => {
    // One character is sometimes read twice: 1 as 1I at the start, 0 as O0 in the number.
    const once = seen.length === 10 ? seen : seen.replace(/^1[IL](?=[A-Z]{2}\d{2})/i, '1').replace(/O0(?=\d{2}$)/i, '0');
    const nines = once.slice(-3).replace(/[gq]/g, '9');          // a 9 with a tail is often read as g or q
    const u = tidyUsn((once.slice(0, -3) + nines).toUpperCase().replace(/^[IL](?=[A-Z]{2}\d{2})/, '1').replace(/^(1[A-Z]{2}\d{2})1(?=[A-Z]\d{3}$)/, '$1I'));
    return { ...u, repaired: u.repaired || once !== seen || nines !== once.slice(-3) };
  }).filter((u) => u.valid);
  // On a sheet that lists many students no single USN is "the" USN; the document type decides whether it is used.
  return (read.find((u) => !u.repaired) || read[0] || { usn: '' });
}

/** { sem, sure }: 0 if none is printed, or if it cannot be told which. Thin strokes run together: II has been read as a lone I, and III as "lI". */
function findSemester(text) {
  const m = text.match(/\bsem(?:ester)?\b[ \t]*[:.\-–]*[ \t]*([1-8]|[|l]|VIII|VII|VI|IV|V|III|II|I)(?:st|nd|rd|th)?(?=[\s,.;()\-–]|$)/i)
    || text.match(/\b([1-8]|VIII|VII|VI|IV|V|III|II|I)(?:st|nd|rd|th)?[ \t]+sem(?:ester)?\b/i);
  if (!m) return { sem: 0, sure: !/\bsem(?:ester)?\b[ \t]*[:.\-–]+[ \t]*\S/i.test(text) };
  return { sem: ROMAN[m[1].toUpperCase().replace(/[|L]/, 'I')] || Number(m[1]), sure: !/^[Il|]$/i.test(m[1]) };
}

/** Picks the fields out of the text. Same shape as a model's answer, so `normalise` treats both alike. */
export function answerFromText(text, confidence, context, tidyUsn) {
  const all = plain(text);
  const longestFirst = (list) => [...list].sort((a, b) => b.name.length - a.name.length);     // "Provisional Degree Certificate" before "Degree Certificate"
  const mentioned = (list) => (longestFirst(list).find((x) => all.includes(plain(x.name))) || {}).code || '';
  const { usn, repaired } = findUsn(text, tidyUsn);
  const { sem, sure } = findSemester(text);
  const subject = text.match(/\bsub(?:ject)?\b[ \t]*[:.\-–]+[ \t]*([^\n]+)/i);
  const year = text.match(/\b((?:19|20)\d{2}[ \t]*[-–/][ \t]*\d{2,4})\b/);
  return {
    document_type: mentioned(context.types) || (/\bcircular\b/i.test(text) ? (context.types.find((t) => t.link === 'wide') || {}).code : ''),
    student_name: findName(text),
    usn, department_code: mentioned(context.departments), semester: sem, academic_year: year ? year[1] : '',
    title: subject ? subject[1].trim() : (text.split('\n').map((l) => l.trim()).find((l) => /result|circular|time ?table|notification/i.test(l)) || ''),
    legibility: repaired || !sure ? Math.min(confidence, 80) : confidence,
  };
}
