# Printed pages (task PD1)

PDFs with pdf-lib: Helvetica for Latin text, Noto Naskh Arabic (SIL OFL) for Urdu. The look follows the approved print mockups. One layout serves both languages; an Urdu page is mirrored.

| Page | Method | Notes |
|---|---|---|
| Report card | `loadReportCard` then `reportCard` | One child. Term 3 adds all three terms. 422 `incomplete_results` while a mark is missing |
| Class sheet | `loadClassSheet` then `classSheet` | Roll order. Refused while any student is incomplete |
| Diary | `diary` | One file per section, names no student, so one stored file serves every parent of the section |
| Notice | `notice` | No mockup exists; same head as the diary |

Routes (admin only, made on request, not stored): `GET /results/student/{id}/pdf` and `GET /results/section/{id}/pdf`, `?term=1..3&lang=en|ur`. Without `lang` the school's default language is used.

## Sending (SN1, SN3)
```ts
const data = await tx.run((db) => pdf.loadReportCard(db, studentId, term, { schoolId, lang })); // lang = the parent's language
const ref = await files.store(schoolId, 'result', await pdf.reportCard(data));                   // PdfFilesService
// EnqueueService item: media: { ref, filename: 'Report card.pdf' }
```
Load inside the transaction, draw outside it. The WhatsApp worker reads files through `MediaLoaderRegistry`; a path only opens for its own school. A message retried after the file was purged fails with `MEDIA_ERROR`: make the PDF again and give the message the new `ref`.

## Storage and clean-up
- Private Supabase bucket `SUPABASE_PDF_BUCKET` (default `school-pdfs`), reached with the service key only. Tests use `MemoryPdfStorage`. Not yet run against a real Supabase project.
- Paths are `<UTC day>/<school>/<kind>/<random>.pdf`. `PdfPurgeService` runs at start-up and hourly and deletes whole days, so a file lives 7 to 8 days. `PDF_PURGE=off` stops it.

## Text
`text/` is ported from v1 with two fixes that changed how Urdu names looked: dots are placed with the font's GPOS table, and the shared font face is never used to list glyphs (that broke letter joining in every later document). All fixed words are in `labels.ts`; the Urdu wording beyond the mockups still needs a reader's review.
