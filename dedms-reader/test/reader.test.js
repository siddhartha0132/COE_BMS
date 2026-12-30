import test from 'node:test';
import assert from 'node:assert/strict';
import { normalise, tidyUsn } from '../src/reader.js';
import { kindOf } from '../src/images.js';

const context = {
  types: [{ code: 'GC', name: 'Grade Card', link: 'student' }, { code: 'CIR', name: 'Examination Circular', link: 'wide' }],
  departments: [{ code: 'CS', name: 'Computer Science & Engineering' }, { code: 'EC', name: 'Electronics & Communication Engineering' }],
};
const answer = (over) => ({ document_type: 'GC', student_name: 'Asha Rao', usn: '1BM20CS001', department_code: 'CS', semester: 6, academic_year: '', title: '', legibility: 95, ...over });

test('a clean USN is kept as it is', () => {
  assert.deepEqual(tidyUsn('1bm20cs001'), { usn: '1BM20CS001', valid: true, repaired: false });
  assert.deepEqual(tidyUsn(' 1BM-21 SCS03 '), { usn: '1BM21SCS03', valid: true, repaired: false });
});

test('letters and digits that scans confuse are put right, and flagged', () => {
  assert.deepEqual(tidyUsn('1BM2OCS0O1'), { usn: '1BM20CS001', valid: true, repaired: true });   // O read for 0
  assert.deepEqual(tidyUsn('IBM20C5001'), { usn: '1BM20CS001', valid: true, repaired: true });   // I for 1, 5 for S
  assert.deepEqual(tidyUsn('18M20CS001'), { usn: '1BM20CS001', valid: true, repaired: true });   // 8 for B
});

test('a postgraduate USN is not bent into an undergraduate one', () => {
  // 1BM21SCS03 with the year misread: the S in position 8 must stay a letter
  assert.deepEqual(tidyUsn('1BM2ISCS03'), { usn: '1BM21SCS03', valid: true, repaired: true });
});

test('a USN that cannot be made sense of is reported as not valid', () => {
  assert.equal(tidyUsn('BM20CS').valid, false);
  assert.equal(tidyUsn('').valid, false);
  assert.equal(tidyUsn('1BM20CSXY1').valid, false);
});

test('fields are cleaned, and batch, program and academic year come from the USN', () => {
  const { fields, sources, confidence } = normalise(answer({ student_name: '  Asha   Rao ' }), context);
  assert.deepEqual(fields, { type: 'GC', name: 'Asha Rao', usn: '1BM20CS001', dept: 'CS', batch: 2020, prog: 'UG', sem: 6, ay: '2022-23' });
  assert.equal(sources.usn, 'OCR');
  assert.equal(sources.batch, 'From USN');
  assert.equal(sources.ay, 'From USN');
  assert.equal(confidence, 95);
});

test('the department falls back to the USN when the model leaves it out', () => {
  const { fields, sources } = normalise(answer({ department_code: '', usn: '1BM19EC027' }), context);
  assert.equal(fields.dept, 'EC');
  assert.equal(sources.dept, 'From USN');
});

test('confidence is capped when something is off, so a person checks it', () => {
  assert.equal(normalise(answer({ usn: '1BM2OCS001' }), context).confidence, 80);        // repaired USN
  assert.equal(normalise(answer({ usn: 'unreadable' }), context).confidence, 50);        // not a USN
  assert.equal(normalise(answer({ student_name: '' }), context).confidence, 50);         // no name
  assert.equal(normalise(answer({ document_type: 'UNKNOWN' }), context).confidence, 40); // type not recognised
  assert.equal(normalise(answer({ legibility: 250 }), context).confidence, 100);         // clamped
});

test('a circular carries a title and no student fields', () => {
  const { fields } = normalise(answer({ document_type: 'CIR', student_name: '', usn: '', department_code: '', semester: 0, title: ' Time table for  SEE ', academic_year: '2025 – 26' }), context);
  assert.deepEqual(fields, { type: 'CIR', title: 'Time table for SEE', ay: '2025-26' });
});

test('files are recognised by their content, not their name', () => {
  assert.equal(kindOf(Buffer.from('%PDF-1.7\n')), 'pdf');
  assert.equal(kindOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(kindOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), 'png');
  assert.equal(kindOf(Buffer.from('II*\x00', 'latin1')), 'tiff');
  assert.equal(kindOf(Buffer.from('PK\x03\x04 a docx or xlsx', 'latin1')), '');
});
