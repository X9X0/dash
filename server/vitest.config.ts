import { defineConfig } from 'vitest/config'

// Integration tests boot the real Express app (src/app.ts) on an ephemeral
// port against a private SQLite copy per test file. Files run in separate
// worker processes, so each one sets its own DATABASE_URL in test/setup.ts
// before the app (and the Prisma client) is imported.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/globalSetup.ts'],
    setupFiles: ['./test/setup.ts'],
    pool: 'forks',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: true,
  },
})
