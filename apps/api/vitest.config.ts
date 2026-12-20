import { defineConfig } from 'vitest/config';

// These tests talk to the real PostgreSQL and Redis from docker-compose (`docker compose up -d db redis`).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
