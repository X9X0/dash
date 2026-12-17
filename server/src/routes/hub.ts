import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { authenticate, requireAdmin, requireSession, AuthRequest } from '../middleware/auth.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { isNotFoundError } from '../lib/errors.js'
import { generateHubToken, hashHubToken, looksLikeHubToken } from '../lib/hubTokens.js'
import { FLEET_REPORT_SCHEMA } from '../lib/fleet.js'

/**
 * Hub side of fleet sharing. The hub admin registers each remote instance and
 * hands its admin a token; that instance then posts reports here (see
 * lib/fleet.ts for what a report contains). Nothing is pulled from remote
 * instances; they push what they chose to share and can stop at any time.
 */
const router = Router()

const reportLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60, message: 'Too many reports from this address' })

// Loose on purpose: a newer remote may send fields this hub does not know yet.
const reportSchema = z.object({
  schema: z.number().int(),
  instance: z.object({
    name: z.string().max(200),
    version: z.string().max(50),
    commit: z.string().max(64).nullable().optional(),
    reportedAt: z.string(),
    sites: z.array(z.object({ id: z.string(), name: z.string().max(200) })).max(500).optional(),
  }),
  summary: z.object({
    machines: z.number().int().min(0),
  }).passthrough(),
  machines: z.array(z.object({ id: z.string(), name: z.string().max(200) }).passthrough()).max(5000).optional(),
}).passthrough()

const MAX_REPORT_BYTES = 2 * 1024 * 1024

interface HubRequest extends Request {
  fleetInstance?: { id: string; name: string; enabled: boolean }
}

async function authenticateInstance(req: HubRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null
  if (!looksLikeHubToken(token)) return res.status(401).json({ error: 'Hub token required (Authorization: Bearer dhub_...)' })
  try {
    const instance = await prisma.fleetInstance.findUnique({ where: { tokenHash: hashHubToken(token) }, select: { id: true, name: true, enabled: true } })
    if (!instance) return res.status(401).json({ error: 'Unknown or revoked hub token' })
    if (!instance.enabled) return res.status(403).json({ error: 'This instance has been disabled on the hub' })
    req.fleetInstance = instance
    next()
  } catch (error) {
    console.error('Hub auth error:', error)
    res.status(500).json({ error: 'Failed to authenticate instance' })
  }
}

// --- Receiving reports (remote instances) --------------------------------------
router.post('/report', reportLimiter.check, authenticateInstance, async (req: HubRequest, res) => {
  reportLimiter.hit(req)
  try {
    const raw = JSON.stringify(req.body ?? {})
    if (raw.length > MAX_REPORT_BYTES) return res.status(413).json({ error: 'Report too large' })
    const report = reportSchema.parse(req.body)
    const now = new Date()
    await prisma.fleetInstance.update({
      where: { id: req.fleetInstance!.id },
      data: { lastSeenAt: now, lastReport: raw, lastReportVersion: report.instance.version, reportedName: report.instance.name },
    })
    const io = req.app.get('io')
    io?.emit('fleet:report', { instanceId: req.fleetInstance!.id, receivedAt: now.toISOString() })
    res.json({ ok: true, receivedAt: now.toISOString(), hubSchema: FLEET_REPORT_SCHEMA })
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: `Invalid report: ${error.issues[0].path.join('.')} ${error.issues[0].message}` })
    console.error('Hub report error:', error)
    res.status(500).json({ error: 'Failed to store report' })
  }
})

// --- Managing instances (hub admins) ------------------------------------------
const instanceSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  notes: z.string().trim().max(2000).nullable().optional(),
  enabled: z.boolean().optional(),
})

const listSelect = {
  id: true, name: true, tokenPrefix: true, enabled: true, notes: true, reportedName: true,
  lastSeenAt: true, lastReport: true, lastReportVersion: true, createdAt: true,
  createdBy: { select: { id: true, name: true } },
} as const

function parseReport(json: string | null): Record<string, unknown> | null {
  if (!json) return null
  try {
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
}

/** List shape: the summary from the latest report, without the machine list. */
function summarize(row: { lastReport: string | null; [k: string]: unknown }) {
  const { lastReport, ...rest } = row
  const report = parseReport(lastReport)
  return {
    ...rest,
    summary: report?.summary ?? null,
    sites: (report?.instance as { sites?: unknown } | undefined)?.sites ?? null,
    machineCount: Array.isArray(report?.machines) ? report!.machines.length : null,
  }
}

router.get('/instances', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const rows = await prisma.fleetInstance.findMany({ select: listSelect, orderBy: { name: 'asc' } })
    res.json(rows.map(summarize))
  } catch (error) {
    console.error('List fleet instances error:', error)
    res.status(500).json({ error: 'Failed to list instances' })
  }
})

router.get('/instances/:id', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const row = await prisma.fleetInstance.findUnique({ where: { id: req.params.id as string }, select: listSelect })
    if (!row) return res.status(404).json({ error: 'Instance not found' })
    const { lastReport, ...rest } = row
    res.json({ ...rest, report: parseReport(lastReport) })
  } catch (error) {
    console.error('Get fleet instance error:', error)
    res.status(500).json({ error: 'Failed to get instance' })
  }
})

router.post('/instances', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    const data = instanceSchema.parse(req.body)
    const { token, hash, prefix } = generateHubToken()
    const row = await prisma.fleetInstance.create({
      data: { name: data.name, notes: data.notes ?? null, enabled: data.enabled ?? true, tokenHash: hash, tokenPrefix: prefix, createdById: req.user!.id },
      select: listSelect,
    })
    res.status(201).json({ ...summarize(row), token })
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    console.error('Create fleet instance error:', error)
    res.status(500).json({ error: 'Failed to register instance' })
  }
})

router.patch('/instances/:id', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    const data = instanceSchema.partial().parse(req.body)
    const row = await prisma.fleetInstance.update({ where: { id: req.params.id as string }, data, select: listSelect })
    res.json(summarize(row))
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Instance not found' })
    console.error('Update fleet instance error:', error)
    res.status(500).json({ error: 'Failed to update instance' })
  }
})

router.post('/instances/:id/rotate-token', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    const { token, hash, prefix } = generateHubToken()
    const row = await prisma.fleetInstance.update({ where: { id: req.params.id as string }, data: { tokenHash: hash, tokenPrefix: prefix }, select: listSelect })
    res.json({ ...summarize(row), token })
  } catch (error) {
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Instance not found' })
    console.error('Rotate hub token error:', error)
    res.status(500).json({ error: 'Failed to rotate token' })
  }
})

router.delete('/instances/:id', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    await prisma.fleetInstance.delete({ where: { id: req.params.id as string } })
    res.json({ success: true })
  } catch (error) {
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Instance not found' })
    console.error('Delete fleet instance error:', error)
    res.status(500).json({ error: 'Failed to remove instance' })
  }
})

export { router as hubRouter }
