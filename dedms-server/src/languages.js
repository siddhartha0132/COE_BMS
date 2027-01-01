/* Questions about the records in Hindi, Hinglish and Kannada, put into the English words that the rules in register.js and
   routes/assistant.js look for. By word list and not by the language model: the small one changes years and departments when it translates. */

const WORDS = [
  ['how many', /कितन[ेीा]|\bkitn[eia]\b|ಎಷ್ಟು/gi], ['which', /किन|कौन\S*(?: से)?|\bkaun\b(?: se\b)?|\bkin\b|ಯಾವ/gi], ['show', /दिखा\S*|\bdikha\w*|ತೋರಿಸ\S*/gi],
  ['grade cards', /ग्रेड कार्ड\S*|ಗ್ರೇಡ್ ಕಾರ್ಡ್\S*|\bgrade cards?\b/gi], ['marks cards', /मार्क्स कार्ड\S*|अंक ?(?:पत्र|सूची)\S*|ಮಾರ್ಕ್ಸ್ ಕಾರ್ಡ್\S*|ಅಂಕ ?ಪಟ್ಟಿ\S*|\bmarks cards?\b/gi],
  ['provisional degree certificates', /(?:प्रोविजनल|अनंतिम) डिग्री (?:प्रमाण ?पत्र|सर्टिफिकेट)\S*|ತಾತ್ಕಾಲಿಕ ಪದವಿ ಪ್ರಮಾಣ ?ಪತ್ರ\S*|\bprovisional degree certificates?\b/gi],
  ['degree certificates', /डिग्री (?:प्रमाण ?पत्र|सर्टिफिकेट)\S*|(?:ಪದವಿ|ಡಿಗ್ರಿ) (?:ಪ್ರಮಾಣ ?ಪತ್ರ|ಸರ್ಟಿಫಿಕೇಟ್)\S*|\bdegree certificates?\b/gi],
  ['circulars', /परिपत्र\S*|सर्कुलर\S*|ಸುತ್ತೋಲೆ\S*|\bcirculars?\b/gi], ['documents', /दस्तावे\S*|डॉक्यूमेंट\S*|ದಾಖಲೆ\S*|ಡಾಕ್ಯುಮೆಂಟ್\S*|\b(?:documents?|dastavez)\b/gi],
  ['students', /छात्र\S*|विद्यार्थ\S*|ವಿದ್ಯಾರ್ಥಿ\S*|\b(?:students?|chhatr\w*)\b/gi],
  ['rejected', /अस्वीक\S*|रिजेक्ट\S*|ತಿರಸ್ಕ\S*|\breject\w*/gi], ['pending', /लंबित|पेंडिंग|ಬಾಕಿ/gi],
  ['missing', /गायब|नहीं|ಇಲ್ಲ\S*|ಕಾಣೆ\S*|\bnah(?:i|in|ee)\b/gi],
  ['semester', /सेमेस्टर|ಸೆಮಿಸ್ಟರ್\S*/g], ['batch', /बैच|ಬ್ಯಾಚ್\S*/g], ['department', /विभाग\S*|ವಿಭಾಗ\S*/g],
  ['Mechanical', /मैकेनिकल|ಮೆಕ್ಯಾನಿಕಲ್/g], ['Civil', /सिविल|ಸಿವಿಲ್/g], ['Chemical', /केमिकल|ಕೆಮಿಕಲ್/g], ['Computer Science', /कंप्यूटर साइंस|(?<!\S)सीएसई?(?!\S)|ಕಂಪ್ಯೂಟರ್ ಸೈನ್ಸ್|(?<!\S)ಸಿಎಸ್‌?ಇ?(?!\S)/g],
  ['Electronics', /इलेक्ट्रॉनिक्स|ಎಲೆಕ್ಟ್ರಾನಿಕ್ಸ್/g], ['Electrical', /इलेक्ट्रिकल|ಎಲೆಕ್ಟ್ರಿಕಲ್/g], ['Biotechnology', /बायोटेक्नोलॉजी|ಬಯೋಟೆಕ್ನಾಲಜಿ/g],
  ['', /कुल|स्वीकृति|किए|लिए|(?<!\S)(?:क[ेीाो]|में|गए|हैं?|हुए)(?!\S)|ಒಟ್ಟು|ಅನುಮೋದನೆ\S*|ಅವರ|(?<!\S)(?:ರ|ಇವೆ|ಇದ್ದಾರೆ)(?!\S)|\b(?:total|kul|k[aeio]|mein|hai|hain|hue|liye|approval)\b/gi],
];
const OWN_SCRIPT = /[\p{Script=Devanagari}\p{Script=Kannada}]/u;
export const OTHER = /[\p{Script=Devanagari}\p{Script=Kannada}]|\b(kitn[eia]|kaun|kin|dikha\w*|nah(i|in|ee)|hai|hain|ke|ki|ka)\b/iu;
// Asks for a rule, an amount or what a document says: circulars, training.md and the scans answer that, and the model understands it as it is.
const NOT_RECORDS = /fees?\b|फ़?ीस|शुल्क|ಶುಲ್ಕ|\bdin\b|दिन|ದಿನ|[sc]gpa|chahiye|चाहिए|ಬೇಕು|\bsak(ta|te|ti)\b|सक(ता|ते|ती)|ಬಹುದು|allowed|अनुमति|ಅನುಮತಿ/iu;

// Measured with qwen3.5:2b: it understands these questions, but its Kannada, and some of its Hindi, holds sentences nobody wrote.
const NOTES = [
  [/\p{Script=Kannada}/u, 'ಉತ್ತರ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿದೆ:'],
  [/\p{Script=Devanagari}/u, 'उत्तर अंग्रेज़ी में है:'],
  [OTHER, 'Jawab English mein hai:'],
];
/** What the model wrote for a question in another language: with a note that it is in English, or a plain refusal if it is not. */
export function answered(question, answer) {
  const note = NOTES.find(([words]) => words.test(question));
  if (!note) return answer;
  return `${note[1]}\n${OWN_SCRIPT.test(answer) ? 'I could not answer this reliably in this language. Please ask again in English, or open the documents shown.' : answer}`;
}

/** The question in English words if it is about the records, and otherwise as it was asked. */
export function inEnglish(question) {
  const asked = question.normalize('NFC');
  if (!OTHER.test(asked) || NOT_RECORDS.test(asked)) return question;
  let said = asked.replace(/[?।]/g, ' ').replace(/[०-९೦-೯]/g, (d) => (d.charCodeAt(0) - 6) % 16);
  for (const [english, words] of WORDS) said = said.replace(words, ` ${english} `);
  const has = (words) => new RegExp(`\\b(${words})\\b`).test(said);
  const papers = has('documents|cards|certificates|circulars');
  const start = ['how many', 'which', 'show'].find((w) => has(w));
  if (!start || !(papers || (start === 'how many' && has('students')))) return question;
  return `${start} ${said.replaceAll(start, ' ')}`.replace(/\s+/g, ' ').trim();
}
