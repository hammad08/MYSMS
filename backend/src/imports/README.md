# Students from an Excel file (task ST2)

Table `import_jobs` (migration `0015_import_jobs.sql`). Admin only. The app: download the template, upload it filled, show the preview, then import.

- `GET /students/import-template`: the `.xlsx` to fill, with lists of the school's own classes and sections. Every cell is text, so Excel keeps the zero of `0300...` and does not swap day and month.
- `POST /students/import/preview` (multipart, `file`, 5 MB and 3000 students at most): adds nobody. Gives every problem with its Excel row and column, the students the school already has (`existing`), and `import_job_id`. A file whose columns are not understood is refused as a whole (422), also for an unknown column, because a mistyped "WhatsApp Permission" would lose every answer.
- `POST /students/import/commit`: one transaction, all of it or nothing. Everything is checked again; if a row no longer gives what the preview showed, 409 and nothing is imported. `on_existing`: `skip` or `update` (an empty cell never clears anything). `only_valid_rows: false` refuses (422) when the preview had any error. Sending it again after success gives the same answer.
- `GET /students/import/jobs/{id}` and `.../errors.csv`.

## Rules, the same as adding a student by hand
- Classes are those of the current session. The class may be written "5" or "Class 5".
- Same name, date of birth and father's CNIC = the same student: `existing` when the row has no admission number or that student's own, otherwise the error `student_exists`.
- An admission number the school already has means that student only when two of name, date of birth and CNIC also match. Otherwise `number_taken`, so a typing mistake cannot overwrite another child. Numbers of removed students stay reserved.
- Permission for WhatsApp is "Yes" only when written; empty means no. A number that replied STOP cannot get "Yes" (`opted_out`).
- No student can be added by hand while an import is being written (`StudentsService.lockForImport`).

The app does the same by itself without internet. Whoever changes a rule updates `openapi/import-cases.json` (`UPDATE_CASES=1 npx jest imports.cases`) and the app.

## Privacy
Between preview and import the rows are stored encrypted (`rows_enc`), and deleted by the import or, after 24 hours, by the school's next preview. Error texts never repeat a CNIC or phone number, also when it is in the wrong column: a text with 7 or more digits is not repeated. The file itself is not stored.

`xlsx-reader.ts` is our own small reader: it limits how far a file may unpack and how much text and how many rows it takes (reading blocks the server for everybody), and reports an unreadable cell by row instead of refusing the file.
