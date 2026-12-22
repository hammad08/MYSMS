import { maskPhone, normalizePhone } from './phone';

describe('phone normalisation (ported from the first build)', () => {
  it.each([
    ['03001234567', '+923001234567'],
    ['0300-1234567', '+923001234567'],
    ['3001234567', '+923001234567'],
    ['+92 300 1234567', '+923001234567'],
    ['00923001234567', '+923001234567'],
    ['923001234567', '+923001234567'],
    ['+1 415 555 2671', '+14155552671'],
  ])('%s -> %s', (raw, e164) => expect(normalizePhone(raw)).toBe(e164));
  it.each(['', 'abc', '12345', '0300123', '+9230012345678901', '+92 300 12x4567', null, 12345])('rejects %p', (raw) => expect(normalizePhone(raw)).toBeNull());
  it('masks all but the last 4 digits and never returns the full number', () => {
    expect(maskPhone('+923001234567')).toBe('********4567');
    expect(maskPhone('+923001234567')).not.toContain('30012');
    expect(maskPhone(null)).toBe('****');
    expect(maskPhone('1234')).toBe('****');
  });
});
