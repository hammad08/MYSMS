import { afterClass } from '../common/class-name';
import { Lang } from './templates.registry';

/**
 * Language-aware variable values. EVERYTHING that differs between the English and Urdu message values lives in this file,
 * so a wording change (for example the Urdu word for pass) is a one-line edit here and nowhere else.
 */
const TERM_WORD: Record<Lang, string> = { en: 'Term', ur: 'ٹرم' };
const OUTCOME_WORD: Record<Lang, { PASS: string; FAIL: string }> = {
  en: { PASS: 'PASS', FAIL: 'FAIL' },
  ur: { PASS: 'کامیاب', FAIL: 'ناکام' },
};

export type Outcome = 'PASS' | 'FAIL';

/** `Term 1` / `ٹرم 1`. */
export function termLabel(term: 1 | 2 | 3, lang: Lang): string {
  return `${TERM_WORD[lang]} ${term}`;
}

/** `PASS` / `کامیاب`, `FAIL` / `ناکام`. */
export function outcomeLabel(outcome: Outcome, lang: Lang): string {
  return OUTCOME_WORD[lang][outcome];
}

/** One line only: line breaks and tabs become a space, runs of spaces shrink to one, ends are trimmed. */
export function singleLine(value: string | number | null | undefined): string {
  return String(value ?? '').replace(/[\r\n\t\u2028\u2029\v\f]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

/** `78.5` or `78.50%` -> `78.50%`. */
export function percentLabel(value: string | number): string {
  const s = singleLine(value).replace(/%$/, '');
  const n = Number(s);
  return `${Number.isFinite(n) ? n.toFixed(2) : s}%`;
}

const req = (name: string, v: string | number | null | undefined): string => {
  const s = singleLine(v);
  if (!s) throw new Error(`variable ${name} is empty`);
  return s;
};

/** result_report: school, term, student, class, section, outcome, percentage. */
export function resultVariables(a: {
  school: string; term: 1 | 2 | 3; student: string; className: string; section: string; outcome: Outcome; percentage: string | number; language: Lang;
}): string[] {
  return [req('school', a.school), termLabel(a.term, a.language), req('student', a.student), req('class', afterClass(a.className)),
    req('section', a.section), outcomeLabel(a.outcome, a.language), percentLabel(a.percentage)];
}

/** school_notice: school, title, text (line breaks become spaces). */
export function noticeVariables(a: { school: string; title: string; text: string }): string[] {
  return [req('school', a.school), req('title', a.title), req('text', a.text)];
}

/** school_notice_pdf: school, title. */
export function noticePdfVariables(a: { school: string; title: string }): string[] {
  return [req('school', a.school), req('title', a.title)];
}

/** daily_diary: school, student, class, section, date (already formatted for the language by the caller). */
export function diaryVariables(a: { school: string; student: string; className: string; section: string; date: string }): string[] {
  return [req('school', a.school), req('student', a.student), req('class', afterClass(a.className)), req('section', a.section), req('date', a.date)];
}
