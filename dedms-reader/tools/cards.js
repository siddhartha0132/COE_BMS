/* Makes 120 test scans: a made-up grade card for each of five students, spoiled in 24 ways, with the right answers beside them.

     npm run cards -- <folder>
     npm run try -- <folder> <folder>/answers.csv      reads them and counts what was right

   Every page says that it is a sample, and no college gives out a USN that starts with 0XX.
   The handwriting, Hindi and Kannada need fonts that come with Windows; elsewhere another font is drawn in their place. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, loadImage } from '@napi-rs/canvas';
import sharp from 'sharp';

const [folder] = process.argv.slice(2);
if (!folder) { console.error('Usage: npm run cards -- <folder>'); process.exit(1); }

const NOT_REAL = 'SAMPLE - NOT A REAL DOCUMENT';
const STUDENTS = [
  { usn: '0XX21CS007', name: 'Rohan Kumar', kannada: 'ರೋಹನ್ ಕುಮಾರ್', dept: 'CS', branch: 'Computer Science & Engineering', sem: 3 },
  { usn: '0XX22EC042', name: 'Priya Hegde', kannada: 'ಪ್ರಿಯಾ ಹೆಗ್ಡೆ', dept: 'EC', branch: 'Electronics & Communication Engineering', sem: 5 },
  { usn: '0XX20ME118', name: 'Kiran Patil', kannada: 'ಕಿರಣ್ ಪಾಟೀಲ್', dept: 'ME', branch: 'Mechanical Engineering', sem: 7 },
  { usn: '0XX23IS065', name: 'Nisha Menon', kannada: 'ನಿಶಾ ಮೆನನ್', dept: 'IS', branch: 'Information Science & Engineering', sem: 2 },
  { usn: '0XX19CV091', name: 'Suhas Gowda', kannada: 'ಸುಹಾಸ್ ಗೌಡ', dept: 'CV', branch: 'Civil Engineering', sem: 8 },
];
const TEXT = {
  english: (s) => ['GRADE CARD', `Name : ${s.name}`, `USN : ${s.usn}`, `Branch : ${s.branch}`, `Semester : ${s.sem}`, 'Academic Year : 2023-24', 'Engineering Mathematics : Grade A', 'Design Thinking : Grade B', 'Constitution of India : Grade A', 'SGPA : 8.45'],
  hindi: (s) => ['ग्रेड कार्ड GRADE CARD', `नाम / Name : ${s.name}`, `यूएसएन / USN : ${s.usn}`, `शाखा / Branch : ${s.branch}`, `सेमेस्टर / Semester : ${s.sem}`, 'शैक्षणिक वर्ष / Academic Year : 2023-24', 'गणित : Grade A', 'डिज़ाइन थिंकिंग : Grade B'],
  kannadaLabels: (s) => ['ಅಂಕಪಟ್ಟಿ GRADE CARD', `ಹೆಸರು : ${s.name}`, `ಯುಎಸ್‌ಎನ್ : ${s.usn}`, `ವಿಭಾಗ : ${s.branch}`, `ಸೆಮಿಸ್ಟರ್ : ${s.sem}`, 'ದತ್ತಾಂಶ ರಚನೆಗಳು : Grade A', 'ಗಣಕ ಜಾಲಗಳು : Grade B'],
  kannada: (s) => ['ಅಂಕಪಟ್ಟಿ', `ಹೆಸರು : ${s.kannada}`, `ಯುಎಸ್‌ಎನ್ : ${s.usn}`, `ವಿಭಾಗ : ${s.branch}`, `ಸೆಮಿಸ್ಟರ್ : ${s.sem}`, 'ದತ್ತಾಂಶ ರಚನೆಗಳು : ಎ', 'ಗಣಕ ಜಾಲಗಳು : ಬಿ'],
};

const [WIDTH, HEIGHT] = [1654, 2339];                  // A4 at 200 dots per inch
const svg = (body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${body}</svg>`);
const COFFEE = '<circle cx="560" cy="560" r="210" fill="#8a5a2b" fill-opacity=".28" stroke="#6b431c" stroke-opacity=".5" stroke-width="16"/>';
const STAMP = '<g transform="rotate(-18 620 560)" fill="none" stroke="#2a3fb0" stroke-opacity=".7" stroke-width="8"><circle cx="620" cy="560" r="190"/><text x="620" y="575" text-anchor="middle" font-size="46" font-family="Arial" fill="#2a3fb0" fill-opacity=".7" stroke="none">SAMPLE STAMP</text></g>';
const FOLDS = `<defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-opacity="0"/><stop offset=".5" stop-opacity=".45"/><stop offset="1" stop-opacity="0"/></linearGradient></defs>
  <rect y="520" width="100%" height="60" fill="url(#g)"/><rect y="1160" width="100%" height="60" fill="url(#g)"/><path d="M0 0H150L0 150z" fill="#777"/><path d="M40 70l80-22" stroke="#555" stroke-width="7"/><circle cx="1560" cy="110" r="34" fill="#333"/>`;

/** A page on slightly grey, grainy paper. */
const page = (lines, { font = 'Times New Roman', ink = '#111', grain = 5, over = '' } = {}) => {
  const text = lines.map((line, i) => `<text x="170" y="${340 + i * 105}">${line.replace(/&/g, '&amp;')}</text>`).join('');
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: '#fff', noise: { type: 'gaussian', mean: 244, sigma: grain } } })
    .composite([{ input: svg(`<text x="827" y="180" text-anchor="middle" font-family="Times New Roman" font-size="44" fill="${ink}">${NOT_REAL}</text>
      <g font-family="${font}" font-size="42" fill="${ink}">${text}</g>${over}
      <g font-family="Arial" font-weight="bold" fill="#b3261e" text-anchor="middle"><text x="827" y="1800" font-size="300">SAMPLE</text><text x="827" y="1930" font-size="80">NOT A REAL DOCUMENT</text></g>`) }]).png().toBuffer();
};
const card = async (s, look = {}) => sharp(await page(TEXT[look.text || 'english'](s), look));
const jpg = (image, quality = 88) => image.jpeg({ quality }).toBuffer();
const TILTED = { background: '#ddd' };
const INDIAN = 'Nirmala UI';

async function twoPages(s) {
  const doc = new PDFDocument({ encodingQuality: 88 });
  for (const lines of [TEXT.english(s), ['Rules : This card must be produced when asked for.', 'Corrections are made only by the college.']]) {
    doc.beginPage(595, 842).drawImage(await loadImage(await jpg(sharp(await page(lines)))), 0, 0, 595, 842);
    doc.endPage();
  }
  return doc.close();
}

const WAYS = {
  '01-clean': async (s) => jpg(await card(s)),
  '02-turned-90': async (s) => jpg((await card(s)).rotate(90)),
  '03-upside-down': async (s) => jpg((await card(s)).rotate(180)),
  '04-skew-2deg': async (s) => jpg((await card(s)).rotate(2, TILTED)),
  '05-skew-6deg': async (s) => jpg((await card(s)).rotate(-6, TILTED)),
  '06-dark-photo': async (s) => jpg((await card(s, { grain: 12 })).linear(0.35, 5), 75),
  '07-folded-stapled': async (s) => jpg(await card(s, { over: FOLDS })),
  '08-100dpi': async (s) => jpg((await card(s)).resize(827)),
  '09-75dpi': async (s) => jpg((await card(s)).resize(620)),
  '10-faint-print': async (s) => jpg(await card(s, { ink: '#c9c9c9' })),
  '11-blurred': async (s) => jpg((await card(s)).blur(3.2)),
  '12-coffee-ring': async (s) => jpg(await card(s, { over: COFFEE })),
  '13-stamp-on-text': async (s) => jpg(await card(s, { over: STAMP })),
  '14-two-pages': twoPages,
  '15-heavy-jpeg': async (s) => jpg(await card(s, { grain: 10 }), 12),
  '16-handwriting-font': async (s) => jpg(await card(s, { font: 'Segoe Script' })),
  '17-kannada-labels': async (s) => jpg(await card(s, { font: INDIAN, text: 'kannadaLabels' })),
  '18-hindi-english': async (s) => jpg(await card(s, { font: INDIAN, text: 'hindi' })),
  '19-all-kannada': async (s) => jpg(await card(s, { font: INDIAN, text: 'kannada' })),
  '20-handwriting-ink': async (s) => jpg(await card(s, { font: 'Ink Free', ink: '#1a2a80', grain: 8 })),
  '21-handwriting-bradley': async (s) => jpg(await card(s, { font: 'Bradley Hand ITC', ink: '#1a2a80', grain: 8 })),
  '22-150dpi': async (s) => jpg((await card(s)).resize(1240)),
  '23-faint-and-skew': async (s) => jpg((await card(s, { ink: '#9a9a9a' })).rotate(3, TILTED)),
  '24-dark-and-low-dpi': async (s) => jpg((await card(s, { grain: 12 })).resize(1000).linear(0.4, 5), 70),
};

await mkdir(folder, { recursive: true });
const answers = ['file,type,usn,name,dept,sem'];
for (const [way, make] of Object.entries(WAYS)) {
  await Promise.all(STUDENTS.map(async (s) => {
    const file = `${way}-${s.usn.slice(-3)}.${make === twoPages ? 'pdf' : 'jpg'}`;
    answers.push([file, 'GC', s.usn, s.name, s.dept, s.sem].join());
    await writeFile(path.join(folder, file), await make(s));
  }));
}
await writeFile(path.join(folder, 'answers.csv'), `${answers.join('\n')}\n`);
console.log(`${answers.length - 1} cards and answers.csv are in ${path.resolve(folder)}`);
