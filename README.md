# COE_BMS

Digital Examination Document Management System (DEDMS) for the Examination Section,
B.M.S. College of Engineering: a web portal to store, index, search and manage examination
records such as grade cards, marks cards, degree certificates, result sheets and circulars.

This repository holds the front end. There is no backend yet; both versions below run on
generated sample data that resets on reload.

| Folder | What it is |
|---|---|
| [`dedms-react/`](dedms-react/) | The current UI, built with React and Vite. Start here. |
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

Sign-in, dashboard, search, document viewer, upload with OCR review, approvals, reports, masters
(departments, programs, document types, metadata fields), users and permissions, audit log, settings.
