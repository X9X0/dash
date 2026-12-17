import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { projectRoot } from './paths.js'

/** True when the app runs from a git checkout (the deploy scripts' install method). */
export function isGitCheckout(): boolean {
  return existsSync(join(projectRoot, '.git'))
}

/**
 * Run a git command in the project root and return trimmed stdout. Rejects on a
 * non-zero exit, a missing git binary, or when the timeout elapses. Credential
 * prompts are disabled so a private remote without stored credentials fails
 * fast instead of hanging a background job forever.
 */
export function runGit(args: string[], timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd: projectRoot,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || error.message || '').toString().trim()
          reject(new Error(detail || `git ${args[0]} failed`))
          return
        }
        resolve(stdout.toString().trim())
      }
    )
  })
}
