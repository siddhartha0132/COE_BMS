/* What the model is asked, and the shape its answer must take.
   `context` comes from the portal's masters, so new document types and departments need no change here:
   { types: [{ code, name, notes }], departments: [{ code, name }] } */

export function buildSchema(context) {
  return {
    type: 'object',
    properties: {
      document_type: { type: 'string', enum: [...context.types.map((t) => t.code), 'UNKNOWN'] },
      student_name: { type: 'string' },
      usn: { type: 'string' },
      department_code: { type: 'string', enum: [...context.departments.map((d) => d.code), ''] },
      semester: { type: 'integer' },
      academic_year: { type: 'string' },
      title: { type: 'string' },
      legibility: { type: 'integer' },
    },
    required: ['document_type', 'student_name', 'usn', 'department_code', 'semester', 'academic_year', 'title', 'legibility'],
  };
}

export const SYSTEM = [
  'You read scanned examination documents of an engineering college and copy out a few fields.',
  'Copy text exactly as it is printed. Do not correct spellings and do not guess.',
  'If a field is not on the page or cannot be read, give an empty string, or 0 for a number.',
  'A wrong USN is worse than an empty one.',
].join(' ');

export function buildPrompt(context, schema) {
  const types = context.types.map((t) => `- ${t.code}: ${t.name}${t.notes ? `. How to recognise it: ${t.notes}` : ''}`).join('\n');
  const departments = context.departments.map((d) => `- ${d.code}: ${d.name}`).join('\n');
  return `Read this scanned document and fill in the fields.

document_type: which of these it is, by code. Use UNKNOWN if it is none of them.
${types}

student_name: the student's full name as printed. Empty if the document is not about one student.

usn: the University Seat Number. It looks like 1BM20CS001: one digit, two letters for the college,
two digits for the admission year, two letters for the branch, three digits. Postgraduate and research
numbers have one extra letter before the branch, such as 1BM21SCS03. Copy every character.

department_code: the student's branch, by code. Empty if it is not printed.
${departments}

semester: the semester number from 1 to 8. Use 0 if the document is not for one semester.

academic_year: as printed, for example 2022-23. Empty if not printed.

title: for circulars and result sheets only, the subject line or heading. Otherwise empty.

legibility: from 0 to 100, how clearly the name and USN could be read. Use under 60 for a faint, skewed or cut-off scan.

Answer with JSON only, in this shape:
${JSON.stringify(schema)}`;
}
