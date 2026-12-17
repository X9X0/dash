import { Router } from 'express'
import { z } from 'zod'
import { authenticate, requireAdmin, requireSession, AuthRequest } from '../middleware/auth.js'
import { DEFAULT_FLEET_SHARING, fleetSharingSchema, getFleetSharing, getFleetSharingStatus, writeSetting } from '../lib/settings.js'
import { buildFleetReport, sendFleetReport } from '../lib/fleet.js'

/**
 * This instance's side of fleet sharing: whether and where it reports, a
 * preview of exactly what it sends, and a manual send. Admin only.
 */
const router = Router()

function mask(token: string): string {
  if (!token) return ''
  return token.length <= 10 ? '••••' : `${token.slice(0, 10)}…`
}

async function presentSettings() {
  const [settings, status] = await Promise.all([getFleetSharing(), getFleetSharingStatus()])
  const { token, ...rest } = settings
  return { ...rest, tokenSet: !!token, tokenPreview: mask(token), status }
}

router.get('/settings', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    res.json(await presentSettings())
  } catch (error) {
    console.error('Get fleet settings error:', error)
    res.status(500).json({ error: 'Failed to read fleet settings' })
  }
})

const putSchema = z.object({
  enabled: z.boolean().optional(),
  hubUrl: z.string().trim().url('Hub URL must be a full URL, e.g. https://hub.example.com').or(z.literal('')).optional(),
  /** Omit to keep the stored token; empty string clears it. */
  token: z.string().trim().max(200).optional(),
  instanceName: z.string().trim().max(80).optional(),
  includeMachines: z.boolean().optional(),
  intervalMinutes: z.number().int().min(5).max(1440).optional(),
})

router.put('/settings', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    const input = putSchema.parse(req.body)
    const current = await getFleetSharing()
    const next = fleetSharingSchema.parse({
      ...DEFAULT_FLEET_SHARING,
      ...current,
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
    })
    if (next.enabled && (!next.hubUrl || !next.token)) {
      return res.status(400).json({ error: 'A hub URL and token are required before sharing can be enabled' })
    }
    await writeSetting('fleetSharing', next)
    res.json(await presentSettings())
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    console.error('Update fleet settings error:', error)
    res.status(500).json({ error: 'Failed to save fleet settings' })
  }
})

// Exactly what would be sent, so an admin can read it before opting in.
router.get('/preview', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    res.json(await buildFleetReport())
  } catch (error) {
    console.error('Fleet preview error:', error)
    res.status(500).json({ error: 'Failed to build report' })
  }
})

router.post('/send', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    const result = await sendFleetReport()
    res.status(result.ok ? 200 : 502).json(result)
  } catch (error) {
    console.error('Fleet send error:', error)
    res.status(500).json({ error: 'Failed to send report' })
  }
})

export { router as fleetRouter }
