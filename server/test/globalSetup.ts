import { execFileSync } from 'child_process'
import { mkdirSync, rmSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

// Runs once per `vitest` invocation: creates a schema-complete template
// database that every test file copies for itself (see setup.ts). Pushing the
// schema once instead of per file keeps the suite fast.
const here = dirname(fileURLToPath(import.meta.url))
export const TMP_DIR = join(here, '.tmp')
export const TEMPLATE_DB = join(TMP_DIR, 'template.db')

export default function globalSetup() {
  rmSync(TMP_DIR, { recursive: true, force: true })
  mkdirSync(TMP_DIR, { recursive: true })
  execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'], {
    cwd: join(here, '..'),
    env: { ...process.env, DATABASE_URL: `file:${TEMPLATE_DB}` },
    stdio: 'pipe',
  })

  return () => {
    rmSync(TMP_DIR, { recursive: true, force: true })
  }
}
