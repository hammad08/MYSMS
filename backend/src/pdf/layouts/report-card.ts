import { incompleteResults } from '../../exams/errors';
import type { FinalResult } from '../../results/results.service';
import { Canvas, INK, LIGHT_BLUE, LIGHT_RED, PORTRAIT, QUIET, RED, baseline } from '../canvas';
import { LABELS, PdfLang, plainMarks } from '../labels';
import type { PdfTextFonts } from '../text';
import { Cell, header, pageNumbers, table } from './parts';

export interface ReportCardInput { school: string; fatherName: string; lang: PdfLang; result: FinalResult }
type Band = FinalResult['scheme']['bands'][number];

/** "A+ 90 and above, A 80 to 89, ..., F below 40." from the school's own bands. */
export function bandNote(bands: Band[]): string {
  const sorted = [...bands].sort((a, b) => Number(b.min_pct) - Number(a.min_pct));
  const top = (v: string) => plainMarks(v.replace(/\.99$/, '.00')); // 79.99 is shown as 79
  return `${sorted.map((b, i) => {
    if (i === 0) return `${b.grade} ${plainMarks(b.min_pct)} and above`;
    if (i === sorted.length - 1) return `${b.grade} below ${plainMarks(sorted[i - 1].min_pct)}`;
    return `${b.grade} ${plainMarks(b.min_pct)} to ${top(b.max_pct)}`;
  }).join(', ')}.`;
}

/** Overall grade of the three-term percentage. The API gives the percentage and pass or fail; the letter comes from the same frozen bands. */
export function gradeOf(percentage: string, outcome: 'PASS' | 'FAIL', bands: Band[]): string | null {
  if (outcome === 'FAIL') return null;
  const p = Number(percentage);
  return bands.find((b) => !b.is_fail && p >= Number(b.min_pct) && p <= Number(b.max_pct))?.grade ?? null;
}

const sum = (v: (string | null)[]) => plainMarks(v.reduce((a, x) => a + Math.round(Number(x) * 100), 0) / 100 + '');

/** Refuses an incomplete result with 422 `incomplete_results`, whatever the caller's types say. */
export function assertFinal(r: FinalResult): void {
  const bad = !r.complete || r.percentage === null || !r.outcome || r.subjects.length === 0 || r.subjects.some((s) => s.obtained === null || s.percentage === null)
    || (r.term_no === 3 && (!r.cumulative?.length || r.cumulative_percentage === null || !r.cumulative_outcome || r.cumulative.some((s) => s.obtained_total === null || s.term_obtained.some((o) => o === null))));
  if (bad) throw incompleteResults(`${r.student.name} has no complete result for term ${r.term_no}, so no report card can be made`);
}

export function layoutReportCard(fonts: PdfTextFonts, d: ReportCardInput): Canvas {
  assertFinal(d.result);
  // One page for any usual number of subjects: tighten the rows step by step, and only then run over.
  let c!: Canvas;
  for (const scale of [1, 0.85, 0.7, 0.55]) { c = draw(fonts, d, scale); if (c.pages.length === 1) break; }
  pageNumbers(c);
  return c;
}

function draw(fonts: PdfTextFonts, d: ReportCardInput, scale: number): Canvas {
  const r = d.result, L = LABELS[d.lang], t3 = r.term_no === 3, urdu = d.lang === 'ur' ? 4 : 0;
  const c = new Canvas(fonts, d.lang, PORTRAIT, t3 ? 44 : 56);
  const gap = (t3 ? 14 : 26) * scale;
  header(c, { school: d.school, title: L.reportCard, line: t3 ? L.termWithTotal : L.term(r.term_no) });
  c.y += gap;

  // who
  const facts: [string, string][] = [[L.student, r.student.name], [L.father, d.fatherName], [L.class, L.classLine(r.student.class_name, r.student.section_name)],
    [L.roll, r.student.roll_no === null ? '-' : String(r.student.roll_no)], [L.admission, r.student.admission_no], [L.session, r.session_name]];
  const half = (c.width - 32) / 2, labelW = 122;
  for (let k = 0; k < facts.length; k += 2) {
    const pair = facts.slice(k, k + 2).map(([label, value]) => ({ label, lines: c.wrap(value, 16, true, half - labelW) }));
    pair.forEach((f, side) => {
      const x = c.margin + side * (half + 32);
      c.text(f.label, x, c.y + baseline(24, 16), labelW, { size: 16, color: QUIET });
      f.lines.forEach((ln, n) => c.text(ln, x + labelW, c.y + n * 24 + baseline(24, 16), half - labelW, { size: 16, bold: true }));
    });
    c.y += Math.max(...pair.map((f) => f.lines.length)) * 24 + 6;
  }
  c.y += gap - 6;

  const opts = { size: scale < 0.7 ? 14 : 16, padX: 10, padY: (t3 ? 3 : 9) * scale, lineHeight: scale < 0.7 ? 19 : 22 + urdu };
  const verdict = (passed: boolean | null, grade: string | null): Cell => (passed ? { text: grade ?? L.pass } : { text: grade ?? L.fail, bold: true, color: RED });
  const obtained = (s: { is_absent: boolean; obtained: string | null }) => (s.is_absent ? L.absent : plainMarks(s.obtained!));
  const h2 = (text: string) => { c.text(text, c.margin, c.y + baseline(26, 20), c.width, { size: 20, bold: true }); c.y += 26 + urdu + 8 * scale; };

  if (t3) h2(L.term(3));
  table(c, [{ head: L.subject, share: 32 }, { head: L.outOf, share: 16 }, { head: L.marks, share: 16 }, { head: L.percentage, share: 20 }, { head: L.grade, share: 16 }],
    r.subjects.map((s) => [{ text: s.subject }, { text: plainMarks(s.max) }, { text: obtained(s), bold: !s.passed }, { text: `${s.percentage}%` }, verdict(s.passed, s.grade)]),
    { ...opts, total: [{ text: L.total }, { text: plainMarks(r.total_max) }, { text: plainMarks(r.total_obtained) }, { text: `${r.percentage}%` }, verdict(r.outcome === 'PASS', r.overall_grade)] });
  c.y += gap;

  let final = { outcome: r.outcome, percentage: r.percentage, grade: r.overall_grade };
  if (t3) {
    const cum = r.cumulative!;
    final = { outcome: r.cumulative_outcome!, percentage: r.cumulative_percentage!, grade: gradeOf(r.cumulative_percentage!, r.cumulative_outcome!, r.scheme.bands) };
    if (!c.fits(140)) c.newPage();
    h2(L.allTerms);
    table(c, [{ head: L.subject, share: 21 }, ...([1, 2, 3] as const).map((n) => ({ head: L.termShort(n), share: 11 })), { head: L.outOf, share: 11 }, { head: L.marks, share: 11 }, { head: L.percentage, share: 14 }, { head: L.grade, share: 10 }],
      cum.map((s) => [{ text: s.subject }, ...s.term_obtained.map((o, t) => ({ text: s.term_absent[t] ? L.absent : plainMarks(o!) })), { text: plainMarks(s.max_total!) }, { text: plainMarks(s.obtained_total!), bold: !s.passed }, { text: `${s.percentage}%` }, verdict(s.passed, s.grade)]),
      { ...opts, size: opts.size - 1, padX: 8, total: [{ text: L.total }, ...[0, 1, 2].map((t) => ({ text: sum(cum.map((s) => s.term_obtained[t])) })), { text: sum(cum.map((s) => s.max_total)) }, { text: sum(cum.map((s) => s.obtained_total)) },
        { text: `${final.percentage}%` }, verdict(final.outcome === 'PASS', final.grade)] });
    c.y += gap;
  }

  // result strip, note and signatures stay together
  const note = [L.passNote(r.scheme.pass_mark), ...(L.bandNote ? [bandNote(r.scheme.bands)] : []), ...(r.subjects.some((s) => s.is_absent) || r.term_no === 3 && r.cumulative?.some((s) => s.term_absent.includes(true)) ? [L.absentNote(L.absent)] : [])].join(' ');
  const noteLines = c.wrap(note, 14, false, c.width), noteH = 20 + urdu;
  const strip = (t3 ? 62 : 82) * Math.max(scale, 0.7), signs = 34;
  if (!c.fits(strip + gap + noteLines.length * noteH + 24 + signs)) c.newPage();
  const pass = final.outcome === 'PASS', base = c.y + baseline(strip, 28), x = c.margin + 21, w = c.width - 42;
  c.rect(c.margin, c.y, c.width, strip, pass ? LIGHT_BLUE : LIGHT_RED);
  c.text(pass ? L.pass : L.fail, x, base, w, { size: 28, bold: true, color: pass ? INK : RED });
  c.text(`${final.percentage}%`, x, base, w, { size: 28, bold: true, align: pass ? 'center' : 'end' });
  if (pass && final.grade) c.text(L.gradeLine(final.grade), x, base, w, { size: 20, bold: true, align: 'end' });
  c.y += strip + gap;
  noteLines.forEach((ln) => { c.text(ln, c.margin, c.y + baseline(noteH, 14), c.width, { size: 14, color: QUIET }); c.y += noteH; });

  const signY = c.page.h - c.margin - signs, signW = (c.width - 80) / 2;
  [L.teacher, L.principal].forEach((who, k) => {
    const sx = c.margin + k * (signW + 80);
    c.rect(sx, signY, signW, 1, INK);
    c.text(who, sx, signY + 7 + baseline(24, 16), signW, { size: 16 });
  });
  return c;
}

