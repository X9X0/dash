import { createHash, randomBytes } from 'crypto'

/** Tokens a hub issues to each reporting instance (dhub_…). Only the hash is stored. */
export const HUB_TOKEN_PREFIX = 'dhub_'

export function generateHubToken(): { token: string; hash: string; prefix: string } {
  const token = HUB_TOKEN_PREFIX + randomBytes(24).toString('base64url')
  return { token, hash: hashHubToken(token), prefix: token.slice(0, HUB_TOKEN_PREFIX.length + 6) }
}

export function hashHubToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function looksLikeHubToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.startsWith(HUB_TOKEN_PREFIX) && value.length > HUB_TOKEN_PREFIX.length + 10
}
