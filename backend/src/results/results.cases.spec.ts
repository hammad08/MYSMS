import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { parseBands } from '../grading/bands';
import { PASS_MARKS, PRESETS } from '../grading/presets';
import { calculateCumulative, calculateTerm, CalcScheme, SubjectInput } from './results.calc';

/**
 * The app works results out by itself for marks it has not uploaded yet (`ResultsCalc.kt`). Both sides are tested with this file.
 * After a wanted change of the rules: `UPDATE_CASES=1 npx jest results.cases`, then change the app as well.
 */
const FILE = join(__dirname, '../../../openapi/results-cases.json');

type Mark = [max: string, obtained: string | null, absent?: boolean];
interface Case { name: string; pass_mark: 33 | 40 | 50; terms: Mark[][] }

/** Always the same numbers, so that the file only changes with the rules. */
function random(seed: number) { let s = seed; return (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); }; }

function cases(): Case[] {
  const out: Case[] = [
    { name: 'half up', pass_mark: 33, terms: [[['200', '66.75'], ['3', '1.10']]] },
    { name: 'rounds to the pass mark but is below it', pass_mark: 33, terms: [[['300', '98.99'], ['300', '99']]] },
    { name: 'absent is zero and fails', pass_mark: 33, terms: [[['50', null, true], ['50', '50']]] },
    { name: 'a mark is missing', pass_mark: 40, terms: [[['50', null], ['50', '50']]] },
    { name: 'no maximum is set', pass_mark: 40, terms: [[['0', null], ['50', '50']]] },
    { name: 'no marks at all', pass_mark: 50, terms: [[['50', null], ['50', null]]] },
    { name: 'absent once, passed over three terms', pass_mark: 33, terms: [[['100', null, true]], [['100', '90']], [['100', '80']]] },
    { name: 'below the pass mark over three terms, although it rounds to it', pass_mark: 33, terms: [[['100', '32.99']], [['100', '33']], [['100', '33']]] },
    { name: 'the first term is missing', pass_mark: 33, terms: [[['100', null]], [['100', '90']], [['100', '80']]] },
  ];
  const n = random(7);
  for (let i = 0; i < 90; i++) {
    const subjects = 1 + n(5);
    out.push({
      name: `random ${i + 1}`, pass_mark: PASS_MARKS[n(3)],
      terms: Array.from({ length: i % 2 ? 3 : 1 }, () => Array.from({ length: subjects }, (): Mark => {
        const max = [30, 50, 75, 100][n(4)];
        const luck = n(25);
        return luck === 0 ? [`${max}`, null, true] : luck === 1 ? [`${max}`, null] : [`${max}`, (Math.floor(max * 25) + n(max * 75 + 1)).toString().padStart(3, '0').replace(/(..)$/, '.$1')];
      })),
    });
  }
  return out;
}

function solve(c: Case) {
  const scheme: CalcScheme = { passMark: c.pass_mark, bands: parseBands(PRESETS[c.pass_mark]) };
  const input = (term: number, i: number): SubjectInput => { const [max, obtained, absent] = c.terms[term][i]; return { subject_id: `S${i}`, subject_name: `S${i}`, max, obtained, is_absent: !!absent }; };
  const last = c.terms.length - 1;
  const t = calculateTerm(c.terms[last].map((_, i) => input(last, i)), scheme);
  const cum = last === 2 ? calculateCumulative(c.terms[last].map((_, i) => ({ subject_id: `S${i}`, subject_name: `S${i}`, terms: [input(0, i), input(1, i), input(2, i)] })), scheme) : null;
  return {
    subjects: t.subjects.map((s) => ({ percentage: s.percentage, grade: s.grade, passed: s.passed, display: s.display })),
    total_max: t.total_max, total_obtained: t.total_obtained, percentage: t.percentage, outcome: t.outcome, grade: t.overall_grade,
    cumulative: cum && {
      subjects: cum.subjects.map((s) => ({ max: s.max_total, obtained: s.obtained_total, percentage: s.percentage, grade: s.grade, passed: s.passed })),
      percentage: cum.percentage, outcome: cum.outcome, grade: cum.grade,
    },
  };
}

it('calculates what the app expects', () => {
  const now = { bands: PRESETS, cases: cases().map((c) => ({ ...c, terms: c.terms.map((t) => t.map(([max, obtained, absent]) => ({ max, obtained, absent: !!absent }))), expected: solve(c) })) };
  if (process.env.UPDATE_CASES) writeFileSync(FILE, `{"bands":${JSON.stringify(now.bands)},"cases":[\n${now.cases.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
});
