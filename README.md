# COE_BMS

Digital Examination Document Management System (DEDMS) for the Examination Section,
B.M.S. College of Engineering: a web portal to store, index, search and manage examination
records such as grade cards, marks cards, degree certificates, result sheets and circulars.

It is for the Controller of Examinations, senior faculty and the section's staff. There is no sign-up: only people a
Super Administrator adds can enter, and each sees only what their account allows.

This repository holds the front end, the backend and the service that reads scans. Everything shown is real:
documents are encrypted and stored by the backend, and a new installation starts empty.

| Folder | What it is |
|---|---|
| [`dedms-react/`](dedms-react/) | The current UI, built with React and Vite. Start here. |
| [`dedms-server/`](dedms-server/) | The backend: sign-in, permissions, masters, the student register, encrypted document storage, search, approvals, reports, daily backup and the audit log. |
| [`dedms-reader/`](dedms-reader/) | The reading service: reads each scan on the college's own server, with built-in OCR or a vision model through Ollama, so no scan leaves the campus. The backend also uses its code to draw pages, so its packages must be installed. |
| [`dedms-ui/`](dedms-ui/) | The first prototype in plain HTML, CSS and JavaScript. Kept for reference; it predates sign-in by email. |

## State

Ready for a supervised trial, not yet for the official record. Everything that one computer with made-up data can show was
tested. Still to be tried: real scans, the section's own staff, and the college's server and mail. Versions before 0587bb4 (2 January
2027) sign out every account that is more than 12 hours old at its first request; do not use them.

With 1,000,000 made-up documents on a laptop, ordinary searches take under a second and the heaviest, for text inside the scans,
1.7 seconds. The missing-documents report takes 2.4 seconds, and so does the slowest of 50 searches at the same moment. The SRS
asks for 3, so measure it again on the college's server.

## What it does

- **Upload:** each scan is read, matched to the student register and filed for approval. One that fails a check goes to a
  second person, with a reason.
- **Approval:** not one's own upload; only a Super Administrator can, and it is recorded. A document type can ask for two people.
- **Versions:** a corrected or revaluation card replaces the older one, which is kept as its history.
- **Register:** the import shows what will change before it saves, and the last one can be taken back.
- **Reports:** counts, who has no grade card yet, and documents past the time they are kept. A semester counts as missing only
  once it is over: odd ones from February, even ones from August.
- **Printing:** every sheet says who printed it and when, with a square that leads back to the document.
- **Running it:** system status, alerts by email, an encrypted daily backup, an access review, and an emergency account.

Staff start with [`MANUAL.md`](MANUAL.md): uploading, approving, finding and printing, in two pages with a Hindi summary.

## Run it

Needs Node.js 22.16 or newer. Use three terminals, in this order.

```bash
cd dedms-reader
npm install
cp .env.example .env
node -p "require('crypto').randomBytes(32).toString('hex')"          # put it after READER_SECRET= in .env, here and in dedms-server
npm start
```

```bash
cd dedms-server
npm install
cp .env.example .env                                                # set READER_SECRET in it; to try it, also ALLOW_LOG_MFA=true
npm run setup -- --email you@college.example --name "Your Name"     # once
npm start
```

```bash
cd dedms-react
npm install
npm run dev
```

Then open the address it prints and sign in with that email address and the temporary password `setup`
printed. Super Administrators are also asked for an emailed code. With `ALLOW_LOG_MFA=true` it is printed in the
backend's terminal; for real use set `SMTP_URL` instead. With neither, they cannot sign in. Import the student register first (Masters › Student register), since
uploads are checked against it. To try the portal without real records, see [Test data](#test-data). To install it on the college server follow [`DEPLOY.md`](DEPLOY.md); [`dedms-server/README.md`](dedms-server/README.md) explains HTTPS, mail,
backup and the encryption key. See [`dedms-react/README.md`](dedms-react/README.md) for the folder
layout.

## Test data

All of it is made up. The USNs start with `0XX`, which is no college's code. Never put real student records or scans in this
repository: it is public.

| What | Where |
|---|---|
| 10,004 students and 17,087 documents, as CSV | [`dedms-server/sample-data/`](dedms-server/sample-data/) |
| The same kind of data inside the portal | In `dedms-server`: `npm run sample -- add 10000`, and `npm run sample -- remove` to take it out |
| 120 test scans: clean, turned, folded, faint, stamped, handwritten, Hindi, Kannada and more | In `dedms-reader`: `npm run cards -- <folder>`, then `npm run try -- <folder> <folder>/answers.csv` to see how many were read correctly |

The scans are made by a program because they take about 50 MB. Each one says "SAMPLE - NOT A REAL DOCUMENT".

## The assistant

Optional; the rest works without it. Install [Ollama](https://ollama.com/download), then:

```bash
ollama pull qwen3.5:2b
ollama pull qwen3-embedding:0.6b
```

It runs on the college's own machine and answers questions such as "Which CSE students of the 2022 batch are missing the
semester 5 grade card?", "How many documents are waiting for approval?" and "What do the circulars say about makeup
examinations?". Counts and lists come from the database. Other answers are written by a small model and can be wrong, so
each one links the documents it used. It answers one question at a time: on a 4 GB laptop GPU, 10 people asking at the
same moment waited about 35 seconds each, and 30 waited about two minutes.

## Screens

Sign-in, dashboard, search (by document or by student), assistant, student file, document viewer, bulk upload with
automatic cross-check, approvals, reports, masters (departments, programs, document types,
metadata fields, student register), users and permissions, audit log, settings.

## Requirements covered

| Requirement | Where |
|---|---|
| Upload size of 2 GB | Upload: one batch holds up to 2,000 files or 2 GB |
| Local server | The portal, the documents and the reader all run on the college's own server |
| Student name, USN and branch mandatory | Upload: these three are required, everything else is optional |
| Identify the type of document | The reading service names the type of each scan; Upload shows it and lets a person correct it |
| Basic format training | Partly. Masters › Document types holds recognition notes, used when a vision model is installed. Learning from format samples is not built. `npm run try` in `dedms-reader` measures accuracy on real scans |
| Multiple views | Search: Documents view and Students view; the student file |
| Segregation of the documents | Each document is filed under its student, type and semester (5 semesters, 5 grade cards) |

## Checks

`npm test` in each of the three folders. `npm install && npm run lint` in this one checks the code of all three. GitHub runs both, a build
and `npm audit` on every push (`.github/workflows/test.yml`).

## Where it stands against the SRS

Of its 57 requirements, 50 are done, 4 partly (storage settings, encryption of the live database, QR codes, the 3 seconds) and 3 not
(cloud, hybrid, new user roles). Section numbers are those of the *Software Requirement Specification for DEDMS*.

| SRS | What was decided |
|---|---|
| 8, Cloud and hybrid storage | **On-premise only.** No scan leaves the campus, and Settings offers nothing else. Cloud storage needs a provider, a contract and an agreement on personal data first. For a second place, point `BACKUP_DIR` to another machine: everything in the backup is encrypted |
| 6, Year-wise documents | Dashboard: documents by academic year and by batch |
| 4.5, In-browser PDF viewing | The viewer draws the pages, and **Open PDF** shows the original in the browser's own viewer. That needs the *download* permission, because a browser can save what it shows |
| 7, Secure file transfer (HTTPS) | Where others can reach the server, it starts only with HTTPS |
| 7, Encrypted storage | The scans and the backup are encrypted. The live database is not: use disk encryption on the server |
| 11, Barcode and QR code retrieval | Partly: the square on a printout leads to its document, with a phone or with a hand-held scanner that types into **Quick find**. Original papers carry no code. The SRS lists it as a future enhancement |
| 9, Results within 3 seconds with 10 lakh documents | Met on a laptop with made-up data, with little to spare. Not yet measured on the college's server |
| 5, New user roles | Not built: the SRS marks it "(future)". The three roles of section 3 have permissions that can be changed on the Users page |

The cloud, codes on original papers and new roles are for the Controller of Examinations to decide.
