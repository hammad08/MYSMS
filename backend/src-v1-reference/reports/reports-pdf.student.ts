import { A4, C, Cell, Col, DocModel, PageBuilder, Row, drawTable } from './reports-pdf.model';
import type { TextMetrics } from './reports-pdf.fonts';

/** Subset of ResultsService.studentResult() that the card needs. All numbers are pre-computed strings. */
export interface StudentCardData {
  student: { admission_no: string; full_name: string; roll_no?: string | null };
  term: { number: number; name: string };
  class_name: string;
  section_name: string;
  subjects: { subject_id: string; subject_name?: string; max_marks: string; display: string | null; percentage: string | null; grade: string | null; is_fail: boolean | null }[];
  total_obtained: string; total_max: string; percentage: string | null; grade: string | null; remark: string | null; is_pass: boolean | null;
  cumulative?: { method: 'sum' | 'weighted'; t1_obtained: string | null; t2_obtained: string | null; t3_obtained: string | null; cumulative_obtained: string | null; cumulative_max: string | null; cumulative_percentage: string | null; cumulative_grade: string | null } | null;
}
export interface StudentCardContext { schoolName: string; sessionName: string }

const dash = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? '-' : v);
const passText = (f: boolean | null) => (f === null ? '-' : f ? 'Fail' : 'Pass');

export function layoutStudentCard(m: TextMetrics, d: StudentCardData, ctx: StudentCardContext): DocModel {
  const b = new PageBuilder(m, A4, 36, `${ctx.schoolName} - Result report card`, (pb) => {
    const lines = pb.wrap(`${d.student.full_name} (${d.student.admission_no}) - ${d.term.name} result (continued)`, 8.5, false, pb.contentW);
    lines.forEach((ln, i) => pb.text(ln, pb.margin, pb.y - 9 - i * 10.5, { size: 8.5, color: C.muted }));
    pb.y -= 12 + lines.length * 10.5;
  });
  const W = b.contentW, L = b.margin;

  // school name: one line at the largest size that fits, otherwise wrapped at the smallest size
  const school = b.fit(ctx.schoolName, true, W, [20, 18, 16, 14, 12]);
  school.lines.forEach((ln) => { b.text(ln, L, b.y - school.size, { size: school.size, bold: true, color: C.head, align: 'center', w: W }); b.y -= school.size * 1.25; });
  b.y -= 2;
  b.text(`RESULT REPORT CARD - ${d.term.name.toUpperCase()}`, L, b.y - 11, { size: 11, bold: true, align: 'center', w: W });
  b.y -= 17;
  b.line(L, b.y, L + W, b.y, C.head, 1.2);
  b.y -= 10;

  // student details: two label/value columns, values wrap
  const colW = W / 2, labelW = 78;
  const kv = (label: string, value: string, x: number, y: number): number => {
    b.text(label, x, y - 9, { size: 9, color: C.muted });
    const lines = b.wrap(value, 10, true, colW - labelW - 8);
    lines.forEach((ln, i) => b.text(ln, x + labelW, y - 9 - i * 12, { size: 10, bold: true, w: colW - labelW - 8 }));
    return Math.max(1, lines.length) * 12 + 4;
  };
  const pairs: [string, string][][] = [
    [['Student name', d.student.full_name], ['Admission no.', d.student.admission_no]],
    [['Class - section', `${d.class_name} - ${d.section_name}`], ['Session', ctx.sessionName]],
    [['Examination', d.term.name], ['Roll no.', dash(d.student.roll_no)]],
  ];
  for (const [left, right] of pairs) {
    const h = Math.max(kv(left[0], left[1], L, b.y), kv(right[0], right[1], L + colW, b.y));
    b.y -= h;
  }
  b.y -= 6;

  // subject table
  const cols: Col[] = [
    { header: 'Subject', align: 'left', flex: 5 }, { header: 'Max marks', align: 'right', flex: 1 }, { header: 'Obtained', align: 'right', flex: 1 },
    { header: 'Percentage', align: 'right', flex: 1 }, { header: 'Grade', align: 'center', flex: 1 }, { header: 'Result', align: 'center', flex: 1 },
  ];
  const rows: Row[] = d.subjects.map((s) => ({
    cells: [
      { text: s.subject_name ?? '' }, { text: s.max_marks }, { text: dash(s.display), bold: s.display === 'ABS', color: s.is_fail ? C.fail : undefined },
      { text: s.percentage === null ? '-' : `${s.percentage}%` }, { text: dash(s.grade) },
      { text: passText(s.is_fail), color: s.is_fail ? C.fail : C.pass },
    ],
  }));
  rows.push({
    fill: C.total,
    cells: [
      { text: 'Total', bold: true }, { text: d.total_max, bold: true }, { text: d.total_obtained, bold: true },
      { text: d.percentage === null ? '-' : `${d.percentage}%`, bold: true }, { text: dash(d.grade), bold: true },
      { text: d.is_pass === null ? '-' : d.is_pass ? 'Pass' : 'Fail', bold: true, color: d.is_pass ? C.pass : C.fail },
    ],
  });
  drawTable(b, cols, rows, { sizes: [10, 9.5, 9, 8.5, 8] });
  b.y -= 12;

  // overall summary
  const remarkLines = b.wrap(dash(d.remark), 10, true, W - 350 - 10);
  const boxH = Math.max(46, 28 + remarkLines.length * 12 + 8);
  b.ensure(boxH + 8);
  b.rect(L, b.y - boxH, W, boxH, { stroke: C.head, lw: 1 });
  const stat = (label: string, value: string, x: number, color = C.ink) => {
    b.text(label, x, b.y - 15, { size: 8, color: C.muted });
    b.text(value, x, b.y - 32, { size: 13, bold: true, color });
  };
  stat('Overall percentage', d.percentage === null ? '-' : `${d.percentage}%`, L + 10);
  stat('Overall grade', dash(d.grade), L + 130);
  stat('Result', d.is_pass === null ? '-' : d.is_pass ? 'PASS' : 'FAIL', L + 220, d.is_pass ? C.pass : C.fail);
  b.text('Remarks', L + 350, b.y - 15, { size: 8, color: C.muted });
  remarkLines.forEach((ln, i) => b.text(ln, L + 350, b.y - 28 - i * 12, { size: 10, bold: true }));
  b.y -= boxH + 14;

  // Term 3: cumulative block
  if (d.term.number === 3 && d.cumulative) {
    const c = d.cumulative;
    b.ensure(60);
    b.text('CUMULATIVE RESULT (TERMS 1 - 3)', L, b.y - 10, { size: 10, bold: true, color: C.head });
    b.y -= 16;
    const ccols: Col[] = ['Term 1 obtained', 'Term 2 obtained', 'Term 3 obtained', 'Cumulative obtained', 'Cumulative max', 'Cumulative percentage', 'Cumulative grade']
      .map((h) => ({ header: h, align: 'center' as const, flex: 1 }));
    const cell = (t: string | null | undefined, extra: Partial<Cell> = {}): Cell => ({ text: dash(t), ...extra });
    drawTable(b, ccols, [{ cells: [
      cell(c.t1_obtained), cell(c.t2_obtained), cell(c.t3_obtained), cell(c.cumulative_obtained, { bold: true }), cell(c.cumulative_max, { bold: true }),
      cell(c.cumulative_percentage === null ? null : `${c.cumulative_percentage}%`, { bold: true }), cell(c.cumulative_grade, { bold: true }),
    ] }], { sizes: [10, 9, 8.5, 8] });
    if (c.method === 'weighted') {
      b.y -= 4;
      b.text('Weighted method: cumulative obtained is the weighted score out of 100.', L, b.y - 8, { size: 8, color: C.muted });
      b.y -= 12;
    }
    b.y -= 10;
  }

  // signatures, only if there is room (never forces a new page)
  if (b.y - 60 > b.bottom) {
    const sy = b.bottom + 30;
    for (const [i, label] of ['Class teacher', 'Parent / guardian', 'Principal'].entries()) {
      const x = L + (i * W) / 3 + 10;
      b.line(x, sy, x + W / 3 - 40, sy, C.muted, 0.6);
      b.text(label, x, sy - 11, { size: 8, color: C.muted });
    }
  }
  return b.finish(`Result report card - ${d.student.admission_no} - ${d.term.name}`);
}
