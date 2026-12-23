import type { TermNo } from '../exams/errors';
import { afterClass as cl } from '../common/class-name';
import { isolate as i } from './text';

export type PdfLang = 'en' | 'ur';

/** Every fixed word on a printed page, in both languages. A wording change is made here and nowhere else. */
export interface Labels {
  reportCard: string; classSheet: string; diary: string; notice: string;
  term(n: TermNo): string; termWithTotal: string; allTerms: string; termShort(n: TermNo): string;
  student: string; father: string; class: string; roll: string; admission: string; session: string;
  classLine(className: string, section: string): string;
  subject: string; outOf: string; marks: string; percentage: string; grade: string; total: string; name: string; result: string;
  allTermsTotal: string; allTermsPercentage: string; allTermsResult: string;
  pass: string; fail: string; absent: string; gradeLine(g: string): string;
  passNote(mark: number): string; bandNote: boolean; absentNote(abs: string): string;
  teacher: string; principal: string;
  sheetLine(cls: string, term: string, session: string): string; everyOutOf(max: string): string;
  sheetFooter(passed: number, failed: number): string;
  diaryLine(section: string, date: string): string; handIn(date: string): string;
  /** Student cards. */ cardClass(className: string, section: string): string; rollShort: string;
  page(n: number, of: number): string;
}

const EN_TERM = (n: TermNo) => `Term ${n}`;
const UR_TERMS: Record<TermNo, string> = { 1: 'پہلی ٹرم', 2: 'دوسری ٹرم', 3: 'تیسری ٹرم' };

export const LABELS: Record<PdfLang, Labels> = {
  en: {
    reportCard: 'Report card', classSheet: 'Class result sheet', diary: 'Daily diary', notice: 'School notice',
    term: EN_TERM, termWithTotal: 'Term 3, with the total of all three terms', allTerms: 'All three terms', termShort: EN_TERM,
    student: 'Student', father: 'Father', class: 'Class', roll: 'Roll number', admission: 'Admission no.', session: 'Session',
    classLine: (c, s) => `${c}, Section ${s}`,
    subject: 'Subject', outOf: 'Out of', marks: 'Marks', percentage: 'Percentage', grade: 'Grade', total: 'Total', name: 'Name', result: 'Result',
    allTermsTotal: 'All terms', allTermsPercentage: 'All terms %', allTermsResult: 'All terms result',
    pass: 'PASS', fail: 'FAIL', absent: 'ABS', gradeLine: (g) => `Grade ${g}`,
    passNote: (m) => `Pass mark is ${m}% in every subject.`, bandNote: true, absentNote: (a) => `${a} means absent and counts as 0.`,
    teacher: 'Class teacher', principal: 'Principal',
    sheetLine: (c, t, s) => `Class ${cl(c)}, ${t}, session ${s}.`, everyOutOf: (m) => `Every subject is out of ${m}.`,
    sheetFooter: (p, f) => `${p} passed, ${f} failed. Marks below the pass mark are in bold.`,
    diaryLine: (s, d) => `Class ${cl(s)}, ${d}`, handIn: (d) => `Hand in ${d}`,
    cardClass: (c, s) => `Class ${cl(c)}-${s}`, rollShort: 'Roll',
    page: (n, of) => `Page ${n} of ${of}`,
  },
  ur: {
    reportCard: 'رزلٹ کارڈ', classSheet: 'جماعت کا رزلٹ', diary: 'روزانہ ڈائری', notice: 'سکول نوٹس',
    term: (n) => UR_TERMS[n], termWithTotal: 'تیسری ٹرم، تینوں ٹرموں کے مجموعے کے ساتھ', allTerms: 'تینوں ٹرمیں', termShort: (n) => `ٹرم ${n}`,
    student: 'طالب علم', father: 'والد', class: 'جماعت', roll: 'رول نمبر', admission: 'داخلہ نمبر', session: 'سیشن',
    classLine: (c, s) => `${i(c)}، سیکشن ${i(s)}`,
    subject: 'مضمون', outOf: 'کل نمبر', marks: 'حاصل کردہ', percentage: 'فیصد', grade: 'گریڈ', total: 'میزان', name: 'نام', result: 'نتیجہ',
    allTermsTotal: 'تینوں ٹرمیں', allTermsPercentage: 'مجموعی فیصد', allTermsResult: 'مجموعی نتیجہ',
    pass: 'پاس', fail: 'فیل', absent: 'غیر حاضر', gradeLine: (g) => `گریڈ ${i(g)}`,
    passNote: (m) => `ہر مضمون میں پاس ہونے کے لیے ${m} فیصد نمبر ضروری ہیں۔`, bandNote: false, absentNote: () => 'غیر حاضری کے نمبر 0 شمار ہوتے ہیں۔',
    teacher: 'کلاس ٹیچر', principal: 'پرنسپل',
    sheetLine: (c, t, s) => `جماعت ${i(cl(c))}، ${t}، سیشن ${i(s)}۔`, everyOutOf: (m) => `ہر مضمون کے کل نمبر ${m} ہیں۔`,
    sheetFooter: (p, f) => `${p} پاس، ${f} فیل۔ پاس مارک سے کم نمبر موٹے لکھے گئے ہیں۔`,
    diaryLine: (s, d) => `جماعت ${i(cl(s))}، ${d}`, handIn: (d) => `جمع کروانے کی تاریخ: ${d}`,
    cardClass: (c, s) => `جماعت ${i(`${cl(c)}-${s}`)}`, rollShort: 'رول نمبر',
    page: (n, of) => `صفحہ ${n} از ${of}`,
  },
};

const DAYS: Record<PdfLang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ur: ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'],
};
const MONTHS: Record<PdfLang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ur: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
};

/** A calendar date (YYYY-MM-DD, no time zone) as "Monday, 21 December 2026"; the year is left out when `withYear` is false. */
export function longDate(date: string, lang: PdfLang, withYear = true): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  if (!m || !d || d.getUTCDate() !== +m[3]) throw new Error(`not a calendar date: ${date}`);
  return `${DAYS[lang][d.getUTCDay()]}${lang === 'ur' ? '،' : ','} ${+m[3]} ${MONTHS[lang][+m[2] - 1]}${withYear ? ` ${m[1]}` : ''}`;
}

/** "44.00" -> "44", "44.50" -> "44.5". Marks only: percentages keep their two decimals. */
export const plainMarks = (v: string): string => (v.includes('.') ? v.replace(/\.?0+$/, '') : v);
