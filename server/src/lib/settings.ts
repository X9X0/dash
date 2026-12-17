import { z } from 'zod'
import { prisma } from './prisma.js'

/**
 * Instance settings: small JSON documents keyed by name, edited by admins in
 * the UI. Each setting has a schema and a default so a missing or corrupt row
 * never breaks the server.
 */

export async function readSetting<T>(key: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  const row = await prisma.instanceSetting.findUnique({ where: { key } })
  if (!row) return fallback
  try {
    return schema.parse(JSON.parse(row.value))
  } catch {
    return fallback
  }
}

export async function writeSetting<T>(key: string, value: T): Promise<T> {
  const json = JSON.stringify(value)
  await prisma.instanceSetting.upsert({ where: { key }, create: { key, value: json }, update: { value: json } })
  return value
}

// --- Feedback destination -----------------------------------------------------
// Where "Forward upstream" sends feature requests and bug reports:
//   upstream: the Dash project itself
//   custom:   a fork (someone developing Dash privately)
//   local:    nowhere; requests stay on this instance
export const DEFAULT_UPSTREAM_REPO = 'X9X0/dash'
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

export const feedbackDestinationSchema = z.object({
  mode: z.enum(['upstream', 'custom', 'local']),
  repo: z.string().regex(REPO_PATTERN, 'Repository must look like owner/name'),
})
export type FeedbackDestination = z.infer<typeof feedbackDestinationSchema>

/** Default: the env var seeds a custom destination for installs configured the old way. */
export function defaultFeedbackDestination(): FeedbackDestination {
  const env = process.env.UPSTREAM_REPO?.trim()
  if (env && REPO_PATTERN.test(env) && env !== DEFAULT_UPSTREAM_REPO) return { mode: 'custom', repo: env }
  return { mode: 'upstream', repo: DEFAULT_UPSTREAM_REPO }
}

export async function getFeedbackDestination(): Promise<FeedbackDestination> {
  const value = await readSetting('feedbackDestination', feedbackDestinationSchema, defaultFeedbackDestination())
  return value.mode === 'upstream' ? { ...value, repo: DEFAULT_UPSTREAM_REPO } : value
}

// --- Fleet sharing (this instance reporting to a hub) ------------------------
export const fleetSharingSchema = z.object({
  enabled: z.boolean(),
  hubUrl: z.string().url().or(z.literal('')),
  token: z.string().max(200),
  instanceName: z.string().max(80),
  includeMachines: z.boolean(),
  intervalMinutes: z.number().int().min(5).max(1440),
})
export type FleetSharing = z.infer<typeof fleetSharingSchema>

export const DEFAULT_FLEET_SHARING: FleetSharing = {
  enabled: false,
  hubUrl: '',
  token: '',
  instanceName: '',
  includeMachines: true,
  intervalMinutes: 60,
}

export function getFleetSharing(): Promise<FleetSharing> {
  return readSetting('fleetSharing', fleetSharingSchema, DEFAULT_FLEET_SHARING)
}

export const fleetSharingStatusSchema = z.object({
  lastAttemptAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastStatusCode: z.number().nullable(),
})
export type FleetSharingStatus = z.infer<typeof fleetSharingStatusSchema>

export const EMPTY_FLEET_STATUS: FleetSharingStatus = { lastAttemptAt: null, lastSuccessAt: null, lastError: null, lastStatusCode: null }

export function getFleetSharingStatus(): Promise<FleetSharingStatus> {
  return readSetting('fleetSharingStatus', fleetSharingStatusSchema, EMPTY_FLEET_STATUS)
}
