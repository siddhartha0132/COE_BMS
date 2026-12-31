/** A PDF; each page is a list of [x, y, size, text, render mode]: mode 0 is visible, 3 is not. */
export function pdf(pages) {
  const page = (lines) => lines.map(([x, y, size, text, mode = 0]) => `BT /F1 ${size} Tf ${mode} Tr ${x} ${y} Td (${text}) Tj ET`).join('\n');
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  pages.forEach((lines, i) => {
    const body = page(lines);
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents ${5 + i * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`, `<</Length ${body.length}>>stream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return n; });
  const xref = out.length;
  return Buffer.from(`${out}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}
export const CARD = ['GRADE CARD', 'Name : Asha Rao', 'USN : 1BM20CS001', 'Branch : Computer Science and Engineering', 'Semester : 6'].map((l, i) => [60, 720 - i * 40, 18, l]);
