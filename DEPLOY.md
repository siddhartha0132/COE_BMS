# Installing DEDMS on the college server

For the college's IT and whoever installs the portal. What each setting does: [dedms-server/README.md](dedms-server/README.md) and [dedms-reader/README.md](dedms-reader/README.md). For the staff: [MANUAL.md](MANUAL.md).

**No real record goes in before steps 1 to 6 are done.**

## 1. What the server needs

| | |
|---|---|
| Machine | 8 processor cores, 32 GB memory, NVMe disk. A GPU only for the assistant or the vision model |
| Node.js | 22.16 or newer (older ones cannot search text), with the latest security release of its line |
| Disk | roughly 2 MB for each document, backup included: 10 lakh documents are about 2 TB |
| Backup | another disk, better another machine |
| Disk encryption | BitLocker or LUKS. The scans and the backup are encrypted by the portal; **the live database is not** |
| Name | a fixed address and a name such as `dedms.college.example`, with a certificate for it |
| Mail | an account on the college's mail server. Without it no Super Administrator can sign in |
| Firewall | only 443 open to others. 8787 (reading service) and 11434 (Ollama) stay on this machine |
| Clock | set by the college's time server |

Use one account of its own for the portal, not a person's, and always the same one.

## 2. Install

Copy the release into a folder with its version in the name, for example `/opt/dedms/2027-01-15`, and write down the commit. `dedms-ui` is an old drawing of the screens; leave it out.

```bash
cd dedms-reader && npm ci && cp .env.example .env
cd ../dedms-server && npm ci && cp .env.example .env
cd ../dedms-react && npm ci && npm run build
```

Data, keys and backups stay **outside** this folder, so that an update never touches them.

## 3. Settings

`dedms-server/.env`, with the portal speaking HTTPS itself:

```ini
HOST=0.0.0.0
PORT=443
TLS_CERT=/etc/dedms/portal.pem
TLS_KEY=/etc/dedms/portal.key
DATA_DIR=/srv/dedms/data
KEY_FILE=/etc/dedms/dedms.key
BACKUP_KEY_FILE=/etc/dedms/dedms-backup.key
BACKUP_DIR=/mnt/backup/dedms
READER_SECRET=<the same long random text in both files>
SMTP_URL=smtps://user:password@mail.college.example
MAIL_FROM=DEDMS <dedms@college.example>
OPEN_SIGNIN=false
```

`dedms-reader/.env`: the same `READER_SECRET`, `ALLOW_ORIGIN=https://<name of the portal>`, and `READER_MODEL` empty for the built-in OCR.

- With nginx or another proxy in front: leave out the two `TLS_` lines, and set `HOST=127.0.0.1`, `PORT=8080`, `TRUST_PROXY=true`, `COOKIE_SECURE=true`. The proxy sends `http://` on to `https://`.
- Never set `ALLOW_LOG_MFA` here. Leave `HOST` of the reading service alone.
- Only the portal's account may read the two `.env` files and the keys.

## 4. First start

```bash
cd dedms-server
npm run setup -- --email <controller@college> --name "<Name>"
```

It shows a temporary password once. Start the reading service, then the portal (step 5), and sign in. **The code must come by email.** If it does not, stop and repair the mail server first.

Then, the same day:

1. **Copy both keys to two safe places that are not the backup**, and write down who holds them. Without `dedms.key` no scan can ever be opened again, by anybody.
2. Settings: passwords, lock-out, sign-out time, backup time and how long backups are kept, the address for alerts.
3. Masters: departments, programmes, document types, fields.
4. Import the student register **before** the first document.
5. Accounts. Each role has one set of permissions; *users* and *storage* amount to everything, so almost nobody gets them.

## 5. Keep it running

The reading service, the portal and Ollama have to start with the machine and again after a crash. On Linux, one file for each; this is `/etc/systemd/system/dedms.service`:

```ini
[Unit]
Description=DEDMS portal
After=network-online.target dedms-reader.service
Wants=network-online.target

[Service]
User=dedms
WorkingDirectory=/opt/dedms/current/dedms-server
ExecStart=/usr/bin/node --env-file=.env src/server.js
Restart=always
RestartSec=5
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
```

`dedms-reader.service` is the same with `dedms-reader` as the folder and without the `AmbientCapabilities` line. Then `systemctl enable --now dedms-reader dedms`. `/opt/dedms/current` is a link to the folder of the version in use. The log is in `journalctl -u dedms`; the system keeps it short by itself.

On Windows use the college's usual service tool with the same folder and command, both services under the same account, and let it start a new log file every week.

**These service files have not been tried on a server yet.** Restart the machine once and check that the portal comes back without anybody signing in to it.

Let a program on another machine ask `https://<name>/api/health` every few minutes. The portal cannot report that it is down itself.

## 6. Prove the backup

1. Settings › Run backup now. The file must be on the other disk.
2. Stop the portal. Move `DATA_DIR` away; do not delete it.
3. `npm run restore -- <backup folder>/dedms-<date>.sqlite.enc`, with the keys from the safe.
4. Start, sign in, open a document. Only then delete what was moved away: the database in it is readable.

Again every term, and every month a spot check in another folder (see "restore" in the server's README).

## 7. Prove the speed and the reading

- `npm run bench -- <empty folder> 1000000` in `dedms-server`. It must end with PASS. Delete the folder afterwards.
- `npm run try` in `dedms-reader` with 30 to 50 real cards of each type, on the college's machine.
- A few hundred real scans at once, while 10 to 20 people search.

## 8. Before you announce it

- [ ] Super Administrator: code by email, Dashboard, Masters, Users, Audit log; Settings › System status all in order
- [ ] One person uploads a real scan, **another** approves it, a viewer finds, zooms and opens it
- [ ] A viewer of one department gets "not found" for a link of another
- [ ] Five wrong passwords lock an account. Sign out, then Back: the sign-in page
- [ ] The audit log shows all of this
- [ ] `8787` and `11434` do not answer from another computer
- [ ] On a phone
- [ ] Tell everybody the address, whom to call, and that the assistant can be wrong: open the document

## Updates, and going back

1. Run a backup. Write down its name.
2. Install the new version in a folder of its own (step 2), copy the two `.env` files over, and run `npm test` in all three folders.
3. Stop the portal and the reading service, point `current` to the new folder, start, and go through step 8.

**Going back:** a new version may change the database, and the old one cannot undo that; it refuses to start on it. Stop, move `DATA_DIR` away, point `current` to the old folder, restore the backup of step 1 **with the old version**, and start. What was done since that backup is lost, so decide the same day. Never change the database by hand.
