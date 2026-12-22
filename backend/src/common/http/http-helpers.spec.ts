import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { maskCnic, maskPhone } from './mask';
import { paginate, PaginationQuery, skipTake } from './pagination';

describe('maskPhone / maskCnic', () => {
  it('keeps only the last 4 digits', () => {
    expect(maskPhone('+923001234567')).toBe('********4567');
    expect(maskPhone('0300-1234567')).toBe('*******4567');
    expect(maskPhone('03001234567')).not.toMatch(/0300|123/);
    expect(maskPhone('+92 300 1234567').replace(/\*/g, '')).toBe('4567');
  });
  it('fully masks short or empty values', () => { expect(maskPhone('')).toBe('****'); expect(maskPhone(null)).toBe('****'); expect(maskPhone('1234')).toBe('****'); });
  it('masks a CNIC to its last digit in the contract format', () => {
    expect(maskCnic('35202-1234567-1')).toBe('*****-*******-1'); expect(maskCnic('3520212345671')).toBe('*****-*******-1'); expect(maskCnic('123')).toBeNull();
  });
});

describe('pagination', () => {
  const parse = (q: object) => plainToInstance(PaginationQuery, q);
  it('defaults to page 1, size 50', async () => { const q = parse({}); expect(await validate(q)).toEqual([]); expect(q).toMatchObject({ page: 1, page_size: 50 }); });
  it('coerces strings and rejects bad values', async () => {
    const ok = parse({ page: '3', page_size: '20' }); expect(await validate(ok)).toEqual([]); expect(ok).toMatchObject({ page: 3, page_size: 20 });
    expect((await validate(parse({ page_size: '201' }))).length).toBe(1);
    expect((await validate(parse({ page: '0' }))).length).toBe(1);
    expect((await validate(parse({ page: 'abc' }))).length).toBe(1);
  });
  it('builds {data, pagination}', () => {
    expect(skipTake({ page: 3, page_size: 20 })).toEqual({ skip: 40, take: 20 });
    expect(paginate(['a'], 41, { page: 3, page_size: 20 })).toEqual({ data: ['a'], pagination: { page: 3, page_size: 20, total: 41, total_pages: 3 } });
    expect(paginate([], 0, { page: 1, page_size: 50 }).pagination.total_pages).toBe(0);
  });
});
