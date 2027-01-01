# DEDMS backend

The server behind the portal. Accounts, permissions, masters, the student register, document details and the
audit log are in one database file; the scans are encrypted files beside it, all on the college's own machine.

## Run it

Needs Node.js 22.16 or newer. The packages of `../dedms-reader` must be installed too: this server uses its code
to draw pages, and does not start without them. Run the reader as well, so uploads are read automatically.

```bash
(cd ../dedms-reader && npm install)
npm install
cp .env.example .env
npm run setup -- --email you@college.example --name "Your Name"     # once: creates the first Super Administrator
# in .env, set READER_SECRET to the same text as in ../dedms-reader/.env (see there how to make one)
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

Set `LLAMA_ARG_CACHE_RAM=0` in the environment that Ollama starts in, and restart Ollama. Without it the model's process keeps
every past prompt in memory: after 120 scans read with the vision model it held 13 GB and the other programs on a 16 GB machine came to a halt. With it, it stays at 5 GB.

- **Search** shows "Related by meaning" under the results of a keyword search.
- **Assistant** (and the Ask tab of a document) turns a question into filters, lets the database find and count, and
  has the model write an answer from what was found. It sees only what the person asking may see.
- **To teach the assistant**, add questions and answers to [`training.md`](training.md), have them accepted (below) and restart the server. The file comes with the
  code, so every copy teaches its own machine's model at start. The model itself is not retrained: the closest entry is given as the
  answer, word for word. For a question in Hindi, Hinglish or Kannada it is given in English too, under the entry's own question, because the small model's own
  Kannada and Hindi cannot be relied on. An entry that asks about the records is ignored. Never put student records there. At most 200 entries are used, each with a question of up to 300 and an answer of
  up to 2,000 characters, from a file of up to 256 KB; what is left out is named in the server log.
- **Who decides what `training.md` says:** its owner is the Controller of Examinations, because the assistant repeats it to everyone as fact. Let only the
  server's administrator write to the file. A change is **not used until somebody has accepted it by name**:

  ```bash
  npm run training                                      # what is changed, and the versions so far
  npm run golden -- training                            # does the assistant still answer rightly with the changed file?
  npm run training -- accept --by "Name of the reader"  # from the next start of the server
  npm run training -- use 1 --by "Name"                 # goes back to version 1
  ```

  Every version is kept in the database (so also in the backup), and each step is in the audit log. Until a change is accepted the server uses the version
  before it and says so in its log; the file that comes with the first installation counts as accepted. The name is what the person at the server types: who may
  sign in there is for the college to control. An answer taken from the file says so, on the page and in the audit log. Questions about the records
  (counts, lists, a student, a USN, a document) never use it.
- **After every change of the model or of `training.md`, run `npm run golden`** (about 6 minutes on a small GPU). It asks 94 questions with known answers
  on a throwaway database, prints the score and what changed since the last kept run (`tools/golden-last.json`; `-- --save` keeps a new one). The questions
  are in `tools/golden-set.js`. Those that need no model are also part of `npm test`, so they run with every push.
- Every question is in the audit log with the documents used. Conversations are not stored.
- Without Ollama running, counts, lists, missing documents, students and USNs are still answered, because those come from the database.
- Answers can be wrong. The portal says so, and links the documents each answer came from.
- **Questions about the section's own work** (who is missing a document, how many students, what is waiting for approval,
  what was uploaded this week) are answered from the database by `src/register.js`; the model only turns the question into filters.
  Such questions in Hindi, Hinglish and Kannada are first put into English words by a fixed word list, `src/languages.js`. A word that is not in it is not understood: add it there.
  Rankings and totals per group are on the Reports page. The model answers one question at a time, so people asking together wait in turn.

## Settings

Environment variables, read from `.env` if the file exists.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8080` / `127.0.0.1` | Where the server listens. The default accepts connections from this machine only. For others the server starts only with HTTPS, see below |
| `DATA_DIR` | `./data` | Folder for the database `dedms.sqlite` and the encrypted scans in `files/` |
| `KEY_FILE` | `./dedms.key` | The key that encrypts the scans, created at first start |
| `BACKUP_KEY_FILE` | `./dedms-backup.key` | The key that encrypts the database copies in the backup, created at first start |
| `BACKUP_DIR` | `./backups` | Where the backup goes. Use another disk or machine. If it cannot be reached, the server starts all the same, and the missing backup is an alert |
| `READER_URL` | `http://127.0.0.1:8787` | The reading service |
| `READER_SECRET` | none | **Required for uploads.** Shared with the reading service, which refuses everybody else. Set the same value in `dedms-reader/.env` |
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

## HTTPS

Passwords and documents must not cross the network readable, so the server **does not start** where others can reach it (`HOST` is not
this machine only, or `TRUST_PROXY` is on) without one of these:

- `TLS_CERT` and `TLS_KEY`: the server speaks HTTPS itself. Ask the college's network team for a certificate for the server's name.
- a proxy such as nginx that handles HTTPS, with `TRUST_PROXY=true` and `COOKIE_SECURE=true`. The server cannot see what the proxy does
  outside: let it send `http://` on to `https://`.

## How sign-in works

1. The person gives their email address and password.
2. If their account, or the policy in Settings, asks for it, a 6-digit code is emailed to them and they
   enter it. The default policy asks Super Administrators.
3. The browser gets a session cookie that scripts cannot read. It ends after 20 minutes without activity,
   or 12 hours in all. The page then stays as it is under a sign-in form, and goes on once the same person has signed in.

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

- Every scan is encrypted with AES-256-GCM, and so is every copy of the database in the backup, each with its own key:

  | Key | Opens | If it is lost |
  |---|---|---|
  | `dedms.key` (`KEY_FILE`) | the scans, on the server and in the backup | no scan can be opened again, by anybody |
  | `dedms-backup.key` (`BACKUP_KEY_FILE`) | the database copies in the backup | those copies are useless; the running system is not affected |

  Both are made at the first start. **Copy both the same day to two places that are not the backup** (for example a USB stick in the
  section's safe and a sealed envelope with the Principal), and write down who holds them. The server does not start if a key lies in
  `BACKUP_DIR`, or if a key is missing while something encrypted with it exists.
- **What is still readable: the live database** in `DATA_DIR` (names, USNs, the text read from scans). Whoever takes the server's disk, or
  has an administrator's account on it, can read it. Turn on disk encryption, such as BitLocker, for that disk.
- At each start the server takes `DATA_DIR`, `BACKUP_DIR` and both keys away from the other accounts of the machine: only the account
  it runs as can open them, and on Windows also SYSTEM and administrators. If it cannot, the log says so. A backup folder on another machine is not changed: limit who can open
  it there. Always run it as the same account.
- An account limited to a department sees only that department's documents and college-wide ones, and only that
  department's students. The cross-check, filters and reports tell it nothing about the others. In the audit log it sees what
  happened to those documents and what else its own department's people did, and it can import only its own students.
- A circular needs a department, and only that department sees it. Making one college-wide is a choice of its own: it needs the
  *wide* permission (Users › Role permissions; at first only Super Administrators have it) and is kept in the audit log.
  Circulars filed before this was asked lost their department. They are marked, **stay visible to everyone until
  somebody looks at them**, and are listed from a notice on the Approvals page.
- The text and confidence stored with a document are what this server read from the scan, never what the browser sent.
- An upload that fails the cross-check needs a reason. From somebody with the *override* permission (Users › Role permissions; at first
  only Super Administrators have it) it is accepted by hand. From anybody else it waits for approval, marked **Failed a check**, and only
  somebody with that permission can approve it. If the scan was merely hard to read and everything else agrees, it is marked
  **Compare with the scan**, and any second person who approves can decide. Changing the details of a filed document so that they fail still needs the permission.
- The name has to be the registered one, in any word order. One wrong letter is enough to hold a document, and whoever uploads it can
  correct the name: no permission is needed for that, but a type, name, USN or semester entered differently from what was read on the scan is marked
  **Compare with the scan**, with both values. Marked documents are approved one by one, never with others or with "Select all".
- **Newer versions.** A corrected or revaluation card is uploaded as the replacement of the one on file, with a reason. Once it is approved the older
  one is archived and marked; search, reports and the assistant use the current one, and the older ones are listed on its page under
  Versions. If the replacement is deleted, the one before it is current again.
- **Two people** (Masters › Document types, off at first): a document of such a type is first checked by one person and then approved by another, neither
  of them its uploader. Recommended for degree certificates and PDCs.
- **Keeping documents** (Masters › Document types › Keep for ... years, empty at first: for ever). Nothing is ever deleted by itself. Reports › Past retention
  lists what is older than its type's period, counted from the day it was uploaded; somebody with the *delete* permission deletes them there with a reason. What
  was deleted leaves the backups too, when the last snapshot that has it goes (below). How long each type must be kept is the college's decision.
- "Matches register" says that the details agree with the student register. It does not say that somebody compared them with the paper.
- The Dashboard warns of a failed last backup, storage 90% full, accounts locked in the last 24 hours and a reading service that does
  not run, each to those who can act on it. An email goes to one person, see Monitoring.
- If two people edit the same details at once, the second is told so and nothing is overwritten. An edit that does not say which
  version it was made on is refused (409).
- Nothing is filed while the reading service is down, not even by hand: the document would have no text and could not be found by it.
- Nobody approves or rejects their own upload, unless Settings › Security allows it. A Super Administrator can do so for
  a document they pick (not with "Select all"), and the audit log says that it was an override.
- The backup runs by schedule and from Settings › Run backup now. A document deleted in the portal is gone from the backup once no
  snapshot that is kept has it: with the usual settings after about 12 months, sooner if fewer monthly backups are kept, but never before a week:
  every snapshot of the last seven days is kept.
- Backups made before this are encrypted by the next run, and the readable copies are removed once the encrypted ones are proven good.
  One that is damaged or in use stays; Settings names it under the last backup, and until it is gone no deleted scan leaves the backup.
  Copies somebody made by hand under another name are left alone: remove those yourself.

**Accounts.** When somebody leaves or is transferred: Users › Deactivate. The dialog says what they leave behind. Uploads of theirs that still wait
can be decided by anybody who may approve, and what they did stays on record. Twice a year: Users › Access review lists every account, what it did in six months
and who has not signed in for 90 days; *Record this review* keeps what was decided in the audit log.

**When no Super Administrator can sign in** (everyone left or ill, or the mail server for the codes is down), on the server itself:

```bash
npm run emergency -- --by "Who opens it" --reason "Why"
```

It prints an account that may do everything, needs no emailed code and ends after 12 hours. It is recorded in the audit log, emailed to the person named in
Settings and shown on the Dashboard. The seal is the password of the server machine's own account: keep it in a closed, signed envelope in the safe, and change it after each use.

**Personal data.** What the program does: each department sees only its own; every view, download, print and question is recorded. Audit log › a USN ›
*Viewed, downloaded, printed or asked* › Export CSV answers "who looked at this student's documents". Searches and lists are not recorded. A printed document carries who printed it, when, its number and a
square that leads back to the scan; a printed list says who printed it. A downloaded file, and a PDF printed from the browser's own viewer, carry no such mark: take away the *download*
permission from those who should only print. The square proves which scan a paper claims to be, not that the paper is unchanged: compare the two.
What the college has to decide and write down: the purpose and notice under the Digital Personal Data Protection Act, how long each type is kept, who answers requests from students, whom to tell after a
leak, and whether viewers should see students' email addresses (they do now).

To restore, stop the server, move the old `DATA_DIR` away and run:

```bash
npm run restore -- <backup folder>/dedms-<date>.sqlite.enc
```

It needs both keys, says how many documents and scans came back, and leaves nothing behind if it fails.

**Practise it every term**, with the keys from the safe and not those on the server. This does not disturb the running server:

```bash
DATA_DIR=/tmp/drill KEY_FILE=/media/usb/dedms.key BACKUP_KEY_FILE=/media/usb/dedms-backup.key npm run restore -- <newest backup>
```

In PowerShell, set them first: `$env:DATA_DIR="C:\drill"` and so on. "Restored N document(s). Every scan is present." means that both
keys and the backup are good. Then delete the drill folder, because the database in it is readable.

## What it answers

All paths start with `/api`. Errors come back as `{ "error": "..." }`.

| Area | Paths | Who |
|---|---|---|
| Sign-in | `POST /auth/login`, `POST /auth/code`, `POST /auth/logout`, `POST /auth/password`, `GET /me` | anyone / signed in |
| Masters | `GET /masters`, `POST /masters/:kind`, `PATCH /masters/:kind/:id` | read: signed in; change: *masters* |
| Student register | `GET /students`, `GET /students/:usn`, `POST /students/import` (`?preview=1`), `GET /students/imports/last`, `POST /students/imports/:id/undo` | read: *search*; import: *masters* |
| Documents | `GET /documents`, `/documents/students`, `/documents/facets`, `/documents/:id`, `/documents/:id/pages/:n` | *search* |
| | `POST /read`, `POST /documents/check`, `POST /documents` | *upload* |
| | `PATCH /documents/:id`; `POST /documents/approve`; `DELETE /documents/:id` | *editmeta*; *approve*; *delete* |
| | `GET /documents/:id/file` (`?open`: a PDF in the browser's own viewer); `POST /documents/:id/print` | *download*; *print* |
| Assistant | `GET /assistant`, `POST /assistant`, `GET /documents/similar` | *search* |
| Reports | `GET /dashboard`, `GET /reports` | *reports* |
| Users | `GET /users`, `POST /users`, `PATCH /users/:id`, `DELETE /users/:id`, `POST /users/:id/reset-password`, `GET /users/:id/leaving`, `GET` and `POST /users/review` | *users* |
| Permissions | `GET /permissions`, `PUT /permissions/:role/:perm` | *users* |
| Settings | `GET /settings`, `PUT /settings/:key`, `GET /status`, `POST /backup` | *storage* |
| Audit log | `GET /audit` (`?about=` a USN or document), `GET /audit/actions` | *audit* |

`:kind` is `departments`, `programs`, `doc-types` or `meta-fields`. Masters are never deleted, only switched
off, so documents already filed keep their department and type.

### Monitoring

Once a minute the server looks at what Settings › System status shows. What is still wrong a minute later is emailed to the address set there (it needs
`SMTP_URL`), again every day while it lasts, and once when it is over. Every alert is also in the audit log, with whom it was sent to.

| Signal | Wrong when |
|---|---|
| Backup | the last one failed, or none for 26 hours |
| Disk space | less free than set in Settings, at first 10 GB |
| Storage set aside | 90% full |
| Reading service | down, hanging, or without its model |
| Scans being read | one takes more than 3 minutes |
| Sign-ins | an account was locked in the last 24 hours, or 20 sign-ins failed in an hour |
| Emergency account | one is open |
| Assistant | Ollama or a model is missing, if anybody used the assistant in the last 30 days |
| Questions being answered | one takes more than 2 minutes |

The server cannot report that it is down itself. For that, let a program on another machine ask for the address below every few minutes.

`GET /api/health` needs no sign-in. It answers 200 and `{ "ok": true, "problems": [] }`, or 503 with what is in trouble: `database`, `disk`
(less than 1 GB free where the scans are), `reader` (not running, hanging, or without its model) or `backup` (the last one failed).

### Importing the student register

Send the register as CSV text to `POST /api/students/import` with `Content-Type: text/csv`. It needs columns
for USN, name and department. Email, program and batch are optional; program and batch are worked out from
the USN when missing. Common column names are recognised ("Branch", "Student Name", "Email ID", "Year of
Admission"), and a department may be given by code, short name or full name. The import adds and updates
students and never removes any. What the file has no column for stays as it is. Rows it cannot use, such as the second one of the same
student, are listed in the answer with their line number, and so are those imported with a department or batch that the USN contradicts.
The file may be in UTF-8 or in the Windows encoding that Excel uses for a plain CSV.

## Database

SQLite, through Node's built-in driver, in `DATA_DIR/dedms.sqlite`. The tables are defined in
`src/schema.js` as a list of numbered changes; to alter the database later, add a new entry at the end.
All database access goes through `src/db.js`.

## Sample data

```bash
npm run sample -- add 10000      # made-up students, with about two documents each
npm run sample -- remove         # takes all sample data out again, and nothing else
```

It refuses to add to a database that holds real records. Adding is all or nothing: if it fails or is stopped with Ctrl+C, the database
is as it was. The text comes with the samples and is not read by OCR.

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
