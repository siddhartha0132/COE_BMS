# DEDMS UI (React)

Front end for the Digital Examination Document Management System, Examination Section,
B.M.S. College of Engineering. It follows the SRS and is styled after bmsce.ac.in.

This is a UI prototype: there is no backend yet. All data is generated sample data held in memory,
and it resets when the page reloads.

## Run it

Needs Node.js 20.19 or newer (or 22.12 or newer).

```bash
npm install
npm run dev        # development server, prints the local address
npm run build      # production build into dist/
npm run preview    # serve the production build locally
```

## Signing in

People sign in with their **email address** and password. The account found for the address decides
the role, so there is no role picker. Accounts with MFA switched on are then asked for a 6-digit code
sent to the same address. Accounts are created and edited, by email address, on the **Users** page.

In this prototype the password is not checked, no email is sent, and any 6 digits pass the code step.

**For now, nothing has to be filled in.** Pressing **Sign in** with the form empty enters as Super
Administrator, and the code step can be left blank. This is the `DETAILS_OPTIONAL` switch at the top
of `src/pages/Login.jsx`; set it to `false` before connecting real accounts.

The sign-in page lists one sample account per role; choosing one fills the form. The sample addresses
use the made-up domain `bmsce.example` (set in `src/data/sampleData.js`) so they name no real mailbox.

Two shortcuts exist for demos only: the **View as** switch in the top bar, and adding `?as=super`,
`?as=admin` or `?as=viewer` to a page address. Both jump to a sample account of that role.

## Where things are

| Path | What it holds |
|---|---|
| `src/App.jsx` | Routes, the sign-in check and the per-page permission check |
| `src/pages/` | One file per screen: sign-in, dashboard, search, document viewer, upload, approvals, reports, masters, users, audit log, settings |
| `src/components/` | Page frame (header, menu, footer), tabs, pager, badges, dialog, toasts, charts, icons |
| `src/store/store.js` | The in-memory data and the `useDB()` hook pages use to read it |
| `src/store/actions.js` | Every write to the data; each one also adds an audit entry |
| `src/store/session.jsx` | The signed-in role and what it may do (`can('upload')` and so on) |
| `src/lib/` | Formatting, lookups over the master data, CSV export |
| `src/data/sampleData.js` | The generated sample records |
| `src/styles/app.css` | All styling; the colours are variables at the top |

## Connecting a real backend

Pages never touch the data directly: they read through `useDB()` and write through the functions in
`src/store/actions.js`. To connect an API, replace those two files and `src/data/sampleData.js`.

Four things on screen are stand-ins until then:

- **Sign-in** checks no password and sends no email (`src/pages/Login.jsx`). The server must do both.
- **OCR** is simulated from the file name (`readFile` in `src/pages/Upload.jsx`).
- **The viewer** shows a placeholder page, not the scanned file.
- **Print and download** only write an audit entry.

## Routing

The app uses hash routes (`/#/search`), so the built `dist/` folder works from any folder on any
static web server without rewrite rules. Search filters, sort order and the page number are kept in
the address, so a search can be bookmarked and the browser's back button returns to it.
