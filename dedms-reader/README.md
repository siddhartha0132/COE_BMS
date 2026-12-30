# DEDMS reading service

Reads a scanned examination document with a model that runs **on this machine** and returns the document
type, student name, USN, branch and semester. Scans are held in memory while they are read; nothing is
written to disk or sent to any outside service.

The portal (`../dedms-react`) sends it one file at a time from the Upload page, then cross-checks the answer
against the student register. The model only reads. Whether a document really belongs to a student is
decided by the portal's cross-check, which is plain rules.

## What it needs

- **Node.js 22.13 or newer.**
- **[Ollama](https://ollama.com/download)** running on the same machine. It serves the model.
- **A vision model** pulled into Ollama. Browse them at <https://ollama.com/search?c=vision>.
  No model is preset, because the right one has to be chosen by testing on the college's own scans
  (see "Choosing a model" below). Ollama's own vision examples use `gemma4`, which is a place to start.
- **A GPU** for real use. Without one, a page can take minutes.

## Run it

```bash
ollama pull <model>          # once, downloads the model
npm install
cp .env.example .env         # then set READER_MODEL in .env
npm start
```

It prints whether Ollama and the model were found. `GET http://127.0.0.1:8787/health` reports the same.

To connect the portal, create `../dedms-react/.env.local` with:

```
VITE_READER_URL=http://localhost:8787
```

and restart the portal. The Upload page then shows "Reading service connected". Without that line the
portal stays in demo mode and takes details from file names.

## Settings

All are environment variables, read from `.env` if the file exists.

| Variable | Default | Meaning |
|---|---|---|
| `READER_MODEL` | none, required | The Ollama model to read with |
| `OLLAMA_URL` | `http://localhost:11434` | Where Ollama listens |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Where this service listens. The default accepts connections from this machine only |
| `ALLOW_ORIGIN` | `http://localhost:5173` | The portal's address, the only web page allowed to call the service |
| `READER_AT_ONCE` | `1` | Files read at the same time. Raise it only if the GPU has room |
| `READER_MAX_PAGES` | `2` | Pages of each file shown to the model |
| `READER_MAX_EDGE` | `1600` | Longest side, in pixels, of the page image sent to the model |
| `READER_NUM_CTX` | `8192` | Context size requested from the model |
| `READER_TIMEOUT_SECONDS` | `180` | Give up on one file after this long |
| `READER_MAX_FILE_MB` | `60` | Largest single file accepted |

## What it does with a file

1. Works out what the file is from its content: PDF, JPG, PNG or TIFF. Anything else is refused.
2. Turns the first pages into images. PDFs are rendered, large scans are scaled down.
3. Asks the model for a fixed set of fields, as JSON. The list of document types and departments comes
   from the portal's masters, together with each type's "How to recognise it" notes.
4. Cleans the answer:
   - The USN is checked against its known shape. Common scan slips (O for 0, I for 1, S for 5, B for 8)
     are put right where the position must be a digit or a letter.
   - Batch, program and academic year are worked out from the USN.
   - Confidence starts from the model's own figure and is capped when a rule fails: 80 after a USN repair,
     50 for a missing name or a USN of the wrong shape, 40 for an unrecognised document type. The portal
     sends anything under 88 to a person.

`POST /read` takes multipart form data with `file` and `context` and answers:

```json
{ "fields": { "type": "GC", "name": "...", "usn": "1BM20CS001", "dept": "CS", "batch": 2020, "prog": "UG", "sem": 6, "ay": "2022-23" },
  "sources": { "usn": "OCR", "batch": "From USN" }, "confidence": 93, "pages": 1, "model": "...", "ms": 4200 }
```

Errors come back as `{ "error": "..." }` with status 400 (bad request), 413 (file too large), 415 (not a
supported file type), 422 (damaged file), 502/504 (the model failed or timed out) or 503 (Ollama or the
model is not available).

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
2. **Whether notes and samples are enough.** Add "How to recognise it" notes for the document types that go
   wrong (Masters › Document types in the portal) and run it again.
3. **Whether to fine-tune.** Only if accuracy is still below what the college needs. Fine-tuning needs a few
   hundred correctly labelled scans per document type, and is done outside this service; the tuned model is
   then loaded into Ollama and named in `READER_MODEL`.

About 30 to 50 scans of each document type, covering every old and new layout and some poor ones, is
enough for steps 1 and 2.

## Limits to know about

- **No sign-in.** The service trusts whoever can reach it, so it listens on this machine only. Before it is
  opened to the network, put it behind the portal's backend, which must check who is asking.
- **Format samples are not used yet.** The portal counts them; this service uses only the written notes.
- **A batch is read while the Upload page is open.** 2,000 files at several seconds each takes hours.
  Reading in the background, so the page can be closed, belongs in the portal's backend, which does not
  exist yet.
- **Accuracy is unknown until it is measured** on the college's scans with `npm run try`.

## Working on it

```bash
npm test          # rules for cleaning the model's answer
npm run stub      # a stand-in for Ollama on port 11999 that answers every scan with the same made-up fields
```

With the stub running, start the service with `OLLAMA_URL=http://localhost:11999 READER_MODEL=stub-vision`
to exercise everything except the reading itself.
