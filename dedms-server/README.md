# DEDMS backend

The server behind the portal. Accounts, permissions, masters, the student register, document details and the
audit log are in one database file; the scans are encrypted files beside it, all on the college's own machine.

## Run it

Needs Node.js 22.13 or newer. The packages of `../dedms-reader` must be installed too: this server uses its code
to draw pages, and does not start without them. Run the reader as well, so uploads are read automatically.

```bash
(cd ../dedms-reader && npm install)
npm install
cp .env.example .env
npm run setup -- --email you@college.example --name "Your Name"     # once: creates the first Super Administrator
# in .env, set SMTP_URL, or ALLOW_LOG_MFA=true to try it without a mail server
npm start
```

`setup` prints a temporary password once. At first sign-in the system asks for a new one.

## The assistant and search by meaning

Optional. Both use language models that run on this machine through [Ollama](https://ollama.com/download); no question
or document leaves it. Without Ollama everything else works as before.

```bash
ollama pull qwen3.5:2b                 # answers questions
ollama pull qwen3-embedding:0.6b       # finds text by meaning
```

- **Search** shows "Related by meaning" under the results of a keyword search.
- **Assistant** (and the Ask tab of a document) turns a question into filters, lets the database find and count, and
  has the model write an answer from what was found. It sees only what the person asking may see.
- **To teach the assistant**, add questions and answers to [`training.md`](training.md) and restart the server. The file comes with the
  code, so every copy teaches its own machine's model at start. The model itself is not retrained: the closest entries are shown to it with
  each question. Never put student records there.
- Documents are indexed in the background after upload. Changing `EMBED_MODEL` indexes everything again.
- Every question is in the audit log with the documents used. Conversations are not stored.
- Answers can be wrong. The portal says so, and links the documents each answer came from.
- **Questions about the section's own work** (who is missing a document, how many students, what is waiting for approval,
  what was uploaded this week) are answered from the database by `src/register.js`; the model only turns the question into filters.
  Rankings and totals per group are on the Reports page. The model answers one question at a time, so people asking together wait in turn.

## Settings

Environment variables, read from `.env` if the file exists.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8080` / `127.0.0.1` | Where the server listens. The default accepts connections from this machine only |
| `DATA_DIR` | `./data` | Folder for the database `dedms.sqlite` and the encrypted scans in `files/` |
| `KEY_FILE` | `./dedms.key` | The key that encrypts the scans, created at first start |
| `BACKUP_DIR` | `./backups` | Where the backup goes. Use another disk or machine |
| `READER_URL` | `http://127.0.0.1:8787` | The reading service |
| `READER_SECRET` | none | Shared with the reading service, which then refuses everybody else. Set the same value in `dedms-reader/.env` |
| `OLLAMA_URL` | `http://localhost:11434` | Where Ollama listens |
| `CHAT_MODEL` | `qwen3.5:2b` | The model that answers. A larger one answers better if the GPU has room. Cloud models are refused |
| `EMBED_MODEL` | `qwen3-embedding:0.6b` | The model that finds text by meaning |
| `PORTAL_DIR` | `../dedms-react/dist` | The built portal, served at `/` if it exists |
| `TLS_CERT` / `TLS_KEY` | none | Certificate and key files. Set both to serve HTTPS directly |
| `SMTP_URL` / `MAIL_FROM` | none | The college's mail server, for sign-in codes. Without it, accounts that need a code cannot sign in |
| `ALLOW_LOG_MFA` | `false` | Development only. Without a mail server, writes sign-in codes to the server log. Whoever reads the log can use them |
| `COOKIE_SECURE` | `false` | Set to `true` when a proxy handles HTTPS. Always on when `TLS_CERT` is set |
| `TRUST_PROXY` | `false` | Set to `true` when running behind nginx or another reverse proxy |
| `OPEN_SIGNIN` | `false` | Development only. Lets anyone enter as Super Administrator without a password. The server refuses to start with it if `HOST` is not this machine only, if `TRUST_PROXY` is on, or if the database holds documents other than those of `npm run sample` |

Password rules, lockout, session timeout, the MFA policy and approval of own uploads are not here: they are changed in the portal's
Settings and stored in the database.

## How sign-in works

1. The person gives their email address and password.
2. If their account, or the policy in Settings, asks for it, a 6-digit code is emailed to them and they
   enter it. The default policy asks Super Administrators.
3. The browser gets a session cookie that scripts cannot read. It ends after 20 minutes without activity,
   or 12 hours in all.

Protections in place:

- Passwords are stored only as scrypt hashes.
- A wrong password and an unknown address get the same answer.
- Five wrong passwords or codes within 15 minutes lock the account for the address they came from, so a stranger cannot lock its
  owner out. Five wrong codes, or 50 wrong passwords, lock it everywhere. One address may fail 20 sign-ins in 5 minutes.
  Behind a reverse proxy, set `TRUST_PROXY=true`, or everyone seems to come from one address.
- An account is sent at most 5 codes in 15 minutes, unless it gets in. Codes sent and wrong ones are in the audit log.
- A new or reset account gets a temporary password that must be changed before anything else works.
- Deactivating someone, changing their role or resetting their password signs them out at once.
- The last Super Administrator cannot be removed or demoted.
- Requests that change anything must come from the portal (a required header plus a same-site cookie).
- The audit log cannot be edited or deleted, even directly in the database.
- The browser is told to load only the portal's own files and never to show it inside another site (Content-Security-Policy,
  X-Frame-Options). With `COOKIE_SECURE` or `TLS_CERT` it is also told to use only HTTPS for this address for a year
  (Strict-Transport-Security), so set them only once HTTPS is there to stay.

**Set `SMTP_URL` before the first sign-in.** Until then, accounts that need a code are refused, and by default that is every
Super Administrator. To try the system without a mail server, set `ALLOW_LOG_MFA=true`: codes then appear in the server log.

## Documents, the key and backups

- Every scan is encrypted with AES-256-GCM. **Keep a copy of `dedms.key` in a safe place, apart from the backups.**
  Without it no scan can be opened, and nobody can recover it.
- The database itself (names, USNs, the text read from scans) is not encrypted, and neither is its copy in the
  backup. Turn on disk encryption, such as BitLocker, for both disks.
- An account limited to a department sees only that department's documents and college-wide ones, and only that
  department's students. The cross-check, filters and reports tell it nothing about the others. In the audit log it sees what
  happened to those documents and what else its own department's people did, and it can import only its own students.
- The text and confidence stored with a document are what this server read from the scan, never what the browser sent.
- A document that fails the cross-check, when uploaded or when its details are changed, needs the *override* permission
  (Users › Role permissions; at first only Super Administrators have it) and a reason, which the audit log keeps.
- If two people edit the same details at once, the second is told so and nothing is overwritten.
- Nobody approves or rejects their own upload, unless Settings › Security allows it. A Super Administrator can do so for
  a document they pick (not with "Select all"), and the audit log says that it was an override.
- The backup runs by schedule and from Settings › Back up now. A scan deleted in the portal stays in the backup.

To restore, stop the server, move the old `DATA_DIR` away and run:

```bash
npm run restore -- <backup folder>/dedms-<date>.sqlite
```

## What it answers

All paths start with `/api`. Errors come back as `{ "error": "..." }`.

| Area | Paths | Who |
|---|---|---|
| Sign-in | `POST /auth/login`, `POST /auth/code`, `POST /auth/logout`, `POST /auth/password`, `GET /me` | anyone / signed in |
| Masters | `GET /masters`, `POST /masters/:kind`, `PATCH /masters/:kind/:id` | read: signed in; change: *masters* |
| Student register | `GET /students`, `GET /students/:usn`, `POST /students/import` | read: *search*; import: *masters* |
| Documents | `GET /documents`, `/documents/students`, `/documents/facets`, `/documents/:id`, `/documents/:id/pages/:n` | *search* |
| | `POST /read`, `POST /documents/check`, `POST /documents` | *upload* |
| | `PATCH /documents/:id`; `POST /documents/approve`; `DELETE /documents/:id` | *editmeta*; *approve*; *delete* |
| | `GET /documents/:id/file`; `POST /documents/:id/print` | *download*; *print* |
| Assistant | `GET /assistant`, `POST /assistant`, `GET /documents/similar` | *search* |
| Reports | `GET /dashboard`, `GET /reports` | *reports* |
| Users | `GET /users`, `POST /users`, `PATCH /users/:id`, `DELETE /users/:id`, `POST /users/:id/reset-password` | *users* |
| Permissions | `GET /permissions`, `PUT /permissions/:role/:perm` | *users* |
| Settings | `GET /settings`, `PUT /settings/:key`, `POST /backup` | *storage* |
| Audit log | `GET /audit`, `GET /audit/actions` | *audit* |

`:kind` is `departments`, `programs`, `doc-types` or `meta-fields`. Masters are never deleted, only switched
off, so documents already filed keep their department and type.

### Importing the student register

Send the register as CSV text to `POST /api/students/import` with `Content-Type: text/csv`. It needs columns
for USN, name and department. Email, program and batch are optional; program and batch are worked out from
the USN when missing. Common column names are recognised ("Branch", "Student Name", "Email ID", "Year of
Admission"), and a department may be given by code, short name or full name. The import adds and updates
students and never removes any. Rows it cannot use are listed in the answer with their line number.

## Database

SQLite, through Node's built-in driver, in `DATA_DIR/dedms.sqlite`. The tables are defined in
`src/schema.js` as a list of numbered changes; to alter the database later, add a new entry at the end.
All database access goes through `src/db.js`.

## Sample data

```bash
npm run sample -- add 10000      # made-up students, with about two documents each
npm run sample -- remove         # takes all sample data out again, and nothing else
```

It refuses to add to a database that holds real records. The text comes with the samples and is not read by OCR.

[`sample-data/`](sample-data/) holds one such dataset to read or reuse. Every student and document in it is made up. The USNs start with `0XX`, which is no college's code.

- `students.csv`: 10,004 students. Import it under Masters › Student register.
- `documents.csv`: the details and text of 17,087 documents. It is for reference and cannot be imported; the command
  above creates documents with scans.

## Tests

```bash
npm test
```

Each test starts the real application on a throwaway database and talks to it over HTTP.

`npm run bench -- <empty folder> 1000000` fills a database with a million made-up documents and times searches,
the dashboard, a report and 50 searches at once. It measures details and text only, not opening scans.
