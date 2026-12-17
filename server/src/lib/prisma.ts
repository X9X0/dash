import { PrismaClient } from '@prisma/client'

// One client for the whole process. SQLite allows a single writer at a time, so
// many independent clients (each with its own connection pool) only multiply
// "database is locked" errors under concurrent writes.
//
// `omit` keeps the telemetry key hash out of every machine result by default,
// so no route can leak it by accident. Lookups by hash still work in `where`.
export const prisma = new PrismaClient({
  omit: { machine: { telemetryKeyHash: true }, apiToken: { tokenHash: true }, fleetInstance: { tokenHash: true } },
})
