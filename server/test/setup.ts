import { copyFileSync, mkdirSync } from 'fs'
import { randomUUID } from 'crypto'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

// Per-file environment. Runs in the worker before the test file's imports, so
// the Prisma client and every module that reads process.env at load time see
// these values. Each file gets its own database copy and data directory.
const here = dirname(fileURLToPath(import.meta.url))
const tmp = join(here, '.tmp')
const id = randomUUID().slice(0, 8)
const dbPath = join(tmp, `test-${id}.db`)
const dataDir = join(tmp, `data-${id}`)

mkdirSync(dataDir, { recursive: true })
copyFileSync(join(tmp, 'template.db'), dbPath)

process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = `file:${dbPath}`
process.env.DASH_DATA_DIR = dataDir
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-0123456789'
process.env.UPDATE_CHECK_HOURS = '0'
// Tests that need registration or other switches set them explicitly.
delete process.env.ALLOW_REGISTRATION
delete process.env.REGISTRATION_ROLE
delete process.env.GITHUB_TOKEN
delete process.env.UPSTREAM_REPO
delete process.env.WEB_UPDATES
delete process.env.TRUST_PROXY
