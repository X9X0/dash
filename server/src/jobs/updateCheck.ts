import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { dataDir } from '../lib/paths.js'
import { isGitCheckout } from '../lib/git.js'
import { checkForUpdates } from '../lib/updater.js'
import { notifyAdmins } from '../lib/notify.js'

// Periodically fetches from origin and tells admins (once per new upstream
// commit) that an update is waiting. UPDATE_CHECK_HOURS=0 disables it.

const STATE_FILE = join(dataDir, 'update-check.json')
const INITIAL_DELAY_MS = 2 * 60 * 1000

let timer: NodeJS.Timeout | null = null
let initial: NodeJS.Timeout | null = null

function intervalHours(): number {
  const raw = process.env.UPDATE_CHECK_HOURS
  if (raw === undefined || raw === '') return 6
  const hours = parseFloat(raw)
  return Number.isFinite(hours) && hours > 0 ? hours : 0
}

function readNotifiedCommit(): string | null {
  if (!existsSync(STATE_FILE)) return null
  try {
    const data = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { notifiedCommit?: string }
    return data.notifiedCommit ?? null
  } catch {
    return null
  }
}

function writeNotifiedCommit(commit: string): void {
  try {
    writeFileSync(STATE_FILE, JSON.stringify({ notifiedCommit: commit, at: new Date().toISOString() }, null, 2) + '\n')
  } catch (error) {
    console.warn('[UpdateCheck] Could not persist state:', (error as Error).message)
  }
}

async function runCheck(): Promise<void> {
  try {
    const result = await checkForUpdates(true)
    if (result.error) {
      console.warn('[UpdateCheck] Check failed:', result.error)
      return
    }
    if (result.behind === 0 || !result.latestCommit) return

    if (readNotifiedCommit() === result.latestCommit) return

    const newest = result.commits[0]
    const plural = result.behind === 1 ? 'commit' : 'commits'
    await notifyAdmins({
      type: 'update_available',
      title: 'Dash update available',
      message:
        `${result.behind} new ${plural} on ${result.branch}` +
        (newest ? `: "${newest.subject}"` : '') +
        '. Open Settings → System to review and install.',
    })
    writeNotifiedCommit(result.latestCommit)
    console.log(`[UpdateCheck] ${result.behind} new ${plural} available (${result.latestCommit.slice(0, 7)}); admins notified`)
  } catch (error) {
    console.error('[UpdateCheck] Unexpected error:', error)
  }
}

export function startUpdateCheck(): void {
  const hours = intervalHours()
  if (hours === 0) {
    console.log('[UpdateCheck] Disabled (UPDATE_CHECK_HOURS=0)')
    return
  }
  if (!isGitCheckout()) {
    console.log('[UpdateCheck] Not a git checkout; periodic update check disabled')
    return
  }

  console.log(`[UpdateCheck] Checking origin every ${hours}h`)
  // Short delay so a restart storm (or dev hot reload) does not hammer the remote.
  initial = setTimeout(() => {
    initial = null
    void runCheck()
    timer = setInterval(() => void runCheck(), hours * 60 * 60 * 1000)
    timer.unref()
  }, INITIAL_DELAY_MS)
  initial.unref()
}

export function stopUpdateCheck(): void {
  if (initial) clearTimeout(initial)
  if (timer) clearInterval(timer)
  initial = null
  timer = null
}
