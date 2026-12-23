import { resultHash } from './result-sending.service';

const card = (over: object = {}) => ({
  fatherName: 'Father',
  result: {
    student: { name: 'Child' }, subjects: [], total_max: '100.00', total_obtained: '70.00', percentage: '70.00', outcome: 'PASS', overall_grade: 'A', cumulative_percentage: '40.00', cumulative_outcome: 'PASS',
    cumulative: [{ subject: 'Maths', max_total: '300.00', obtained_total: '120.00', percentage: '40.00', grade: 'E', passed: true, term_max: ['100.00', '100.00', '100.00'], term_obtained: ['50.00', '0.00', '70.00'], term_absent: [false, false, false], ...over }],
  },
}) as unknown as Parameters<typeof resultHash>[0];

describe('resultHash', () => {
  it('sees an absence in an earlier term as different from a mark of 0', () => {
    expect(resultHash(card({ term_absent: [false, true, false] }), ['m'])).not.toBe(resultHash(card(), ['m']));
  });

  it('is the same with and without the absence list when nobody was absent, so results sent before the list existed are not sent again', () => {
    expect(resultHash(card(), ['m'])).toBe('03bcc53d69e91cce4f37b9d1b0a9f854');
  });
});
