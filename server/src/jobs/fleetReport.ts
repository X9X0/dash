import { getFleetSharing, getFleetSharingStatus } from '../lib/settings.js'
import { sendFleetReport } from '../lib/fleet.js'

// Sends this instance's fleet report to its hub on the configured interval.
// Settings are re-read every tick so an admin's change applies without a
// restart, and nothing is sent unless sharing is enabled.

const TICK_MS = 60 * 1000
let timer: NodeJS.Timeout | null = null
let running = false

export async function fleetReportTick(now = new Date()): Promise<boolean> {
  if (running) return false
  running = true
  try {
    const cfg = await getFleetSharing()
    if (!cfg.enabled || !cfg.hubUrl || !cfg.token) return false
    const status = await getFleetSharingStatus()
    const last = status.lastAttemptAt ? Date.parse(status.lastAttemptAt) : 0
    if (now.getTime() - last < cfg.intervalMinutes * 60 * 1000 * 0.9) return false
    const result = await sendFleetReport(cfg)
    if (result.ok) console.log(`[FleetReport] Report sent to ${cfg.hubUrl}`)
    else console.warn(`[FleetReport] ${result.error}`)
    return true
  } catch (error) {
    console.error('[FleetReport] Error:', error)
    return false
  } finally {
    running = false
  }
}

export function startFleetReport(): void {
  if (timer) return
  console.log('[FleetReport] Ready (sends only when fleet sharing is enabled in Settings → Sharing)')
  timer = setInterval(() => void fleetReportTick(), TICK_MS)
  timer.unref()
}

export function stopFleetReport(): void {
  if (timer) clearInterval(timer)
  timer = null
}
