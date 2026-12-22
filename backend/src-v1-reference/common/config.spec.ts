import { validateEnv } from './config';

const good = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('validateEnv', () => {
  it('accepts a valid env and applies defaults', () => {
    expect(validateEnv(good).PORT).toBe(3000);
  });
  it('rejects a short encryption key', () => {
    expect(() => validateEnv({ ...good, SECRETS_ENCRYPTION_KEY: 'abc' })).toThrow(/Invalid environment/);
  });
});
