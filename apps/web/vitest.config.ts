import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: [{ find: /^@\//, replacement: path.join(__dirname, '/') }] },
  test: { environment: 'node', include: ['lib/**/*.test.ts'], restoreMocks: true },
});
