import { Request, Response, NextFunction } from 'express'
import { prisma } from '../lib/prisma.js'
import { verifyToken } from '../lib/jwt.js'
import { looksLikeApiToken, resolveApiToken } from '../lib/apiTokens.js'

export interface AuthRequest extends Request {
  user?: {
    id: string
    email: string
    name: string
    role: string
  }
  /** How the request was authenticated: a login session or a personal access token. */
  auth?: { kind: 'session' } | { kind: 'token'; tokenId: string; readOnly: boolean }
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Personal access tokens (dpat_…) are accepted wherever a session token is.
 * Returns true when the request was handled (authenticated or rejected).
 */
async function tryApiToken(req: AuthRequest, res: Response, token: string): Promise<boolean> {
  if (!looksLikeApiToken(token)) return false
  const resolved = await resolveApiToken(token)
  if (!resolved) {
    res.status(401).json({ error: 'Invalid or expired API token' })
    return true
  }
  if (resolved.readOnly && !READ_METHODS.has(req.method)) {
    res.status(403).json({ error: 'This API token is read-only' })
    return true
  }
  req.user = resolved.user
  req.auth = { kind: 'token', tokenId: resolved.tokenId, readOnly: resolved.readOnly }
  return true
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization
  return header?.startsWith('Bearer ') ? header.substring(7) : null
}

async function loadUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true },
  })
}

/**
 * Standard API authentication: a login token in the Authorization header.
 *
 * Tokens are deliberately NOT accepted from the query string here. URLs end up
 * in proxy access logs, browser history and Referer headers, and a login token
 * is valid for 7 days. Routes that must be loadable from an <img> tag use
 * `authenticateMedia` with a short-lived media token instead.
 */
export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const token = bearerToken(req)
    if (!token) {
      return res.status(401).json({ error: 'No token provided' })
    }

    if (await tryApiToken(req, res, token)) {
      return req.user ? next() : undefined
    }

    const decoded = verifyToken(token)
    if (decoded.scope === 'media') {
      return res.status(401).json({ error: 'Invalid token' })
    }

    const user = await loadUser(decoded.userId)
    if (!user) {
      return res.status(401).json({ error: 'User not found' })
    }

    req.user = user
    req.auth = { kind: 'session' }
    next()
  } catch {
    return res.status(401).json({ error: 'Invalid token' })
  }
}

/** Refuses personal access tokens: for actions that must come from a logged-in person. */
export const requireSession = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.auth?.kind === 'token') {
    return res.status(403).json({ error: 'This action requires a logged-in session, not an API token' })
  }
  next()
}

/**
 * Authentication for media routes (camera snapshots/streams, thumbnails) that
 * browsers request via <img src> and therefore cannot send headers for.
 * Accepts either a normal bearer header, or a media-scoped token (15 minute
 * lifetime, issued by GET /api/auth/media-token) in `?token=`.
 */
export const authenticateMedia = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const header = bearerToken(req)
    const query = typeof req.query.token === 'string' ? req.query.token : null
    const token = header ?? query
    if (!token) {
      return res.status(401).json({ error: 'No token provided' })
    }

    if (header && (await tryApiToken(req, res, header))) {
      return req.user ? next() : undefined
    }

    const decoded = verifyToken(token)
    // Only short-lived media tokens may travel in the URL.
    if (!header && decoded.scope !== 'media') {
      return res.status(401).json({ error: 'Invalid token' })
    }

    const user = await loadUser(decoded.userId)
    if (!user) {
      return res.status(401).json({ error: 'User not found' })
    }

    req.user = user
    req.auth = { kind: 'session' }
    next()
  } catch {
    return res.status(401).json({ error: 'Invalid token' })
  }
}

export const requireRole = (...roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Not authenticated' })
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' })
    }

    next()
  }
}

export const requireOperator = requireRole('admin', 'operator')
export const requireAdmin = requireRole('admin')
