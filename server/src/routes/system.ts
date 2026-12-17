import { Router } from 'express'
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js'
import { getVersionInfo } from '../lib/version.js'
import {
  checkForUpdates,
  readUpdateLog,
  readUpdateState,
  startUpdate,
  updateCapability,
  UpdateAlreadyRunningError,
  UpdateUnavailableError,
} from '../lib/updater.js'

const router = Router()

// Version identity of the running server (shown in the sidebar footer).
router.get('/version', authenticate, async (req: AuthRequest, res) => {
  try {
    res.json(await getVersionInfo())
  } catch (error) {
    console.error('Get version error:', error)
    res.status(500).json({ error: 'Failed to read version' })
  }
})

// Is a newer commit available on origin/<branch>? Cached for ten minutes
// unless ?refresh=true. Admin only: it reveals the deployment's git state and
// triggers a network fetch.
router.get('/update-check', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const refresh = req.query.refresh === 'true'
    res.json(await checkForUpdates(refresh))
  } catch (error) {
    console.error('Update check error:', error)
    res.status(500).json({ error: 'Failed to check for updates' })
  }
})

// Everything the System settings tab needs in one round trip.
router.get('/update/status', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const [version, capability, state] = await Promise.all([getVersionInfo(), updateCapability(), readUpdateState()])
    res.json({
      version,
      capability,
      state,
      log: readUpdateLog(),
    })
  } catch (error) {
    console.error('Update status error:', error)
    res.status(500).json({ error: 'Failed to read update status' })
  }
})

// Start scripts/update.sh --unattended. Returns 202 with the initial state;
// the client polls /update/status until it reaches success or failed.
router.post('/update', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const state = await startUpdate(`${req.user!.name} <${req.user!.email}>`)
    res.status(202).json(state)
  } catch (error) {
    if (error instanceof UpdateAlreadyRunningError) {
      return res.status(409).json({ error: error.message })
    }
    if (error instanceof UpdateUnavailableError) {
      return res.status(400).json({ error: error.message, reasons: error.reasons })
    }
    console.error('Start update error:', error)
    res.status(500).json({ error: 'Failed to start update' })
  }
})

export { router as systemRouter }
