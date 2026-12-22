import { incompleteResults, TermNo } from '../../exams/errors';
import type { StudentResultView } from '../../results/results.service';
import { Canvas, LANDSCAPE, PORTRAIT, QUIET, baseline } from '../canvas';
import { LABELS, PdfLang, plainMarks } from '../labels';
import { isolate, PdfTextFonts } from '../text';
import { Cell, header, pageNumbers, table } from './parts';

export interface ClassSheetInput { school: string; lang: PdfLang; className: string; sectionName: string; session: string; term: TermNo; students: StudentResultView[]; /** Three-term letter grade per student id (Term 3). */ cumulativeGrades?: Map<string, string | null> }

/** One row per student in roll order. Term 3 adds the three-term total. Refuses to print while any student is incomplete. */
export function layoutClassSheet(fonts: PdfTextFonts, d: ClassSheetInput): Canvas {
  const incomplete = d.students.filter((s) => !s.complete);
  if (!d.students.length || incomplete.length) {
    throw incompleteResults(d.students.length ? `${incomplete.length} of ${d.students.length} students have marks missing, so the class sheet cannot be made` : 'This section has no students, so there is no class sheet',
      incomplete.flatMap((s) => s.missing_subjects.map((m) => ({ enrollment_id: '', student_id: s.student.id, student_name: s.student.name, class_subject_id: '', subject_name: m }))));
  }
  const L = LABELS[d.lang], subjects = d.students[0].subjects, t3 = d.term === 3;
  const c = new Canvas(fonts, d.lang, t3 || subjects.length > 7 ? LANDSCAPE : PORTRAIT, 44, 34);
  const maxes = new Set(subjects.map((s) => s.max)), same = maxes.size === 1;
  header(c, { school: d.school, title: L.classSheet, line: `${L.sheetLine(`${d.className}-${d.sectionName}`, L.term(d.term), d.session)}${same ? ` ${L.everyOutOf(plainMarks(subjects[0].max))}` : ''}` });
  c.y += 14;

  const verdict = (passed: boolean, grade: string | null): Cell => ({ text: passed ? grade ?? L.pass : L.fail, bold: !passed });
  const rows = d.students.map((s): Cell[] => [
    { text: s.student.roll_no === null ? s.student.name : `${s.student.roll_no}. ${isolate(s.student.name)}` },
    ...s.subjects.map((x) => ({ text: x.is_absent ? L.absent : plainMarks(x.obtained!), bold: !x.passed })),
    { text: plainMarks(s.total_obtained) }, { text: `${s.percentage}%` }, verdict(s.outcome === 'PASS', s.overall_grade),
    ...(t3 ? [{ text: plainMarks(s.cumulative!.reduce((a, x) => a + Math.round(Number(x.obtained_total) * 100), 0) / 100 + '') }, { text: `${s.cumulative_percentage}%` }, verdict(s.cumulative_outcome === 'PASS', d.cumulativeGrades?.get(s.student.id) ?? null)] : []),
  ]);
  table(c, [{ head: L.name, share: 22 }, ...subjects.map((s) => ({ head: same ? s.subject : `${s.subject} (${plainMarks(s.max)})`, share: 9 })),
    { head: L.total, share: 7 }, { head: L.percentage, share: 11 }, { head: L.result, share: 7 },
    ...(t3 ? [{ head: L.allTermsTotal, share: 8 }, { head: L.allTermsPercentage, share: 10 }, { head: L.allTermsResult, share: 8 }] : [])],
  rows, { size: 13, padX: subjects.length > 10 ? 4 : 6, padY: 3, lineHeight: d.lang === 'ur' ? 21 : 20 });

  const passed = d.students.filter((s) => (t3 ? s.cumulative_outcome : s.outcome) === 'PASS').length;
  const foot = `${L.sheetFooter(passed, d.students.length - passed)}${d.students.some((s) => s.subjects.some((x) => x.is_absent)) ? ` ${L.absentNote(L.absent)}` : ''}`;
  c.text(foot, c.margin, c.bottom + 10 + baseline(20, 14), c.width - 90, { size: 14, color: QUIET });
  pageNumbers(c);
  return c;
}
