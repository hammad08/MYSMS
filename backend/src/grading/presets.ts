import type { BandInput } from './bands';

export const PASS_MARKS = [33, 40, 50] as const;
export type PassMark = (typeof PASS_MARKS)[number];

const b = (grade: string, min: string, max: string, is_fail = false): BandInput => ({ grade, min_pct: min, max_pct: max, is_fail });

/** The three built-in presets from the Design Document (grade band table). Percentages are inclusive, rounded to 2 decimals. */
export const PRESETS: Record<PassMark, BandInput[]> = {
  33: [b('A+', '80.00', '100.00'), b('A', '70.00', '79.99'), b('B', '60.00', '69.99'), b('C', '50.00', '59.99'), b('D', '40.00', '49.99'), b('E', '33.00', '39.99'), b('F', '0.00', '32.99', true)],
  40: [b('A+', '90.00', '100.00'), b('A', '80.00', '89.99'), b('B', '70.00', '79.99'), b('C', '60.00', '69.99'), b('D', '50.00', '59.99'), b('E', '40.00', '49.99'), b('F', '0.00', '39.99', true)],
  50: [b('A+', '90.00', '100.00'), b('A', '80.00', '89.99'), b('B', '70.00', '79.99'), b('C', '60.00', '69.99'), b('D', '50.00', '59.99'), b('F', '0.00', '49.99', true)],
};

export const isPassMark = (n: unknown): n is PassMark => (PASS_MARKS as readonly unknown[]).includes(n);
export const presetBands = (p: PassMark): BandInput[] => PRESETS[p].map((x) => ({ ...x }));
