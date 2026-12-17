import { readFileSync } from 'fs'
import { join } from 'path'
import { projectRoot } from './paths.js'
import { isGitCheckout, runGit } from './git.js'

export interface VersionInfo {
  /** Version from the root package.json. */
  version: string
  /** Full commit hash of the checkout, null when not a git checkout. */
  commit: string | null
  shortCommit: string | null
  branch: string | null
  /** ISO timestamp of the current commit. */
  commitDate: string | null
  nodeVersion: string
  platform: string
  /** When this server process started. */
  startedAt: string
}

const startedAt = new Date().toISOString()

function packageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as { version?: string }
    return pkg.version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

let cached: VersionInfo | null = null

/**
 * Version identity of the running server. The git part is read once at first
 * use: the checkout cannot change underneath a running process without the
 * update script restarting it.
 */
export async function getVersionInfo(): Promise<VersionInfo> {
  if (cached) return cached

  const info: VersionInfo = {
    version: packageVersion(),
    commit: null,
    shortCommit: null,
    branch: null,
    commitDate: null,
    nodeVersion: process.version,
    platform: process.platform,
    startedAt,
  }

  if (isGitCheckout()) {
    try {
      const [commit, branch, commitDate] = await Promise.all([
        runGit(['rev-parse', 'HEAD']),
        runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
        runGit(['log', '-1', '--format=%cI']),
      ])
      info.commit = commit
      info.shortCommit = commit.slice(0, 7)
      info.branch = branch === 'HEAD' ? null : branch
      info.commitDate = commitDate || null
    } catch (error) {
      console.warn('[Version] Could not read git metadata:', (error as Error).message)
    }
  }

  cached = info
  return info
}

/** "1.0.0 (abc1234)" style label for logs and issue bodies. */
export function versionLabel(info: VersionInfo): string {
  const parts = [info.version]
  if (info.shortCommit) parts.push(`(${info.shortCommit}${info.branch ? `, ${info.branch}` : ''})`)
  return parts.join(' ')
}
