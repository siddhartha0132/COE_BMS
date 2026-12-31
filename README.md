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

## Run it

Needs Node.js 22.13 or newer. Use three terminals, in this order.

```bash
cd dedms-reader
npm install
npm start
```

```bash
cd dedms-server
npm install
cp .env.example .env                                                # to try it, set ALLOW_LOG_MFA=true in it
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
uploads are checked against it. To try the portal without real records, run `npm run sample -- add 10000` in
`dedms-server`. For real use see [`dedms-server/README.md`](dedms-server/README.md): HTTPS, mail,
backup and the encryption key. See [`dedms-react/README.md`](dedms-react/README.md) for the folder
layout.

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
