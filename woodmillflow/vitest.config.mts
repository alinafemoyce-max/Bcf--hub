import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    // A real PostgreSQL test database is shared, so its test files must not run at the same time.
    fileParallelism: !process.env.TEST_DATABASE_URL
  }
});
