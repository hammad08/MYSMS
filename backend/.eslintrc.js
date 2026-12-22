module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: { sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  root: true,
  env: { node: true, jest: true },
  // Database rows, request objects and JSON from outside are untyped at the edges. New `any` in src shows as a warning;
  // specs and test helpers may use it freely.
  rules: { '@typescript-eslint/no-explicit-any': 'warn' },
  overrides: [{ files: ['test/**/*.ts', 'src/**/*.spec.ts', 'src/**/testing/**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } }],
  ignorePatterns: ['src-v1-reference', 'dist', 'node_modules', '.eslintrc.js'],
};
