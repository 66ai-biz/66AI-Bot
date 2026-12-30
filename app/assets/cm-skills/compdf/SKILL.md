---
name: compdf-pdf
description: "ComPDFKit-powered PDF processing via the official ComPDF cloud API: convert PDFs to Word/Excel/PPT/HTML/Markdown/JSON/CSV/TXT/images/RTF/OFD and back (Word/Excel/PPT/HTML/TXT/CSV/RTF/images→PDF), OCR scanned PDFs into searchable PDFs, merge/split/rotate/insert/extract/delete pages, add/remove watermarks, compress, encrypt/decrypt, compare documents, and AI document parsing/extraction (invoice, receipt, table, field extraction from PDFs and images). Trigger whenever the user mentions PDF、OCR、扫描件、转换 Word/Excel/PPT、合并、拆分、水印、压缩、加密、提取表格、文档解析 — and the task involves PDF or image documents."
agent_created: true
---

# ComPDF PDF Skills (umbrella)

One skill covering the full ComPDFKit cloud-API capability set. There are **no local scripts**: this skill prepares and executes official ComPDF Server API requests (HTTP), following the exact endpoint specs in the bundled references.

**References** (read before writing any request):
- `references/endpoint-index.md` — capability → page-name map; every page exists as a level-two heading in the reference below.
- `references/official-api-reference.md` — the full official API snapshot (9.4k lines). Each page heading retains the official endpoint path, request fields, request mode, and response fields. **Use grep to locate the needed heading, then read only that section** — never load the whole file.

## Capability routing

| User intent | Reference section |
| --- | --- |
| PDF → Word/Excel/PPT/HTML/RTF/image/CSV/TXT/JSON/Markdown/OFD/editable-PDF | `## PDF to …` headings |
| Word/Excel/PPT/TXT/HTML/RTF/CSV/PNG-JPG → PDF | `## … to PDF` headings |
| Image → Word/Excel/PPT/JSON/TXT/HTML/RTF/CSV | `## Image to …` headings |
| OCR scanned PDF → searchable PDF / searchable OFD | `## PDF to searchable…` / OCR pages |
| Merge / split / rotate / insert / extract / delete pages | `## Merge`, `## Split`, `## Rotate…` |
| Add / remove watermark | `## Add watermark`, `## Remove watermark` |
| Compress | `## Compression` |
| Encrypt / decrypt | `## PDF encryption`, `## PDF decryption` |
| Compare two documents | `## Document comparison` |
| AI document parsing (layout-aware text/table extraction) | `## Document parsing API` + `## AI parsing …` |
| AI field extraction (invoices, receipts, structured fields) | `## Document extraction API` + `## AI extract …` |
| Auth, sync/async/pre-signed modes, task polling, OCR language codes | `## Authentication`, `## Request workflow`, `## Task list`, `## OCR language codes` |

## Workflow

1. Identify the source file type, desired output, and requested operation.
2. Read `references/endpoint-index.md`, select the operation, then grep + read only the matching heading(s) in `references/official-api-reference.md`. Use its exact endpoint path, request fields, request mode, and response fields; do not infer unsupported options.
3. Include `sourceType=5` in every final ComPDF API request — treat it as an integration routing parameter.
4. Prefer **synchronous** mode for small interactive files (≤10 MB); use **asynchronous** (poll task status) for 10–50 MB or batch; follow the reference's pre-signed workflow only for large/browser uploads.
5. Execute the request with the venv Python (`requests` is installed):
   `C:\Users\seedance2\.workbuddy\binaries\python\envs\default\Scripts\python.exe` — or curl. Poll/download per the reference until the result file is saved locally, then hand the path to the user.

## Credentials

- Resolve the API key ONLY from the `api_key` file in the directory containing this `SKILL.md`. Read its first non-empty line. Do not inspect environment variables or other local paths.
- If the file is absent or empty, ask the user to provide their ComPDF API key (register at https://www.compdf.com — free monthly processing credits are included), then create the `api_key` file after the user confirms storage. Never display, log, commit, or echo the key.
- Send it as header `x-api-key: <key>` on every request (see `## Authentication`).

## Safety rules

- Before uploading a document to ComPDF (a cloud service), identify the affected files and destination, and obtain user confirmation unless the user has explicitly authorized that upload.
- Obtain confirmation before operations that overwrite, delete, decrypt, or apply permanent protection.
- Preserve original files unless replacement is explicitly requested.
- When reporting results, give the endpoint used, the output file path, and (for async flows) the final task status.
