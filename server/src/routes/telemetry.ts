import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import type { Server } from 'socket.io'
import { prisma } from '../lib/prisma.js'
import { round2 } from '../lib/hours.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { hashTelemetryKey, looksLikeTelemetryKey } from '../lib/telemetryKeys.js'
import { EVENT_LEVELS, recordMachineEvents } from '../lib/events.js'

/**
 * Telemetry ingest. A robot (or the agent in /agent) authenticates with its
 * machine key and reports status, running hours, metrics and events. See
 * docs/TELEMETRY.md for the wire format; it is deliberately small so vendors
 * can implement it without the agent.
 */

const router = Router()

// Generous: a fleet behind one NAT shares an address. Protects against a
// stuck loop, not against a determined client.
const ingestLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 600,
  message: 'Too many telemetry reports from this address',
})

const MAX_METRICS_BYTES = 16 * 1024
const MAX_EVENTS_PER_REPORT = 50

const eventSchema = z.object({
  level: z.enum(EVENT_LEVELS),
  code: z.string().trim().max(64).optional().nullable(),
  message: z.string().trim().min(1).max(2000),
  data: z.unknown().optional(),
})

const reportSchema = z.object({
  status: z.enum(['available', 'in_use', 'maintenance', 'offline']).optional(),
  /** Hours of operation since the previous report. */
  hoursDelta: z.number().min(0).max(24).optional(),
  /** Absolute hour-meter reading; only ever moves the meter forward. */
  hourMeter: z.number().min(0).optional(),
  metrics: z.record(z.string(), z.unknown()).optional(),
  events: z.array(eventSchema).max(MAX_EVENTS_PER_REPORT).optional(),
  agent: z.object({ name: z.string().max(80), version: z.string().max(40).optional() }).optional(),
  timestamp: z.string().optional(),
})

export type TelemetryReport = z.infer<typeof reportSchema>

interface MachineRequest extends Request {
  machine?: NonNullable<Awaited<ReturnType<typeof findMachineByKey>>>
}

function findMachineByKey(key: string) {
  return prisma.machine.findUnique({
    where: { telemetryKeyHash: hashTelemetryKey(key) },
    include: { site: { select: { id: true, name: true } }, type: { select: { id: true, name: true, category: true } } },
  })
}

/** Bearer `dtk_...` → req.machine, or 401. Never falls through to user tokens. */
export async function authenticateMachine(req: MachineRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  const key = header?.startsWith('Bearer ') ? header.slice(7).trim() : null
  if (!looksLikeTelemetryKey(key)) {
    return res.status(401).json({ error: 'Machine key required (Authorization: Bearer dtk_...)' })
  }
  try {
    const machine = await findMachineByKey(key)
    if (!machine) return res.status(401).json({ error: 'Unknown or revoked machine key' })
    req.machine = machine
    next()
  } catch (error) {
    console.error('Telemetry auth error:', error)
    res.status(500).json({ error: 'Failed to authenticate machine' })
  }
}

// Lets an agent verify its key and learn which machine it is.
router.get('/me', authenticateMachine, (req: MachineRequest, res) => {
  const m = req.machine!
  res.json({
    id: m.id,
    name: m.name,
    model: m.model,
    type: m.type,
    site: m.site,
    status: m.status,
    hourMeter: m.hourMeter,
    lastTelemetryAt: m.lastTelemetryAt,
    telemetryTimeoutMinutes: m.telemetryTimeoutMinutes,
    serverTime: new Date().toISOString(),
  })
})

router.post('/', ingestLimiter.check, authenticateMachine, async (req: MachineRequest, res) => {
  ingestLimiter.hit(req)
  try {
    const report = reportSchema.parse(req.body ?? {})
    const machine = req.machine!
    const io: Server | null = req.app.get('io') ?? null
    const now = new Date()

    if (report.metrics && JSON.stringify(report.metrics).length > MAX_METRICS_BYTES) {
      return res.status(400).json({ error: `metrics must be under ${MAX_METRICS_BYTES / 1024} KB` })
    }

    const update: Record<string, unknown> = { lastTelemetryAt: now }
    const changed: Record<string, unknown> = { lastTelemetryAt: now.toISOString() }

    if (report.metrics) {
      update.telemetry = JSON.stringify(report.metrics)
      changed.telemetry = report.metrics
    }
    if (report.agent) {
      update.telemetryAgent = report.agent.version ? `${report.agent.name}/${report.agent.version}` : report.agent.name
      changed.telemetryAgent = update.telemetryAgent
    }

    // A report is a heartbeat: the machine is online.
    const cameOnline = machine.isOnline !== true
    if (cameOnline) {
      update.isOnline = true
      update.lastOnlineAt = now
      update.failCount = 0
      changed.isOnline = true
      changed.lastOnlineAt = now.toISOString()
    }

    // Status, logged like a manual change but attributed to telemetry.
    if (report.status && report.status !== machine.status) {
      update.status = report.status
      changed.status = report.status
    }

    // Hours: a delta since the last report, or an absolute meter that only moves forward.
    let hoursAdded = 0
    if (report.hoursDelta && report.hoursDelta > 0) {
      hoursAdded = report.hoursDelta
    } else if (report.hourMeter !== undefined && report.hourMeter > machine.hourMeter) {
      hoursAdded = report.hourMeter - machine.hourMeter
    }
    if (hoursAdded > 0) {
      update.hourMeter = round2(machine.hourMeter + hoursAdded)
      changed.hourMeter = update.hourMeter
    }

    const updated = await prisma.machine.update({ where: { id: machine.id }, data: update, select: { id: true, name: true, status: true, hourMeter: true, isOnline: true } })

    if (cameOnline) {
      const prevSince = machine.lastOfflineAt
      await prisma.uptimeEvent.create({
        data: {
          machineId: machine.id,
          status: 'online',
          durationSeconds: prevSince ? Math.max(0, Math.round((now.getTime() - new Date(prevSince).getTime()) / 1000)) : null,
        },
      })
      io?.emit('machine:uptime', { machineId: machine.id, isOnline: true, timestamp: now.toISOString() })
    }
    if (update.status) {
      await prisma.machineStatusLog.create({ data: { machineId: machine.id, status: report.status!, source: 'telemetry' } })
      io?.emit('machine:status', { machineId: machine.id, status: report.status })
    }
    if (hoursAdded > 0) {
      await prisma.hourEntry.create({
        data: { machineId: machine.id, hours: round2(hoursAdded), date: now, notes: 'Reported by telemetry' },
      })
    }

    const events = report.events?.length
      ? await recordMachineEvents(
          { id: machine.id, name: machine.name, autoTicketOnFailure: machine.autoTicketOnFailure },
          report.events,
          { source: 'telemetry', io }
        )
      : []

    io?.emit('machine:telemetry', { machineId: machine.id, ...changed })

    res.json({
      ok: true,
      machine: updated,
      received: {
        metrics: !!report.metrics,
        events: events.length,
        hoursAdded: round2(hoursAdded),
        ticketsOpened: [...new Set(events.map((e) => e.maintenanceRequestId).filter(Boolean))],
      },
      serverTime: now.toISOString(),
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message, path: error.issues[0].path.join('.') })
    }
    console.error('Telemetry ingest error:', error)
    res.status(500).json({ error: 'Failed to record telemetry' })
  }
})

export { router as telemetryRouter }
