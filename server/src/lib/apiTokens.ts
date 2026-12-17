import { createHash, randomBytes } from 'crypto'
import { prisma } from './prisma.js'

/**
 * Personal access tokens. `dpat_<random>` is shown once; Dash keeps the
 * SHA-256. Resolving a token yields the owning user plus the token's own
 * constraints (read-only, expiry).
 */
export const API_TOKEN_PREFIX = 'dpat_'

export function looksLikeApiToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.startsWith(API_TOKEN_PREFIX) && value.length > API_TOKEN_PREFIX.length + 10
}

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function generateApiToken(): { token: string; hash: string; prefix: string } {
  const token = API_TOKEN_PREFIX + randomBytes(32).toString('base64url')
  return { token, hash: hashApiToken(token), prefix: token.slice(0, API_TOKEN_PREFIX.length + 6) }
}

export interface ResolvedToken {
  tokenId: string
  readOnly: boolean
  user: { id: string; email: string; name: string; role: string }
}

/** Throttle lastUsedAt writes to one per token per minute. */
const lastTouched = new Map<string, number>()

export async function resolveApiToken(token: string): Promise<ResolvedToken | null> {
  const row = await prisma.apiToken.findUnique({
    where: { tokenHash: hashApiToken(token) },
    select: {
      id: true,
      readOnly: true,
      expiresAt: true,
      user: { select: { id: true, email: true, name: true, role: true } },
    },
  })
  if (!row) return null
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null

  const now = Date.now()
  if ((lastTouched.get(row.id) ?? 0) < now - 60_000) {
    lastTouched.set(row.id, now)
    prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } }).catch(() => {})
  }

  return { tokenId: row.id, readOnly: row.readOnly, user: row.user }
}
