/** Pure builders for the result WhatsApp message. Everything here works on ONE student's snapshot. */

export interface SnapshotPayloadLike {
  student: { id: string; full_name: string };
  term: { id: string; number: number; name?: string };
  total_obtained: string;
  total_max: string;
  percentage: string | null;
  grade: string | null;
  is_pass: boolean | null;
}

/** Meta rejects newlines, tabs and 4+ consecutive spaces inside template parameters. */
export const cleanParam = (s: string) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim() || '-';

/**
 * Template variables, in order: {{1}} student name, {{2}} term, {{3}} total (obtained / max),
 * {{4}} percentage, {{5}} grade, {{6}} result (Pass / Fail). Text only: no PDF/document header.
 */
export function resultComponents(p: SnapshotPayloadLike) {
  const vars = [
    p.student.full_name,
    p.term.name ?? `Term ${p.term.number}`,
    `${p.total_obtained} / ${p.total_max}`,
    p.percentage === null ? '-' : `${p.percentage}%`,
    p.grade ?? '-',
    p.is_pass === null ? '-' : p.is_pass ? 'Pass' : 'Fail',
  ];
  return [{ type: 'body', parameters: vars.map((text) => ({ type: 'text', text: cleanParam(text) })) }];
}

/** Key-order independent JSON, used to decide whether a recomputed result differs from the stored snapshot. */
export function stableStringify(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (x === null || typeof x !== 'object') return x;
    if (x instanceof Date) return x.toISOString();
    if (Array.isArray(x)) return x.map(norm);
    return Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([, val]) => val !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, val]) => [k, norm(val)]));
  };
  return JSON.stringify(norm(v));
}

/** Content identity of a snapshot: everything except the generation timestamp. */
export function snapshotFingerprint(gradingScaleId: string, payload: Record<string, unknown>): string {
  const { generated_at: _g, ...rest } = payload;
  return stableStringify({ gradingScaleId, rest });
}
