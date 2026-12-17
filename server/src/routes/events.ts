import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import { authenticate, AuthRequest } from '../middleware/auth.js'
import { EVENT_LEVELS, eventInclude, serializeEvent } from '../lib/events.js'

/** Recent events across all machines (the Events tab on Jobs & Logs). */
const router = Router()

router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const level = typeof req.query.level === 'string' && (EVENT_LEVELS as readonly string[]).includes(req.query.level) ? req.query.level : undefined
    const siteId = typeof req.query.siteId === 'string' && req.query.siteId ? req.query.siteId : undefined
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit ?? '200'), 10) || 200))
    const events = await prisma.machineEvent.findMany({
      where: {
        ...(level ? { level } : {}),
        ...(siteId ? { machine: { siteId } } : {}),
      },
      include: { ...eventInclude, machine: { select: { id: true, name: true, siteId: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    res.json(events.map(serializeEvent))
  } catch (error) {
    console.error('Get events error:', error)
    res.status(500).json({ error: 'Failed to get events' })
  }
})

export { router as eventsRouter }
