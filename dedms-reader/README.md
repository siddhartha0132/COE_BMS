# DEDMS reading service

Reads a scanned examination document **on this machine**, with built-in OCR or a vision model, and returns the document
type, student name, USN, branch and semester. Scans are held in memory while they are read; nothing is
written to disk or sent to any outside service.

The backend (`../dedms-server`) passes it one file at a time from the Upload page, then cross-checks the answer
against the student register. This service only reads. Whether a document really belongs to a student is
decided by the backend's cross-check, which is plain rules.

## What it needs

- **Node.js 22.13 or newer.** This is enough: with no `READER_MODEL` set, the built-in OCR (Tesseract, English,
  included in the packages, no internet needed) reads printed text. It does not read handwriting or Kannada.

For harder scans, a vision model can read instead. That needs:

- **[Ollama](https://ollama.com/download)** running on the same machine. It serves the model.
- **A vision model** pulled into Ollama. Browse them at <https://ollama.com/search?c=vision>.
  No model is preset, because the right one has to be chosen by testing on the college's own scans
  (see "Choosing a model" below). Ollama's own vision examples use `gemma4`, which is a place to start.
- **A GPU** for real use of a model. Without one, a page can take minutes.

## Run it

```bash
npm install
npm start
```

To use a model, run `ollama pull <model>`, copy `.env.example` to `.env`, set `READER_MODEL` there and start again.
`GET http://127.0.0.1:8787/health` reports what is in use.

## Settings

All are environment variables, read from `.env` if the file exists.

| Variable | Default | Meaning |
|---|---|---|
| `READER_MODEL` | none | The Ollama model to read with. Empty means the built-in OCR. Models that run on Ollama's cloud are refused |
| `OLLAMA_URL` | `http://localhost:11434` | Where Ollama listens |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Where this service listens. The default accepts connections from this machine only; any other `HOST` needs `READER_SECRET` |
| `READER_SECRET` | none | When set, every request must carry it in the header `x-reader-secret`. Use a long random text, the same in `../dedms-server` |
| `ALLOW_ORIGIN` | `http://localhost:5173` | The only web page allowed to call the service directly. The portal goes through the backend instead |
| `READER_AT_ONCE` | `1` | Files read at the same time. Raise it only if the processor or GPU has room: with the built-in OCR, 3 read 399 test files in under 3 minutes instead of 8 |
| `READER_MAX_PAGES` | `2` | Pages of each file that a model is shown |
| `READER_MAX_TEXT_PAGES` | `20` | Pages of each file that OCR reads. Each takes a second or two; later pages cannot be searched |
| `READER_MAX_EDGE` | `2200` | Longest side, in pixels, of the page image that is read |
| `READER_NUM_CTX` | `8192` | Context size requested from the model |
| `READER_TIMEOUT_SECONDS` | `180` | Give up on one file after this long |
| `READER_MAX_FILE_MB` | `60` | Largest request accepted, in effect the largest file |
| `READER_MAX_WAITING` | `30` | Files that may wait besides those being read. Each is held in memory: up to this many times `READER_MAX_FILE_MB` |

A number that cannot work stops the service at the start with a message.

## What it does with a file

1. Works out what the file is from its content: PDF, JPG, PNG or TIFF. Anything else is refused.
2. Turns the first pages into images. PDFs are rendered, large scans are scaled down.
3. Reads the text from the page images. The text inside a PDF is used only to correct letters that OCR confuses (O and 0), because
   it can be hidden from anyone looking at the page. Then picks out a fixed set of fields, or asks the model for them as JSON. The list of document types and departments comes
   from the portal's masters, together with each type's "How to recognise it" notes, which only a model uses.
   With a model set, the OCR runs beside it, because the portal searches the text: a reading takes as long as the slower of the two,
   and an error of the model is answered at once.
4. Cleans the answer:
   - The USN is checked against its known shape. Common scan slips (O for 0, I for 1, S for 5, B for 8)
     are put right where the position must be a digit or a letter.
   - Batch, program and academic year are worked out from the USN.
   - Confidence starts from the OCR's or the model's own figure and is capped when a rule fails: 80 after a USN repair,
     50 for a missing name or a USN of the wrong shape, 40 for an unrecognised document type. The portal
     sends anything under 88 to a person.

`POST /read` takes multipart form data with `file` and `context` and answers:

```json
{ "fields": { "type": "GC", "name": "...", "usn": "1BM20CS001", "dept": "CS", "batch": 2020, "prog": "UG", "sem": 6, "ay": "2022-23" },
  "sources": { "usn": "OCR", "batch": "From USN" }, "confidence": 93, "pages": 1, "model": "...", "ms": 4200 }
```

Errors come back as `{ "error": "..." }` with status 400 (bad request), 401 (wrong `READER_SECRET`), 413 (file too large), 415 (not a
supported file type), 422 (damaged file), 502/504 (the model failed or timed out) or 503 (too many files waiting, or Ollama or the
model is not available). `GET /health` answers 200 when the service can read and 503 when it cannot.

## Choosing a model, and whether to fine-tune

Put real scans in a folder and run:

```bash
npm run try -- /path/to/scans                  # prints what was read from each file, and how long it took
npm run try -- /path/to/scans answers.csv      # also scores it against the right answers
```

`answers.csv` has a header row and the columns `file,type,usn,name,dept,sem`, where `type` and `dept` are
the portal's codes (for example `GC` and `CS`). The run ends with the share of documents read correctly,
field by field.

Use this to decide, in order:

1. **Which model.** Run the same folder with two or three models and compare accuracy and seconds per page.
2. **Whether notes are enough.** Add "How to recognise it" notes for the document types that go
   wrong (Masters › Document types in the portal) and run it again.
3. **Whether to fine-tune.** Only if accuracy is still below what the college needs. Fine-tuning needs a few
   hundred correctly labelled scans per document type, and is done outside this service; the tuned model is
   then loaded into Ollama and named in `READER_MODEL`.

About 30 to 50 scans of each document type, covering every old and new layout and some poor ones, is
enough for steps 1 and 2.

## Limits to know about

- **No sign-in.** The service trusts whoever can reach it and, if set, knows `READER_SECRET`. It listens on this machine
  only; keep it that way if you can: the backend checks who is asking and passes the file on. The secret and the scans
  travel unencrypted, so use another machine only over a network you trust.
- **It does not learn from examples.** Only a model uses the written notes.
- **A semester printed as a thin I** may really be II, so the file is always sent to a person, as is one whose semester cannot be read.
- **A batch is read while the Upload page is open.** With the built-in OCR, 2,000 files take
  roughly 15 to 40 minutes; with a model, at several seconds each, hours.
  Reading in the background, so the page can be closed, is not built.
- **Accuracy is unknown until it is measured** on the college's scans with `npm run try`.

## Working on it

```bash
npm test          # rules for cleaning the answer, and the built-in OCR
npm run stub      # a stand-in for Ollama on port 11999 that answers every scan with the same made-up fields
```

With the stub running, start the service with `OLLAMA_URL=http://localhost:11999 READER_MODEL=stub-vision`
to exercise everything except the reading itself.
