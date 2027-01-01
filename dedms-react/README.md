# DEDMS UI (React)

Front end for the Digital Examination Document Management System, Examination Section,
B.M.S. College of Engineering. It follows the SRS and is styled after bmsce.ac.in.

All data comes from the backend (`../dedms-server`); the portal keeps none of its own.

## Run it

Needs Node.js 20.19 or newer (or 22.12 or newer), and `../dedms-server` running on port 8080: the development
server passes `/api` on to it (`vite.config.js`).

```bash
npm install
npm run dev        # development server, prints the local address
npm run build      # production build into dist/
npm run preview    # serve the production build locally
npm test           # also opens every page in a simulated browser (test/pages.test.js)
```

## Signing in

People sign in with their **email address** and password; the server decides the role. Some accounts are then
asked for a 6-digit code sent to the same address. Until a mail server is connected, the code is printed in the
`dedms-server` log. The first account is made with `npm run setup` in `../dedms-server`, the rest on the **Users**
page, which shows each new person's temporary password once.

## Bulk upload and automatic filing

The Upload page takes up to **2,000 files or 2 GB** in one batch (files or a whole folder). For each file:

1. **Read**: the document type, student name, USN and semester are read from the scan by `../dedms-reader`.
   If it is not running, nothing can be submitted: the document would have no text and could not be found by it.
2. **Match**: the USN is looked up in the student register, which gives the student's name and email.
3. **Cross-check**: plain rules compare the reading with the register and the repository: the USN exists, the name
   on the document matches the register, department and batch agree, a grade or marks card names its semester, no copy is already filed, and the reading
   confidence is high enough (`src/check.js` in the backend, which repeats the check when the file is submitted).
4. Files that pass every check are **Verified** and can be submitted at once. The rest are listed under
   **To check**, where a person corrects the details. Accepting a file by hand although a check fails needs the
   permission *Accept documents that fail the cross-check* and a reason, which is kept in the audit log.

Only student name, USN and department (branch) are mandatory. Approved documents are filed under the student:
**Search › Students** shows one row per student, and the student file shows a slot for every semester, so a
student who has finished 5 semesters shows 5 grade cards or a clear gap.

Keep the page open until the batch has been read and submitted. There is no warning on closing it early.

## Where things are

| Path | What it holds |
|---|---|
| `src/lib/api.js` | Every call to the backend goes through `api()` |
| `src/App.jsx` | Routes, the sign-in check and the per-page permission check |
| `src/pages/` | One file per screen: sign-in, dashboard, search, student file, document viewer, upload, assistant, approvals, reports, masters, users, audit log, settings |
| `src/components/` | Page frame (header, menu, footer), tabs, pager, badges, dialog, toasts, charts, icons |
| `src/lib/useApi.js` | The hook pages use to load data |
| `src/store/store.js` | The masters and settings in memory, and the `useDB()` hook |
| `src/store/session.jsx` | The signed-in account, from the server, and what it may do (`can('upload')` and so on). When the session ends it puts a sign-in form over the page, and `api()` waits and repeats the request |
| `src/store/enter.js` | What is loaded at sign-in and on every page change |
| `src/lib/` | Formatting, lookups over the master data, the student file (`students.js`), printing, CSV export |
| `src/styles/app.css` | All styling; the colours are variables at the top |

## Putting it on a server

Run `npm run build`. `dedms-server` serves `dist/` itself, under the same address as `/api`. Any other web server
must do the same, because the sign-in cookie is not sent to a different site.

## Routing

The app uses hash routes (`/#/search`), so the built `dist/` folder works from any folder on any
static web server without rewrite rules. `dedms-server` sends an address typed without the `#`, such as
`/search?kw=asha`, on to the right page. Search filters, sort order and the page number are kept in
the address, so a search can be bookmarked and the browser's back button returns to it.
