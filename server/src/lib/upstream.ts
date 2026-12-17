import type { Feedback } from '@prisma/client'
import type { VersionInfo } from './version.js'
import { versionLabel } from './version.js'

/**
 * Forwarding feedback to the base repository.
 *
 * Two modes, chosen by configuration:
 *  - manual (default): the server builds a pre-filled "new issue" URL and the
 *    admin's browser opens it. The admin is logged in to GitHub as themselves,
 *    reviews the text in GitHub's form, and submits. No secret on the server.
 *  - api: GITHUB_TOKEN is set, so the server creates the issue directly and
 *    stores the resulting URL on the feedback item.
 */

export const DEFAULT_UPSTREAM_REPO = 'X9X0/dash'
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

export function upstreamRepo(): string {
  const configured = process.env.UPSTREAM_REPO?.trim()
  if (configured && REPO_PATTERN.test(configured)) return configured
  if (configured) console.warn(`[Upstream] Ignoring invalid UPSTREAM_REPO "${configured}"; using ${DEFAULT_UPSTREAM_REPO}`)
  return DEFAULT_UPSTREAM_REPO
}

export type UpstreamMode = 'api' | 'manual'

export function upstreamMode(): UpstreamMode {
  return process.env.GITHUB_TOKEN?.trim() ? 'api' : 'manual'
}

export interface FeedbackContext {
  page?: string
  userAgent?: string
  version?: string
  commit?: string
}

export function parseContext(json: string | null | undefined): FeedbackContext {
  if (!json) return {}
  try {
    const parsed: unknown = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object') return {}
    const obj = parsed as Record<string, unknown>
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
    return { page: str(obj.page), userAgent: str(obj.userAgent), version: str(obj.version), commit: str(obj.commit) }
  } catch {
    return {}
  }
}

export const TYPE_LABELS: Record<string, string> = { feature: 'Feature request', bug: 'Bug report' }

export function issueLabels(type: string): string[] {
  return type === 'bug' ? ['bug'] : ['enhancement']
}

/**
 * Default issue text. Deliberately contains no personal data about the
 * submitter (no name, no email): only what the upstream project needs to act.
 */
export function buildIssue(feedback: Feedback, version: VersionInfo): { title: string; body: string } {
  const context = parseContext(feedback.context)
  const typeLabel = TYPE_LABELS[feedback.type] ?? feedback.type
  const lines = [
    feedback.description.trim(),
    '',
    '---',
    '_Submitted through the in-app feedback form of a self-hosted Dash instance and forwarded by its administrator._',
    `- Type: ${typeLabel}`,
    `- Dash version where it was reported: ${context.version ? `${context.version}${context.commit ? ` (${context.commit})` : ''}` : versionLabel(version)}`,
  ]
  if (feedback.type === 'bug') {
    if (context.page) lines.push(`- Page: \`${context.page}\``)
    if (context.userAgent) lines.push(`- Browser: ${context.userAgent}`)
  }
  return { title: feedback.title.trim(), body: lines.join('\n') }
}

/** GitHub rejects very long URLs; keep the whole thing comfortably under 8 KB. */
const MAX_URL_BODY_CHARS = 6000

export function newIssueUrl(repo: string, title: string, body: string, labels: string[]): string {
  let text = body
  if (text.length > MAX_URL_BODY_CHARS) {
    text = text.slice(0, MAX_URL_BODY_CHARS) + '\n\n_(truncated; see the Dash instance for the full text)_'
  }
  const params = new URLSearchParams({ title, body: text })
  if (labels.length) params.set('labels', labels.join(','))
  return `https://github.com/${repo}/issues/new?${params.toString()}`
}

export interface CreatedIssue {
  url: string
  number: number
}

/** Create the issue through the GitHub REST API (api mode only). */
export async function createIssue(repo: string, title: string, body: string, labels: string[]): Promise<CreatedIssue> {
  const token = process.env.GITHUB_TOKEN?.trim()
  if (!token) throw new Error('GITHUB_TOKEN is not configured')

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'dash-feedback',
      },
      body: JSON.stringify({ title, body, labels }),
    })

    if (!resp.ok) {
      let detail = `${resp.status} ${resp.statusText}`
      try {
        const data = (await resp.json()) as { message?: string }
        if (data.message) detail = `${detail}: ${data.message}`
      } catch {
        // non-JSON error body
      }
      throw new Error(`GitHub API error ${detail}`)
    }

    const data = (await resp.json()) as { html_url: string; number: number }
    return { url: data.html_url, number: data.number }
  } finally {
    clearTimeout(timeout)
  }
}
