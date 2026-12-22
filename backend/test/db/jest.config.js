module.exports = {
  rootDir: '.',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: { module: 'commonjs', target: 'ES2021', esModuleInterop: true, strict: true, skipLibCheck: true } }] },
  testEnvironment: 'node',
  testTimeout: 60000,
};
