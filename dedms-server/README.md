# DEDMS backend

The server behind the portal. It holds the accounts, permissions, masters, student register and audit log
in one database file on the college's own machine.

**Built so far (milestone 1):** sign-in by email, roles and permissions, masters, the student register
import, user management, settings and the audit log.

**Not built yet:** uploading and storing documents, reading them in the background, search, approvals and
reports. The portal (`../dedms-react`) is not connected to this backend yet either; it still runs on sample
data.

## Run it

Needs Node.js 22.13 or newer. Nothing else has to be installed: the database is a single file.

```bash
npm install
cp .env.example .env
npm run setup -- --email you@college.example --name "Your Name"     # once: creates the first Super Administrator
npm start
```

`setup` prints a temporary password once. At first sign-in the system asks for a new one.

## Settings

Environment variables, read from `.env` if the file exists.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8080` / `127.0.0.1` | Where the server listens. The default accepts connections from this machine only |
| `DATA_DIR` | `./data` | Folder for the database file `dedms.sqlite`. Back this folder up |
| `COOKIE_SECURE` | `false` | Set to `true` once the portal is served over HTTPS |
| `TRUST_PROXY` | `false` | Set to `true` when running behind nginx or another reverse proxy |
| `OPEN_SIGNIN` | `false` | Development only. Lets anyone enter as Super Administrator without a password. Never use with real records |

Password rules, lockout, session timeout and the MFA policy are not here: they are changed in the portal's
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
- Five wrong passwords lock the account for 15 minutes; one address may try 20 sign-ins in 5 minutes.
- A new or reset account gets a temporary password that must be changed before anything else works.
- Deactivating someone, changing their role or resetting their password signs them out at once.
- The last Super Administrator cannot be removed or demoted.
- Requests that change anything must come from the portal (a required header plus a same-site cookie).
- The audit log cannot be edited or deleted, even directly in the database.

**Email is not connected yet.** Until the college's mail server is set up, sign-in codes are written to
the server log instead of being sent. See `logMailer` in `src/util.js`.

## What it answers

All paths start with `/api`. Errors come back as `{ "error": "..." }`.

| Area | Paths | Who |
|---|---|---|
| Sign-in | `POST /auth/login`, `POST /auth/code`, `POST /auth/logout`, `POST /auth/password`, `GET /me` | anyone / signed in |
| Masters | `GET /masters`, `POST /masters/:kind`, `PATCH /masters/:kind/:id` | read: signed in; change: *masters* |
| Student register | `GET /students`, `GET /students/:usn`, `POST /students/import` | read: *search*; import: *masters* |
| Users | `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password` | *users* |
| Permissions | `GET /permissions`, `PUT /permissions/:role/:perm` | *users* |
| Settings | `GET /settings`, `PUT /settings/:key` | *storage* |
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

## Tests

```bash
npm test
```

Each test starts the real application on a throwaway in-memory database and talks to it over HTTP.
