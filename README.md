# COE_BMS

Digital Examination Document Management System (DEDMS) for the Examination Section,
B.M.S. College of Engineering: a web portal to store, index, search and manage examination
records such as grade cards, marks cards, degree certificates, result sheets and circulars.

This repository holds the front end, the backend and the service that reads scans. The backend does not
store documents yet and the front end is not connected to it, so the front end still runs on generated
sample data that resets on reload.

| Folder | What it is |
|---|---|
| [`dedms-react/`](dedms-react/) | The current UI, built with React and Vite. Start here. |
| [`dedms-server/`](dedms-server/) | The backend: sign-in by email, permissions, masters, the student register and the audit log, in one database file. Document upload and storage are the next step, and the portal is not connected to it yet. |
| [`dedms-reader/`](dedms-reader/) | The reading service: reads each scan with a model running on the college's own server (through Ollama), so no scan leaves the campus. |
| [`dedms-ui/`](dedms-ui/) | The first prototype in plain HTML, CSS and JavaScript. Kept for reference; it predates sign-in by email. |

## Run the React app

Needs Node.js 20.19 or newer.

```bash
cd dedms-react
npm install
npm run dev
```

Then open the address it prints. People sign in with their email address; the sign-in page lists
sample accounts for each role. For now, pressing **Sign in** with the form empty also works and enters
as Super Administrator. See [`dedms-react/README.md`](dedms-react/README.md) for the folder
layout and how to connect a real backend.

## Screens

Sign-in, dashboard, search (by document or by student), student file, document viewer, bulk upload with
automatic cross-check, approvals, reports, masters (departments, programs, document types with format
samples, metadata fields), users and permissions, audit log, settings.

## Requirements covered

| Requirement | Where |
|---|---|
| Upload size of 2 GB | Upload: one batch holds up to 2,000 files or 2 GB |
| Local server | The portal runs as static files on the college's own server, and scans are read by a model on that same server (`dedms-reader`) |
| Student name, USN and branch mandatory | Upload: these three are required, everything else is optional |
| Identify the type of document | The reading service names the type of each scan; Upload shows it and lets a person correct it |
| Basic format training | Masters › Document types: recognition notes and format samples for each type; `npm run try` in `dedms-reader` measures accuracy on real scans |
| Multiple views | Search: Documents view and Students view; the student file |
| Segregation of the documents | Each document is filed under its student, type and semester (5 semesters, 5 grade cards) |
