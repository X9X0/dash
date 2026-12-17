import { spawn, execFile } from 'child_process'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join } from 'path'
import { dataDir, projectRoot } from './paths.js'
import { isGitCheckout, runGit } from './git.js'
import { getVersionInfo } from './version.js'

// =============================================================================
// Update check: compares the checkout with its remote branch
// =============================================================================

export interface UpstreamCommit {
  hash: string
  subject: string
  date: string
}

export interface UpdateCheck {
  /** False when the install is not a git checkout (nothing to compare against). */
  supported: boolean
  branch: string | null
  currentCommit: string | null
  latestCommit: string | null
  /** Commits on origin/<branch> that are not in HEAD. */
  behind: number
  /** Newest first, capped at 30. */
  commits: UpstreamCommit[]
  checkedAt: string
  /** Set when the check itself failed (no network, no remote, ...). */
  error: string | null
}

const CHECK_CACHE_MS = 10 * 60 * 1000
let lastCheck: UpdateCheck | null = null
let inflight: Promise<UpdateCheck> | null = null

/**
 * Fetch from origin and report how far behind the deployed branch is. Results
 * are cached for ten minutes unless `force` is set; concurrent callers share
 * one fetch.
 */
export function checkForUpdates(force = false): Promise<UpdateCheck> {
  if (!force && lastCheck && Date.now() - Date.parse(lastCheck.checkedAt) < CHECK_CACHE_MS) {
    return Promise.resolve(lastCheck)
  }
  if (inflight) return inflight

  inflight = runCheck().finally(() => {
    inflight = null
  })
  return inflight
}

async function runCheck(): Promise<UpdateCheck> {
  const checkedAt = new Date().toISOString()
  const result: UpdateCheck = {
    supported: isGitCheckout(),
    branch: null,
    currentCommit: null,
    latestCommit: null,
    behind: 0,
    commits: [],
    checkedAt,
    error: null,
  }

  if (!result.supported) {
    result.error = 'Not a git checkout; install updates manually.'
    lastCheck = result
    return result
  }

  try {
    const branch = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'])
    if (branch === 'HEAD') {
      throw new Error('Detached HEAD: check out a branch to receive updates.')
    }
    result.branch = branch
    result.currentCommit = await runGit(['rev-parse', 'HEAD'])

    // Network step. 60s is generous for a slow link but bounded.
    await runGit(['fetch', '--quiet', 'origin', branch], 60_000)

    result.latestCommit = await runGit(['rev-parse', `origin/${branch}`])
    result.behind = parseInt(await runGit(['rev-list', '--count', `HEAD..origin/${branch}`]), 10) || 0

    if (result.behind > 0) {
      // Unit separator between fields so subjects may contain any printable text.
      const raw = await runGit(['log', '--format=%H%x1f%s%x1f%cI', '-n', '30', `HEAD..origin/${branch}`])
      result.commits = raw
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [hash, subject, date] = line.split('\x1f')
          return { hash, subject: subject ?? '', date: date ?? '' }
        })
    }
  } catch (error) {
    result.error = (error as Error).message
  }

  lastCheck = result
  return result
}

/** Last check result without triggering a new one. */
export function lastUpdateCheck(): UpdateCheck | null {
  return lastCheck
}

// =============================================================================
// Running an update: scripts/update.sh --unattended, detached from this process
// =============================================================================

export type UpdateStatus = 'running' | 'restarting' | 'success' | 'failed'

/**
 * Written to <dataDir>/update-state.json. The server writes the first version
 * when it launches the script; the script then owns the file and rewrites it
 * at every step (see write_state in scripts/update.sh).
 */
export interface UpdateState {
  status: UpdateStatus
  step: string
  pid: number | null
  triggeredBy: string
  startedAt: string
  finishedAt: string | null
  fromCommit: string | null
  toCommit: string | null
  backupFile: string | null
  restarted: boolean
  error: string | null
  /** True when the server derived the final status (script ended without writing one). */
  inferred?: boolean
}

export const UPDATE_STATE_FILE = join(dataDir, 'update-state.json')
export const UPDATE_LOG_FILE = join(dataDir, 'update.log')
const UPDATE_SCRIPT = join(projectRoot, 'scripts', 'update.sh')

/** Longest an update is believed to still be running without a live process. */
const STALE_AFTER_MS = 60 * 60 * 1000

function pidAlive(pid: number | null): boolean {
  if (!pid || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process exists but belongs to someone else: still alive.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function writeState(state: UpdateState): void {
  writeFileSync(UPDATE_STATE_FILE, JSON.stringify(state, null, 2) + '\n')
}

/**
 * Current update state. When the script was killed before it could record a
 * result (for example by the service restart it asked for, on a unit without
 * KillMode=process), the outcome is inferred: a HEAD that moved on from
 * `fromCommit` means the update went through.
 */
export async function readUpdateState(): Promise<UpdateState | null> {
  if (!existsSync(UPDATE_STATE_FILE)) return null

  let state: UpdateState
  try {
    state = JSON.parse(readFileSync(UPDATE_STATE_FILE, 'utf8')) as UpdateState
  } catch {
    return null
  }

  const active = state.status === 'running' || state.status === 'restarting'
  if (!active) return state

  const stale = Date.now() - Date.parse(state.startedAt) > STALE_AFTER_MS
  if (pidAlive(state.pid) && !stale) return state

  // No live process: work out what happened.
  const version = await getVersionInfo()
  const moved = !!state.fromCommit && !!version.commit && state.fromCommit !== version.commit
  const inferred: UpdateState = {
    ...state,
    inferred: true,
    finishedAt: state.finishedAt ?? new Date().toISOString(),
  }
  if (state.status === 'restarting' || moved) {
    // The build finished and the service came back on the new code.
    inferred.status = 'success'
    inferred.restarted = true
    inferred.toCommit = inferred.toCommit ?? version.commit
  } else {
    inferred.status = 'failed'
    inferred.error = inferred.error ?? `The update process ended during "${state.step}" without reporting a result. See the log.`
  }
  // Persist so the inference is not redone on every poll.
  try {
    writeState(inferred)
  } catch {
    // Read-only data dir: fine, the caller still gets the inferred state.
  }
  return inferred
}

/** Last `maxLines` lines of the update log (empty string when there is none). */
export function readUpdateLog(maxLines = 300): string {
  if (!existsSync(UPDATE_LOG_FILE)) return ''
  try {
    const text = readFileSync(UPDATE_LOG_FILE, 'utf8')
    const lines = text.split('\n')
    return lines.slice(Math.max(0, lines.length - maxLines)).join('\n')
  } catch {
    return ''
  }
}

export interface UpdateCapability {
  /** Whether POST /api/system/update may be used at all. */
  available: boolean
  /** Why it is not available (shown to the admin with manual instructions). */
  reasons: string[]
  /** It is available, but with caveats (e.g. the service will not auto-restart). */
  warnings: string[]
  /** True when a dash systemd unit exists on this host. */
  hasService: boolean
  /** True when the service user may restart the unit without a password. */
  canRestart: boolean
}

function execOk(cmd: string, args: string[], timeout = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, env: process.env }, (error) => resolve(!error))
  })
}

/** Whether a web-triggered update can run here, and how completely. */
export async function updateCapability(): Promise<UpdateCapability> {
  const cap: UpdateCapability = { available: true, reasons: [], warnings: [], hasService: false, canRestart: false }

  if (process.env.WEB_UPDATES === 'false') {
    cap.reasons.push('Web updates are disabled on this server (WEB_UPDATES=false in server/.env).')
  }
  if (process.platform !== 'linux') {
    cap.reasons.push('Web updates are only supported on Linux installs. On Windows run `git pull`, `npm install`, `npm run db:push` and `npm run build`, then restart the server.')
  }
  if (!isGitCheckout()) {
    cap.reasons.push('This install is not a git checkout, so there is nothing to pull from.')
  }
  if (!existsSync(UPDATE_SCRIPT)) {
    cap.reasons.push('scripts/update.sh is missing.')
  }

  cap.available = cap.reasons.length === 0
  if (!cap.available) return cap

  if (process.env.NODE_ENV !== 'production') {
    cap.warnings.push('The server is not running in production mode; the development process will not be restarted automatically.')
  }

  const [hasService, canRestart] = await Promise.all([
    execOk('systemctl', ['list-unit-files', 'dash.service']).then(async (ok) => {
      if (!ok) return false
      // list-unit-files exits 0 even when nothing matched; check the output.
      return new Promise<boolean>((resolve) => {
        execFile('systemctl', ['list-unit-files', 'dash.service'], { timeout: 5000 }, (err, stdout) => {
          resolve(!err && /^dash\.service/m.test(stdout.toString()))
        })
      })
    }),
    process.getuid?.() === 0 ? Promise.resolve(true) : execOk('sudo', ['-n', '-l', 'systemctl', 'restart', 'dash']),
  ])
  cap.hasService = hasService
  cap.canRestart = hasService && canRestart

  if (!hasService) {
    cap.warnings.push('No "dash" systemd service was found. The update will build the new version, but the server must be restarted by hand afterwards.')
  } else if (!canRestart) {
    cap.warnings.push('The service user is not allowed to restart the dash service (sudo rule missing). The update will build, but the server must be restarted by hand. Running ./scripts/update.sh once from a shell installs the rule.')
  }

  return cap
}

export class UpdateAlreadyRunningError extends Error {
  status = 409
  constructor() {
    super('An update is already in progress')
    this.name = 'UpdateAlreadyRunningError'
  }
}

export class UpdateUnavailableError extends Error {
  status = 400
  constructor(public reasons: string[]) {
    super(reasons[0] || 'Web updates are not available on this server')
    this.name = 'UpdateUnavailableError'
  }
}

/**
 * Launch scripts/update.sh --unattended as a detached process and return the
 * initial state. The script survives this server being restarted by it (the
 * systemd unit uses KillMode=process; see deploy.sh) and keeps writing the
 * state file, which GET /api/system/update/status reads.
 */
export async function startUpdate(triggeredBy: string): Promise<UpdateState> {
  const capability = await updateCapability()
  if (!capability.available) throw new UpdateUnavailableError(capability.reasons)

  const current = await readUpdateState()
  if (current && (current.status === 'running' || current.status === 'restarting')) {
    throw new UpdateAlreadyRunningError()
  }

  const version = await getVersionInfo()
  const state: UpdateState = {
    status: 'running',
    step: 'Starting update script',
    pid: null,
    triggeredBy,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    fromCommit: version.commit,
    toCommit: null,
    backupFile: null,
    restarted: false,
    error: null,
  }
  writeState(state)

  // The log is truncated for every run; the script appends to it from here on.
  const logFd = openSync(UPDATE_LOG_FILE, 'w')
  const nodeBin = dirname(process.execPath)
  const basePath = process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

  try {
    const child = spawn('bash', [UPDATE_SCRIPT, '--unattended'], {
      cwd: projectRoot,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: {
        ...process.env,
        // node/npm/npx must be reachable even when node lives outside the
        // minimal PATH systemd gives services (nvm, /opt installs, ...).
        PATH: basePath.split(':').includes(nodeBin) ? basePath : `${nodeBin}:${basePath}`,
        HOME: process.env.HOME || homedir(),
        NO_COLOR: '1',
        GIT_TERMINAL_PROMPT: '0',
        DASH_UPDATE_TRIGGERED_BY: triggeredBy,
      },
    })

    child.on('error', (error) => {
      console.error('[Updater] Failed to start update script:', error.message)
      writeState({
        ...state,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        error: `Could not start scripts/update.sh: ${error.message}`,
      })
    })
    child.unref()

    state.pid = child.pid ?? null
    writeState(state)
    console.log(`[Updater] Update started by ${triggeredBy} (pid ${state.pid})`)
  } finally {
    closeSync(logFd)
  }

  return state
}
