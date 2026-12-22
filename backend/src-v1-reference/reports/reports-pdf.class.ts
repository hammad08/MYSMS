import { A4_LANDSCAPE, C, Cell, Col, DocModel, PageBuilder, Row, drawTable } from './reports-pdf.model';
import type { TextMetrics } from './reports-pdf.fonts';

/** Subset of ResultsService.classResult() that the sheet needs. */
export interface ClassSheetRow {
  student: { admission_no: string; full_name: string; roll_no?: string | null };
  class_name: string;
  section_name: string;
  subjects: { subject_id: string; subject_name?: string; max_marks: string; display: string | null; is_fail: boolean | null }[];
  total_obtained: string; total_max: string; percentage: string | null; grade: string | null; is_pass: boolean | null; rank: number | null;
  cumulative?: { t1_obtained: string | null; t2_obtained: string | null; t3_obtained: string | null; cumulative_obtained: string | null; cumulative_max: string | null; cumulative_percentage: string | null; cumulative_grade: string | null; is_complete: boolean; incomplete_terms: number[] } | null;
  is_complete: boolean;
  missing_subjects: { subject_id: string; subject_name?: string }[];
}
export interface ClassSheetData { term: { number: number; name: string }; subjects: { id: string; name?: string }[]; rows: ClassSheetRow[] }
export interface ClassSheetContext { schoolName: string; sessionName: string }

const dash = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? '-' : v);
const pct = (v: string | null) => (v === null ? '-' : `${v}%`);

/** A student is ranked only when the term (and, for Term 3, the cumulative result) is complete. */
export const isRowComplete = (r: ClassSheetRow, termNumber: number) => r.is_complete && (termNumber !== 3 || !!r.cumulative?.is_complete);

export function missingReason(r: ClassSheetRow, termNumber: number): string {
  const parts: string[] = [];
  if (r.missing_subjects.length) parts.push(`${termNumber === 3 ? 'Term 3: ' : ''}${r.missing_subjects.map((s) => s.subject_name ?? s.subject_id).join(', ')}`);
  else if (!r.is_complete) parts.push(`${termNumber === 3 ? 'Term 3: ' : ''}no exam subjects configured`);
  if (termNumber === 3 && r.cumulative) for (const t of r.cumulative.incomplete_terms) if (t !== 3) parts.push(`Term ${t} result incomplete`);
  return parts.join('; ') || 'Result not available';
}

export function layoutClassSheet(m: TextMetrics, d: ClassSheetData, ctx: ClassSheetContext): DocModel {
  const t3 = d.term.number === 3;
  const className = d.rows[0]?.class_name ?? '-';
  const sections = [...new Set(d.rows.map((r) => r.section_name))].sort();
  const multiSection = sections.length > 1;
  const b = new PageBuilder(m, A4_LANDSCAPE, 24, `${ctx.schoolName} - Class result sheet`, (pb) => {
    pb.text(`${className} - ${d.term.name} result sheet (continued)`, pb.margin, pb.y - 9, { size: 8.5, color: C.muted });
    pb.y -= 18;
  });
  const W = b.contentW, L = b.margin;

  const school = b.fit(ctx.schoolName, true, W, [18, 16, 14, 12]);
  school.lines.forEach((ln) => { b.text(ln, L, b.y - school.size, { size: school.size, bold: true, color: C.head, align: 'center', w: W }); b.y -= school.size * 1.25; });
  b.y -= 1;
  b.text(`CLASS RESULT SHEET - ${d.term.name.toUpperCase()}`, L, b.y - 10, { size: 10.5, bold: true, align: 'center', w: W });
  b.y -= 16;
  const complete = d.rows.filter((r) => isRowComplete(r, d.term.number));
  const incomplete = d.rows.filter((r) => !isRowComplete(r, d.term.number));
  const info = `Class: ${className}    Section: ${sections.length ? sections.join(', ') : '-'}    Session: ${ctx.sessionName}    Students: ${d.rows.length}    Ranked: ${complete.length}    Incomplete: ${incomplete.length}`;
  b.wrap(info, 9, false, W).forEach((ln) => { b.text(ln, L, b.y - 9, { size: 9, color: C.muted, align: 'center', w: W }); b.y -= 12; });
  b.line(L, b.y - 2, L + W, b.y - 2, C.head, 1.2);
  b.y -= 8;

  // ---- ranked table ----
  const subjMax = (id: string) => complete.concat(incomplete).map((r) => r.subjects.find((s) => s.subject_id === id)?.max_marks).find((v) => v !== undefined) ?? '';
  const totalMax = complete[0]?.total_max;
  const cols: Col[] = [
    { header: 'Rank', align: 'center', flex: 0 }, { header: 'Adm. no.', align: 'left', flex: 0 }, { header: 'Student', align: 'left', flex: 6, prefW: 100 },
    ...(multiSection ? [{ header: 'Sec.', align: 'center', flex: 0 } as Col] : []),
    ...d.subjects.map((s): Col => ({ header: `${s.name ?? ''} (${subjMax(s.id)})`, align: 'right', flex: 1 })),
    { header: totalMax ? `Total (${totalMax})` : 'Total', align: 'right', flex: 1 }, { header: '%', align: 'right', flex: 1 }, { header: 'Grade', align: 'center', flex: 1 }, { header: 'Result', align: 'center', flex: 1 },
    ...(t3 ? ['Term 1 obt.', 'Term 2 obt.', 'Term 3 obt.', 'Cumul. obt.', 'Cumul. max', 'Cumul. %', 'Cumul. grade'].map((h): Col => ({ header: h, align: 'right', flex: 1 })) : []),
  ];
  const rows: Row[] = complete.map((r) => {
    const cells: Cell[] = [
      { text: r.rank === null ? '-' : String(r.rank), bold: true }, { text: r.student.admission_no }, { text: r.student.full_name },
      ...(multiSection ? [{ text: r.section_name }] : []),
      ...d.subjects.map((s): Cell => {
        const sub = r.subjects.find((x) => x.subject_id === s.id);
        return { text: dash(sub?.display), bold: sub?.display === 'ABS', color: sub?.is_fail ? C.fail : undefined };
      }),
      { text: r.total_obtained, bold: true }, { text: pct(r.percentage) }, { text: dash(r.grade) }, { text: r.is_pass ? 'Pass' : 'Fail', color: r.is_pass ? C.pass : C.fail },
    ];
    if (t3) {
      const c = r.cumulative;
      cells.push({ text: dash(c?.t1_obtained) }, { text: dash(c?.t2_obtained) }, { text: dash(c?.t3_obtained) }, { text: dash(c?.cumulative_obtained), bold: true },
        { text: dash(c?.cumulative_max) }, { text: pct(c?.cumulative_percentage ?? null), bold: true }, { text: dash(c?.cumulative_grade), bold: true });
    }
    return { cells };
  });
  if (rows.length) drawTable(b, cols, rows, { sizes: [8.5, 8, 7.5, 7, 6.5, 6, 5.5] });
  else { b.text('No student in this selection has a complete result yet.', L, b.y - 10, { size: 10, color: C.muted }); b.y -= 20; }
  if (t3 && rows.length) { b.y -= 4; b.text('Rank is by cumulative percentage (Terms 1 - 3). Equal percentages share a rank.', L, b.y - 8, { size: 7.5, color: C.muted }); b.y -= 12; }
  else if (rows.length) { b.y -= 4; b.text('Equal percentages share a rank. Red marks are failed subjects; ABS = absent (counted as 0).', L, b.y - 8, { size: 7.5, color: C.muted }); b.y -= 12; }

  // ---- incomplete section ----
  if (incomplete.length) {
    b.y -= 8;
    b.ensure(70);
    b.rect(L, b.y - 20, W, 20, { fill: C.warnFill, stroke: C.warn, lw: 1 });
    b.text('INCOMPLETE - NOT RANKED. Marks are missing for the students below; no totals or grades are shown.', L + 8, b.y - 14, { size: 9.5, bold: true, color: C.warn });
    b.y -= 26;
    const icols: Col[] = [
      { header: 'Adm. no.', align: 'left', flex: 0 }, { header: 'Student', align: 'left', flex: 2 },
      ...(multiSection ? [{ header: 'Sec.', align: 'center', flex: 0 } as Col] : []),
      { header: 'Missing', align: 'left', flex: 5 },
    ];
    const irows: Row[] = incomplete.map((r) => ({ cells: [
      { text: r.student.admission_no }, { text: r.student.full_name }, ...(multiSection ? [{ text: r.section_name }] : []), { text: missingReason(r, d.term.number), color: C.warn },
    ] }));
    drawTable(b, icols, irows, { sizes: [8.5, 8, 7.5], headFill: C.warn });
  }
  return b.finish(`Class result sheet - ${className} - ${d.term.name}`);
}
