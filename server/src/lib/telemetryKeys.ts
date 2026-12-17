import { createHash, randomBytes } from 'crypto'

/**
 * Per-machine telemetry keys. The plaintext `dtk_...` is shown once to the
 * admin and lives on the robot; Dash keeps only its SHA-256 and a short
 * prefix for display.
 */
export const TELEMETRY_KEY_PREFIX = 'dtk_'

export function generateTelemetryKey(): { key: string; hash: string; prefix: string } {
  const key = TELEMETRY_KEY_PREFIX + randomBytes(24).toString('base64url')
  return { key, hash: hashTelemetryKey(key), prefix: key.slice(0, TELEMETRY_KEY_PREFIX.length + 6) }
}

export function hashTelemetryKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

export function looksLikeTelemetryKey(value: string | undefined | null): value is string {
  return typeof value === 'string' && value.startsWith(TELEMETRY_KEY_PREFIX) && value.length > TELEMETRY_KEY_PREFIX.length + 10
}
