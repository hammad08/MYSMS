# WhatsApp message templates: submission text

Status: DRAFT for owner review. Source: ARCHITECTURE-v2.md (WhatsApp section) and the approved design (WhatsApp message templates). The design file had its template wording blank, so the wording below is newly drafted; variable order and counts follow the design exactly.

**The Urdu text must be approved by a native Urdu speaker before submission.** Meta reviews and then locks approved text. Use `urdu-review-sheet.md` for sign-off. Nothing in the Urdu sections is final until that sheet is signed.

## Naming and language (verify in Meta documentation)

- Template names are lowercase letters, digits and underscores. Names here: `result_report`, `school_notice`, `school_notice_pdf`, `daily_diary`.
- The design uses one name with two languages: language code `en` and `ur`. In Meta's template system, language is a separate field of the same template name, so no suffix is needed in the name. If the Meta console or your account setup requires separate names (for example `result_report_ur`), the API must then be told the suffixed name; decide this before EX1/the sender code is finalised. Verify in Meta documentation. The code stores `template_name` and `language` separately (design: messages table), so either choice works with a config change.
- Language codes to select: English = `en` (verify whether `en_US` is preferred for your account), Urdu = `ur`.
- Category for all eight: Utility. Meta may re-classify; keep wording transactional (no offers, no promotion, no "dear valued" marketing tone).

## Rules every template follows

1. Variables are numbered `{{1}}`, `{{2}}` ... in order, with no gaps.
2. Variable values are single line: no line breaks, no tabs, no runs of 4 or more spaces. The app converts notice line breaks to spaces. (Design rule; Meta rejects such values, verify exact limits in Meta documentation.)
3. No variable at the very start or very end of the body.
4. Variables are not adjacent with no text between them.
5. Every message names the school (the platform number is shared by all schools): `{{1}}` is always the school name.
6. Sample values are required for every variable at submission and must look realistic (no "test", no placeholder words).
7. Keep body text well above the length of the variables: avoid templates that are mostly variables (Meta may reject; verify the ratio rule in Meta documentation).
8. Body limit is 1024 characters and a variable value has its own practical length limits; keep notice text (`school_notice` var 3) short and send long notices through `school_notice_pdf`. Verify limits in Meta documentation.
9. Document header: the PDF is uploaded to the media endpoint and sent by media id. At submission Meta asks for a sample document for the header (verify; upload a sample PDF with no real student data).
10. Buttons: none. Footer: optional, no variables (verify footer rules).

## Open points to settle before submission

- **Outcome value language.** Design says variable 6 is `PASS` or `FAIL`. In the Urdu template that would put English words inside Urdu text. Recommended: the server sends the Urdu words below for `ur` messages. Decision needed from the owner/developer.
- **Term value language.** Design example is `Term 1`. For `ur` the server should send `ٹرم 1` (or the school's choice). Decision needed.
- **Class and section values** come from school data (for example `Class 5`/`5`, `A`). Decide whether var 4 is just the class name (`5`) or `Class 5`; the body text below assumes the value is the name only (`5`, `A`) and the body adds the word "Class".
- **Percentage value** includes the percent sign, e.g. `78.50%`.
- **Footer / STOP:** the design handles a STOP reply as opt-out. The footer below tells parents how. Keep or remove as the owner prefers.

---

## 1. result_report (utility, header: document)

Variables: 1 school, 2 term, 3 student, 4 class, 5 section, 6 outcome, 7 percentage.

### 1a. result_report, en

Header: Document (sample: a blank sample result PDF).

Body:
```
Dear Parent, this is {{1}}. The {{2}} result of {{3}} (Class {{4}}, Section {{5}}) is ready. Result: {{6}}. Overall percentage: {{7}}. The detailed result report is attached as a PDF. Thank you.
```
Footer: `Reply STOP to stop these messages.`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | Green Valley Public School |
| {{2}} | Term | Term 1 |
| {{3}} | Student name | Ayesha Khan |
| {{4}} | Class | 5 |
| {{5}} | Section | A |
| {{6}} | Outcome | PASS |
| {{7}} | Overall percentage | 78.50% |

### 1b. result_report, ur (NATIVE SPEAKER MUST APPROVE)

Header: Document (same sample PDF).

Body (variables kept in numeric order):
```
محترم والدین، یہ {{1}} کی طرف سے پیغام ہے۔ {{2}} کا نتیجہ، طالب علم: {{3}}، جماعت: {{4}}، سیکشن: {{5}}، نتیجہ: {{6}}، مجموعی فیصد: {{7}}۔ تفصیلی نتیجہ رپورٹ پی ڈی ایف کی صورت میں منسلک ہے۔ شکریہ۔
```

If Meta's rules turn out to require nothing about order (verify in Meta documentation), the reviewer may still reword, but the server fills values by number, so the design order 1 to 7 must stay.

Footer: `پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | گرین ویلی پبلک اسکول |
| {{2}} | Term | ٹرم 1 |
| {{3}} | Student name | عائشہ خان |
| {{4}} | Class | 5 |
| {{5}} | Section | A |
| {{6}} | Outcome | کامیاب |
| {{7}} | Overall percentage | 78.50% |

Note: the percentage in an Urdu sentence mixes digits and a percent sign; confirm it displays in the right order on a phone (right-to-left rendering of "78.50%" can flip). Check this in the first test send.

---

## 2. school_notice (utility, header: none)

Variables: 1 school, 2 notice title, 3 notice text on one line.

### 2a. school_notice, en

Header: none.

Body:
```
Dear Parent, this is a notice from {{1}}.

Title: {{2}}

{{3}}

For any questions, please contact the school office. Thank you.
```
Footer: `Reply STOP to stop these messages.`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | Green Valley Public School |
| {{2}} | Notice title | Parent-teacher meeting |
| {{3}} | Notice text, one line | A parent-teacher meeting will be held on Saturday 10 January 2027 at 10:00 am in the school hall. Please attend with your child's diary. |

(Blank lines are in the template body, which is allowed; they are not inside variables. Verify that Meta accepts paragraph breaks in the body.)

### 2b. school_notice, ur (NATIVE SPEAKER MUST APPROVE)

Header: none.

Body:
```
محترم والدین، یہ {{1}} کی طرف سے اطلاع ہے۔

عنوان: {{2}}

{{3}}

کسی بھی سوال کے لیے براہ کرم اسکول کے دفتر سے رابطہ کریں۔ شکریہ۔
```
Footer: `پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | گرین ویلی پبلک اسکول |
| {{2}} | Notice title | والدین اور اساتذہ کی ملاقات |
| {{3}} | Notice text | والدین اور اساتذہ کی ملاقات ہفتہ 10 جنوری 2027 کو صبح 10 بجے اسکول ہال میں ہوگی۔ براہ کرم اپنے بچے کی ڈائری کے ساتھ تشریف لائیں۔ |

---

## 3. school_notice_pdf (utility, header: document)

Variables: 1 school, 2 notice title. Used for long notices; the notice is the PDF.

### 3a. school_notice_pdf, en

Header: Document (sample: blank sample notice PDF).

Body:
```
Dear Parent, {{1}} has issued a notice titled {{2}}. Please read the attached PDF for the full details. Thank you.
```
Footer: `Reply STOP to stop these messages.`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | Green Valley Public School |
| {{2}} | Notice title | Annual sports day arrangements |

### 3b. school_notice_pdf, ur (NATIVE SPEAKER MUST APPROVE)

Header: Document.

Body:
```
محترم والدین، {{1}} نے ایک اطلاع جاری کی ہے جس کا عنوان {{2}} ہے۔ مکمل تفصیل کے لیے منسلک پی ڈی ایف ملاحظہ کریں۔ شکریہ۔
```
Footer: `پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | گرین ویلی پبلک اسکول |
| {{2}} | Notice title | سالانہ کھیلوں کے دن کے انتظامات |

---

## 4. daily_diary (utility, header: document)

Variables: 1 school, 2 student, 3 class, 4 section, 5 date.

### 4a. daily_diary, en

Header: Document (sample: blank sample diary PDF).

Body:
```
Dear Parent, here is the daily diary from {{1}} for {{2}} (Class {{3}}, Section {{4}}) dated {{5}}. Today's homework and assignments are in the attached PDF. Please go through it with your child. Thank you.
```
Footer: `Reply STOP to stop these messages.`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | Green Valley Public School |
| {{2}} | Student name | Ayesha Khan |
| {{3}} | Class | 5 |
| {{4}} | Section | A |
| {{5}} | Date | 12 January 2027 |

### 4b. daily_diary, ur (NATIVE SPEAKER MUST APPROVE)

Header: Document.

Body:
```
محترم والدین، یہ {{1}} کی طرف سے {{2}} (جماعت {{3}}، سیکشن {{4}}) کی {{5}} کی روزانہ ڈائری ہے۔ آج کا ہوم ورک اور اسائنمنٹس منسلک پی ڈی ایف میں موجود ہیں۔ براہ کرم اپنے بچے کے ساتھ اسے دیکھ لیں۔ شکریہ۔
```
Footer: `پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔`
Buttons: none.

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | School name | گرین ویلی پبلک اسکول |
| {{2}} | Student name | عائشہ خان |
| {{3}} | Class | 5 |
| {{4}} | Section | A |
| {{5}} | Date | 12 جنوری 2027 |

---

## Pre-submission self-check (all eight)

- [ ] Lowercase name, correct language code selected, category Utility.
- [ ] Every variable has a realistic sample; no sample contains a line break, tab or 4+ spaces.
- [ ] No body starts or ends with a variable (all end with "Thank you." / "شکریہ۔").
- [ ] School name is variable 1 (or the opening text names the sender) in every template.
- [ ] No promotional wording.
- [ ] Sample PDFs contain no real student data.
- [ ] Urdu approved on the review sheet; approved text pasted exactly (Meta locks it after approval).
