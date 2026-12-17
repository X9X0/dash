import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import { z } from 'zod'
import { execFile } from 'child_process'
import { promisify } from 'util'
import dns from 'dns'
import net from 'net'
import { authenticate, requireAdmin, requireOperator, AuthRequest } from '../middleware/auth.js'
import { upload } from '../middleware/upload.js'
import { round2 } from '../lib/hours.js'
import { pingHost, isSafeHostTarget } from '../lib/ping.js'
import { isForeignKeyError, isNotFoundError, parseDate } from '../lib/errors.js'
import { UPLOAD_REF, parseAttachmentList, parseRefList, removeUploadedFiles, requestUploads } from '../lib/files.js'
import { generateTelemetryKey } from '../lib/telemetryKeys.js'
import { EVENT_LEVELS, eventInclude, recordMachineEvents, serializeEvent } from '../lib/events.js'

// External commands are run with execFile (argument array, no shell) and only
// ever receive targets that passed isSafeHostTarget(). Hostnames here can come
// from user input or from names other LAN devices advertise about themselves.
const execFileAsync = promisify(execFile)
const dnsLookup = promisify(dns.lookup)
const dnsReverse = promisify(dns.reverse)

// --- DNS Resolution Cache ---
interface DnsCacheEntry {
  resolvedIP: string | null
  resolvedHostname: string | null
  timestamp: number
}
const dnsCache = new Map<string, DnsCacheEntry>()
const DNS_CACHE_TTL = 5 * 60 * 1000 // 5 minutes
const DNS_TIMEOUT = 2000 // 2 seconds max for any DNS operation

// --- Ping Result Cache ---
interface PingCacheEntry {
  reachable: boolean
  hostnameReachable: boolean | null
  resolvedIP: string | null
  resolvedHostname: string | null
  timestamp: number
}
const pingCache = new Map<string, PingCacheEntry>()
const PING_CACHE_TTL = 10 * 1000 // 10 seconds

// Clean expired cache entries periodically
setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of dnsCache) {
    if (now - entry.timestamp > DNS_CACHE_TTL) dnsCache.delete(key)
  }
  for (const [key, entry] of pingCache) {
    if (now - entry.timestamp > PING_CACHE_TTL) pingCache.delete(key)
  }
}, 60 * 1000).unref() // Clean every minute; never keeps the process alive on its own

// Check if a string is an IP address using Node's built-in net module
function isIPAddress(str: string): boolean {
  return net.isIP(str) !== 0
}

// Wrap a promise with a timeout
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ])
}

// Try to resolve hostname from IP using platform commands (nbtstat, ping -a)
// This works on Windows LANs where DNS PTR records don't exist
async function resolveHostnameViaSystem(ip: string): Promise<string | null> {
  if (!isSafeHostTarget(ip)) return null
  const isWindows = process.platform === 'win32'
  try {
    if (isWindows) {
      // Try nbtstat first (NetBIOS name resolution - works on most Windows LANs)
      try {
        const { stdout } = await execFileAsync('nbtstat', ['-A', ip], { timeout: 3000 })
        const match = stdout.match(/<00>\s+UNIQUE\s+Registered\s+(\S+)/i) ||
                      stdout.match(/^\s*(\S+)\s+<00>/m)
        if (match?.[1] && match[1] !== ip) {
          return match[1].trim().toLowerCase()
        }
      } catch {
        // nbtstat failed, try ping -a
      }

      // Try ping -a (asks Windows to resolve the name)
      try {
        const { stdout } = await execFileAsync('ping', ['-a', '-n', '1', '-w', '1000', ip], { timeout: 3000 })
        const match = stdout.match(/Pinging\s+(\S+)\s+\[/)
        if (match?.[1] && match[1] !== ip) {
          return match[1].trim().toLowerCase()
        }
      } catch {
        // ping -a also failed
      }
    } else {
      // On Linux/Mac, try multiple reverse resolution strategies

      // Strategy 1: host command (standard reverse DNS)
      try {
        const { stdout } = await execFileAsync('host', [ip], { timeout: 3000 })
        const match = stdout.match(/domain name pointer\s+(\S+)/i)
        if (match?.[1]) {
          return match[1].replace(/\.$/, '').replace(/\.local$/, '').toLowerCase()
        }
      } catch {
        // host command failed
      }

      // Strategy 2: nmblookup (Samba NetBIOS - equivalent of Windows nbtstat)
      try {
        const { stdout } = await execFileAsync('nmblookup', ['-A', ip], { timeout: 3000 })
        const match = stdout.match(/^\s+(\S+)\s+<00>\s+-\s+.*<ACTIVE>/mi)
        if (match?.[1] && match[1] !== ip) {
          return match[1].trim().toLowerCase()
        }
      } catch {
        // nmblookup not installed or failed
      }

      // Strategy 3: avahi-resolve-address (mDNS/Bonjour)
      try {
        const { stdout } = await execFileAsync('avahi-resolve-address', [ip], { timeout: 3000 })
        const match = stdout.match(/\s+(\S+)\s*$/)
        if (match?.[1] && match[1] !== ip) {
          return match[1].replace(/\.$/, '').replace(/\.local$/, '').trim().toLowerCase()
        }
      } catch {
        // avahi-resolve not installed or failed
      }
    }
  } catch {
    // All system resolution attempts failed
  }
  return null
}

// Try to resolve IP from hostname using platform commands
async function resolveIPViaSystem(hostname: string): Promise<string | null> {
  if (!isSafeHostTarget(hostname)) return null
  const isWindows = process.platform === 'win32'
  try {
    if (isWindows) {
      // Try nslookup first
      try {
        const { stdout } = await execFileAsync('nslookup', [hostname], { timeout: 3000 })
        // nslookup output: look for the address after the "Name:" line
        const lines = stdout.split('\n')
        let foundName = false
        for (const line of lines) {
          if (foundName && line.match(/Address/i)) {
            const match = line.match(/Address\S*:\s*(\S+)/)
            if (match?.[1] && net.isIP(match[1])) {
              return match[1]
            }
          }
          if (line.match(/Name/i)) foundName = true
        }
      } catch {
        // nslookup failed
      }

      // Try ping -a (uses LLMNR/mDNS which works on LANs where DNS doesn't)
      // Output: "Pinging hostname.domain [192.168.1.1] with 32 bytes of data:"
      try {
        const { stdout } = await execFileAsync('ping', ['-a', '-n', '1', '-w', '1000', hostname], { timeout: 3000 })
        const match = stdout.match(/Pinging\s+\S+\s+\[(\S+)\]/)
        if (match?.[1] && net.isIP(match[1])) {
          return match[1]
        }
      } catch {
        // ping -a failed
      }
    } else {
      // Strategy 1: getent hosts
      try {
        const { stdout } = await execFileAsync('getent', ['hosts', hostname], { timeout: 3000 })
        const match = stdout.match(/^(\S+)/)
        if (match?.[1] && net.isIP(match[1])) {
          return match[1]
        }
      } catch {
        // getent failed
      }

      // Strategy 2: nmblookup (NetBIOS forward lookup)
      try {
        const { stdout } = await execFileAsync('nmblookup', [hostname], { timeout: 3000 })
        const match = stdout.match(/^(\S+)\s+\S+<00>/m)
        if (match?.[1] && net.isIP(match[1])) {
          return match[1]
        }
      } catch {
        // nmblookup not installed or failed
      }

      // Strategy 3: ping with .local suffix (mDNS - common on Linux LANs)
      // Linux ping output: "PING hostname.local (192.168.1.1) ..."
      if (!hostname.endsWith('.local')) {
        try {
          const { stdout } = await execFileAsync('ping', ['-c', '1', '-W', '1', `${hostname}.local`], { timeout: 3000 })
          const match = stdout.match(/PING\s+\S+\s+\((\S+)\)/)
          if (match?.[1] && net.isIP(match[1])) {
            return match[1]
          }
        } catch {
          // ping with .local failed
        }
      }

      // Strategy 4: ping without .local (system resolver)
      try {
        const { stdout } = await execFileAsync('ping', ['-c', '1', '-W', '1', hostname], { timeout: 3000 })
        const match = stdout.match(/PING\s+\S+\s+\((\S+)\)/)
        if (match?.[1] && net.isIP(match[1])) {
          return match[1]
        }
      } catch {
        // ping failed
      }
    }
  } catch {
    // All system resolution attempts failed
  }
  return null
}

// Resolve hostname to IP or do reverse lookup, with caching and fallbacks
// machineNameHint: optional machine name to try as hostname when reverse DNS fails
async function resolveAddress(address: string, machineNameHint?: string): Promise<{ resolvedIP: string | null; resolvedHostname: string | null }> {
  // Check cache first
  const cached = dnsCache.get(address)
  if (cached && Date.now() - cached.timestamp < DNS_CACHE_TTL) {
    return { resolvedIP: cached.resolvedIP, resolvedHostname: cached.resolvedHostname }
  }

  let resolvedIP: string | null = null
  let resolvedHostname: string | null = null

  if (!isSafeHostTarget(address)) {
    console.warn(`[DNS] Skipping invalid address: ${JSON.stringify(address)}`)
    dnsCache.set(address, { resolvedIP, resolvedHostname, timestamp: Date.now() })
    return { resolvedIP, resolvedHostname }
  }

  try {
    if (isIPAddress(address)) {
      resolvedIP = address

      // Strategy 1: Try dns.reverse() with timeout
      try {
        const hostnames = await withTimeout(
          dnsReverse(address),
          DNS_TIMEOUT,
          [] as string[]
        )
        if (hostnames.length > 0 && hostnames[0]) {
          resolvedHostname = hostnames[0].replace(/\.local$/, '').toLowerCase()
        }
      } catch {
        // dns.reverse() failed (common - many networks lack PTR records)
      }

      // Strategy 2: If dns.reverse() failed, try system-level resolution
      if (!resolvedHostname) {
        resolvedHostname = await resolveHostnameViaSystem(address)
      }

      // Strategy 3: If all reverse lookups failed and we have a machine name hint,
      // use it as the hostname. Machine names typically match their network hostnames.
      // Only use names that look like valid hostnames (no spaces, reasonable length).
      if (!resolvedHostname && machineNameHint) {
        const hintName = machineNameHint.trim().toLowerCase()
        if (hintName.length > 0 && hintName.length <= 63 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(hintName)) {
          resolvedHostname = hintName
        }
      }

      if (resolvedHostname) {
        console.log(`[DNS] Resolved ${address} -> ${resolvedHostname}`)
      }
    } else {
      resolvedHostname = address

      // Strategy 1: Try dns.lookup() with timeout
      try {
        const result = await withTimeout(
          dnsLookup(address),
          DNS_TIMEOUT,
          null as { address: string } | null
        )
        if (result?.address) {
          resolvedIP = result.address
        }
      } catch {
        // dns.lookup() failed
      }

      // Strategy 2: Try with .local suffix for mDNS (Linux needs this explicitly)
      if (!resolvedIP && !address.endsWith('.local')) {
        try {
          const result = await withTimeout(
            dnsLookup(address + '.local'),
            DNS_TIMEOUT,
            null as { address: string } | null
          )
          if (result?.address) {
            resolvedIP = result.address
          }
        } catch {
          // mDNS lookup also failed
        }
      }

      // Strategy 3: If dns.lookup() failed, try system-level resolution
      if (!resolvedIP) {
        resolvedIP = await resolveIPViaSystem(address)
      }

      if (resolvedIP) {
        console.log(`[DNS] Resolved ${address} -> ${resolvedIP}`)
      } else {
        console.log(`[DNS] Failed to resolve hostname: ${address}`)
      }
    }
  } catch (error) {
    console.error(`[DNS] Error resolving ${address}:`, error)
  }

  // Names learned from the network (PTR, NetBIOS, mDNS) are chosen by other
  // devices; never let a malformed one reach a subprocess.
  if (resolvedHostname && !isSafeHostTarget(resolvedHostname)) {
    console.warn(`[DNS] Discarding invalid resolved hostname for ${address}: ${JSON.stringify(resolvedHostname)}`)
    resolvedHostname = null
  }
  if (resolvedIP && !isIPAddress(resolvedIP)) {
    resolvedIP = null
  }

  // Cache the result (even failures, to avoid hammering DNS)
  dnsCache.set(address, { resolvedIP, resolvedHostname, timestamp: Date.now() })

  return { resolvedIP, resolvedHostname }
}

// Get cached ping result or null if not cached/expired
function getCachedPing(target: string): PingCacheEntry | null {
  const cached = pingCache.get(target)
  if (cached && Date.now() - cached.timestamp < PING_CACHE_TTL) {
    return cached
  }
  return null
}
const router = Router()

const addIPSchema = z.object({
  label: z.string().trim().min(1),
  ipAddress: z
    .string()
    .trim()
    .min(1)
    .refine(isSafeHostTarget, { message: 'Must be a valid IP address or hostname' }),
})

const createMachineSchema = z.object({
  name: z.string().min(1),
  typeId: z.string().min(1),
  model: z.string().min(1),
  location: z.string().min(1),
  status: z.enum(['available', 'in_use', 'maintenance', 'offline']).optional(),
  condition: z.enum(['functional', 'degraded', 'broken']).optional(),
  conditionNote: z.string().nullable().optional(),
  hourMeter: z.number().min(0).optional(),
  buildDate: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  statusNote: z.string().nullable().optional(),
  autoHourTracking: z.boolean().optional(),
  monitorUptime: z.boolean().optional(),
  checkIntervalMinutes: z.number().int().min(1).max(1440).optional(),
  offlineThreshold: z.number().int().min(1).max(100).optional(),
  alertOnOffline: z.boolean().optional(),
  alertEmails: z.string().nullable().optional(),
  alertAdmins: z.boolean().optional(),
  alertClaimer: z.boolean().optional(),
  siteId: z.string().nullable().optional(),
  telemetryTimeoutMinutes: z.number().int().min(1).max(10080).optional(),
  autoTicketOnFailure: z.boolean().optional(),
})

const manualEventSchema = z.object({
  level: z.enum(EVENT_LEVELS),
  code: z.string().trim().max(64).optional().nullable(),
  message: z.string().trim().min(1).max(2000),
})

/** Latest telemetry snapshot is stored as JSON text; hand clients the object. */
function parseTelemetry<T extends { telemetry: string | null }>(machine: T): Omit<T, 'telemetry'> & { telemetry: unknown } {
  let telemetry: unknown = null
  if (machine.telemetry) {
    try {
      telemetry = JSON.parse(machine.telemetry)
    } catch {
      telemetry = null
    }
  }
  return { ...machine, telemetry }
}

const updateMachineSchema = createMachineSchema.partial()

const transferSchema = z.object({
  siteId: z.string().nullable(),
  note: z.string().trim().max(500).optional(),
})

const siteSelect = { select: { id: true, name: true } } as const

/** Activity-log entry for a site change; null when the site did not change. */
async function describeTransfer(
  fromSiteId: string | null,
  toSiteId: string | null,
  note?: string
): Promise<string | null> {
  if (fromSiteId === toSiteId) return null
  const ids = [fromSiteId, toSiteId].filter((id): id is string => !!id)
  const sites = ids.length ? await prisma.site.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []
  const nameOf = (id: string | null) => (id ? sites.find((s) => s.id === id)?.name ?? 'unknown site' : 'no site')
  return `Moved from ${nameOf(fromSiteId)} to ${nameOf(toSiteId)}${note ? `: ${note}` : ''}`
}

const updateStatusSchema = z.object({
  status: z.enum(['available', 'in_use', 'maintenance', 'offline']),
  condition: z.enum(['functional', 'degraded', 'broken']).optional(),
  source: z.enum(['manual', 'api']).optional(),
})

const updateConditionSchema = z.object({
  condition: z.enum(['functional', 'degraded', 'broken']),
  conditionNote: z.string().nullable().optional(),
})

const addHoursSchema = z.object({
  hours: z.number().positive(),
  date: z.string().optional(),
  notes: z.string().nullable().optional(),
})

// Get all machines (public - for kiosk mode)
// Unauthenticated, so only the fields the kiosk displays are returned. Internal
// notes, alert email recipients, monitoring settings and IP addresses stay private.
router.get('/public', async (req, res) => {
  try {
    const siteId = typeof req.query.siteId === 'string' && req.query.siteId ? req.query.siteId : undefined
    const machines = await prisma.machine.findMany({
      where: siteId ? { siteId } : undefined,
      select: {
        id: true,
        name: true,
        typeId: true,
        model: true,
        location: true,
        siteId: true,
        site: siteSelect,
        status: true,
        condition: true,
        statusNote: true,
        hourMeter: true,
        icon: true,
        isOnline: true,
        claimedById: true,
        claimedAt: true,
        claimExpiresAt: true,
        createdAt: true,
        type: true,
        claimedBy: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
    })
    res.json(machines)
  } catch (error) {
    console.error('Get public machines error:', error)
    res.status(500).json({ error: 'Failed to get machines' })
  }
})

// Get all machines
router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const siteId = typeof req.query.siteId === 'string' && req.query.siteId ? req.query.siteId : undefined
    const machines = await prisma.machine.findMany({
      where: siteId ? { siteId } : undefined,
      include: {
        type: true,
        site: siteSelect,
        ips: true,
        customFields: true,
        claimedBy: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
    })
    res.json(machines)
  } catch (error) {
    console.error('Get machines error:', error)
    res.status(500).json({ error: 'Failed to get machines' })
  }
})

// Get machine by ID
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const machine = await prisma.machine.findUnique({
      where: { id },
      include: {
        type: true,
        site: siteSelect,
        ips: true,
        customFields: true,
        claimedBy: { select: { id: true, name: true } },
        statusLogs: {
          include: { user: { select: { id: true, name: true } } },
          orderBy: { timestamp: 'desc' },
          take: 50,
        },
      },
    })

    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    res.json(parseTelemetry(machine))
  } catch (error) {
    console.error('Get machine error:', error)
    res.status(500).json({ error: 'Failed to get machine' })
  }
})

// Create machine (admin only)
router.post('/', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const data = createMachineSchema.parse(req.body)

    const machine = await prisma.machine.create({
      data: {
        name: data.name,
        typeId: data.typeId,
        model: data.model,
        location: data.location,
        status: data.status || 'available',
        condition: data.condition || 'functional',
        conditionNote: data.conditionNote || null,
        hourMeter: round2(data.hourMeter || 0),
        buildDate: data.buildDate ? new Date(data.buildDate) : null,
        icon: data.icon || null,
        notes: data.notes || null,
        statusNote: data.statusNote || null,
        autoHourTracking: data.autoHourTracking ?? false,
        monitorUptime: data.monitorUptime ?? false,
        checkIntervalMinutes: data.checkIntervalMinutes ?? 5,
        offlineThreshold: data.offlineThreshold ?? 1,
        alertOnOffline: data.alertOnOffline ?? false,
        alertEmails: data.alertEmails || null,
        alertAdmins: data.alertAdmins ?? false,
        alertClaimer: data.alertClaimer ?? false,
        siteId: data.siteId ?? null,
        telemetryTimeoutMinutes: data.telemetryTimeoutMinutes ?? 10,
        autoTicketOnFailure: data.autoTicketOnFailure ?? true,
      },
      include: {
        type: true,
        site: siteSelect,
        ips: true,
        customFields: true,
      },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: machine.id,
        userId: req.user!.id,
        action: 'machine_created',
        details: `Created machine: ${machine.name}`,
      },
    })

    res.status(201).json(machine)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isForeignKeyError(error)) {
      return res.status(404).json({ error: 'Machine type or site not found' })
    }
    console.error('Create machine error:', error)
    res.status(500).json({ error: 'Failed to create machine' })
  }
})

// Update machine (admin only)
router.patch('/:id', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const data = updateMachineSchema.parse(req.body)

    const updateData: Record<string, unknown> = { ...data }
    if (data.buildDate !== undefined) {
      updateData.buildDate = data.buildDate ? new Date(data.buildDate) : null
    }
    if (data.hourMeter !== undefined) {
      updateData.hourMeter = round2(data.hourMeter)
    }

    const before = data.siteId !== undefined ? await prisma.machine.findUnique({ where: { id }, select: { siteId: true } }) : null
    const transfer = before ? await describeTransfer(before.siteId, data.siteId ?? null) : null

    const machine = await prisma.machine.update({
      where: { id },
      data: updateData,
      include: {
        type: true,
        site: siteSelect,
        ips: true,
        customFields: true,
      },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: machine.id,
        userId: req.user!.id,
        action: 'machine_updated',
        details: `Updated machine: ${machine.name}`,
      },
    })
    if (transfer) {
      await prisma.activityLog.create({
        data: { machineId: machine.id, userId: req.user!.id, action: 'machine_transferred', details: transfer },
      })
    }

    // Emit socket event
    const io = req.app.get('io')
    io.emit('machine:update', machine)

    res.json(machine)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    if (isForeignKeyError(error)) {
      return res.status(404).json({ error: 'Machine type or site not found' })
    }
    console.error('Update machine error:', error)
    res.status(500).json({ error: 'Failed to update machine' })
  }
})

// Update machine status
// --- Telemetry key (admin) -------------------------------------------------
// Issue (or rotate) the key a robot uses to report in. The plaintext is
// returned exactly once; only its hash is stored.
router.post('/:id/telemetry-key', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { key, hash, prefix } = generateTelemetryKey()
    const machine = await prisma.machine.update({
      where: { id },
      data: { telemetryKeyHash: hash, telemetryKeyPrefix: prefix },
      select: { id: true, name: true, telemetryKeyPrefix: true },
    })
    await prisma.activityLog.create({
      data: { machineId: id, userId: req.user!.id, action: 'telemetry_key_issued', details: `Telemetry key ${prefix}… issued` },
    })
    res.status(201).json({ key, prefix: machine.telemetryKeyPrefix, machineId: machine.id, machineName: machine.name })
  } catch (error) {
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Machine not found' })
    console.error('Issue telemetry key error:', error)
    res.status(500).json({ error: 'Failed to issue telemetry key' })
  }
})

router.delete('/:id/telemetry-key', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    await prisma.machine.update({ where: { id }, data: { telemetryKeyHash: null, telemetryKeyPrefix: null } })
    await prisma.activityLog.create({
      data: { machineId: id, userId: req.user!.id, action: 'telemetry_key_revoked', details: 'Telemetry key revoked' },
    })
    res.json({ success: true })
  } catch (error) {
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Machine not found' })
    console.error('Revoke telemetry key error:', error)
    res.status(500).json({ error: 'Failed to revoke telemetry key' })
  }
})

// --- Machine events ----------------------------------------------------------
router.get('/:id/events', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const level = typeof req.query.level === 'string' && (EVENT_LEVELS as readonly string[]).includes(req.query.level) ? req.query.level : undefined
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit ?? '100'), 10) || 100))
    const events = await prisma.machineEvent.findMany({
      where: { machineId: id, ...(level ? { level } : {}) },
      include: eventInclude,
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    res.json(events.map(serializeEvent))
  } catch (error) {
    console.error('Get machine events error:', error)
    res.status(500).json({ error: 'Failed to get events' })
  }
})

// Operators log what they saw ("fell over at the entrance", "arm fault E12").
// Error/critical levels follow the same policy as telemetry faults.
router.post('/:id/events', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const data = manualEventSchema.parse(req.body)
    const machine = await prisma.machine.findUnique({ where: { id }, select: { id: true, name: true, autoTicketOnFailure: true } })
    if (!machine) return res.status(404).json({ error: 'Machine not found' })

    const [event] = await recordMachineEvents(machine, [data], { source: 'manual', userId: req.user!.id, io: req.app.get('io') })
    res.status(201).json(event)
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    console.error('Log machine event error:', error)
    res.status(500).json({ error: 'Failed to log event' })
  }
})

// Move a machine to another site (or to none). Operators may do this because
// moving equipment is day-to-day site work; the move is recorded in the
// activity log with both site names.
router.patch('/:id/site', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { siteId, note } = transferSchema.parse(req.body)

    const existing = await prisma.machine.findUnique({ where: { id }, select: { id: true, name: true, siteId: true } })
    if (!existing) return res.status(404).json({ error: 'Machine not found' })

    if (siteId) {
      const target = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } })
      if (!target) return res.status(404).json({ error: 'Site not found' })
    }

    const details = await describeTransfer(existing.siteId, siteId, note)
    const machine = await prisma.machine.update({
      where: { id },
      data: { siteId },
      include: { type: true, site: siteSelect, ips: true, customFields: true, claimedBy: { select: { id: true, name: true } } },
    })

    if (details) {
      await prisma.activityLog.create({
        data: { machineId: id, userId: req.user!.id, action: 'machine_transferred', details },
      })
    }

    const io = req.app.get('io')
    io.emit('machine:update', machine)
    res.json(machine)
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    if (isForeignKeyError(error)) return res.status(404).json({ error: 'Site not found' })
    console.error('Transfer machine error:', error)
    res.status(500).json({ error: 'Failed to move machine' })
  }
})

router.patch('/:id/status', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { status, condition, source } = updateStatusSchema.parse(req.body)

    const updateData: Record<string, unknown> = { status }
    if (condition) updateData.condition = condition

    const machine = await prisma.machine.update({
      where: { id },
      data: updateData,
      include: { type: true },
    })

    // Log status change
    await prisma.machineStatusLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        status,
        condition: condition || null,
        source: source || 'manual',
      },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        action: 'status_changed',
        details: `Status changed to: ${status}`,
      },
    })

    // Emit socket event
    const io = req.app.get('io')
    io.emit('machine:status', { machineId: id, status })

    res.json(machine)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    console.error('Update status error:', error)
    res.status(500).json({ error: 'Failed to update status' })
  }
})

// Add hours to machine
router.post('/:id/hours', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { hours: rawHours, date, notes } = addHoursSchema.parse(req.body)
    const hours = round2(rawHours)
    const entryDate = date ? parseDate(date) : new Date()
    if (!entryDate) {
      return res.status(400).json({ error: 'Invalid date' })
    }

    // Read-modify-write of the meter happens inside one transaction so two
    // concurrent submissions cannot lose each other's hours.
    const hourEntry = await prisma.$transaction(async (tx) => {
      const machine = await tx.machine.findUnique({ where: { id }, select: { hourMeter: true } })
      if (!machine) return null

      const entry = await tx.hourEntry.create({
        data: {
          machineId: id,
          userId: req.user!.id,
          hours,
          date: entryDate,
          notes: notes || null,
        },
      })

      // Round the resulting total to hundredths
      await tx.machine.update({
        where: { id },
        data: { hourMeter: round2(machine.hourMeter + hours) },
      })

      await tx.activityLog.create({
        data: {
          machineId: id,
          userId: req.user!.id,
          action: 'hours_logged',
          details: `Logged ${hours} hours`,
        },
      })

      return entry
    })

    if (!hourEntry) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    res.status(201).json(hourEntry)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    console.error('Add hours error:', error)
    res.status(500).json({ error: 'Failed to add hours' })
  }
})

// Update status note (operator+)
router.patch('/:id/status-note', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { statusNote } = z.object({ statusNote: z.string().nullable() }).parse(req.body)

    const machine = await prisma.machine.update({
      where: { id },
      data: { statusNote },
      include: { type: true },
    })

    // Emit socket event
    const io = req.app.get('io')
    io.emit('machine:update', machine)

    res.json(machine)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    console.error('Update status note error:', error)
    res.status(500).json({ error: 'Failed to update status note' })
  }
})

// Update machine condition (operator+)
router.patch('/:id/condition', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { condition, conditionNote } = updateConditionSchema.parse(req.body)

    const machine = await prisma.machine.update({
      where: { id },
      data: { condition, conditionNote: conditionNote ?? undefined },
      include: { type: true, claimedBy: { select: { id: true, name: true } } },
    })

    // Log condition change
    await prisma.machineStatusLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        status: machine.status,
        condition,
        source: 'manual',
      },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        action: 'condition_changed',
        details: `Condition changed to: ${condition}`,
      },
    })

    // Emit socket event
    const io = req.app.get('io')
    io.emit('machine:update', machine)

    res.json(machine)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    console.error('Update condition error:', error)
    res.status(500).json({ error: 'Failed to update condition' })
  }
})

// Get unified timeline for machine (service records + maintenance requests + status logs)
router.get('/:id/timeline', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string

    const [serviceRecords, maintenanceRequests, statusLogs] = await Promise.all([
      prisma.serviceRecord.findMany({
        where: { machineId: id },
        include: { user: { select: { id: true, name: true } } },
        orderBy: { performedAt: 'desc' },
      }),
      prisma.maintenanceRequest.findMany({
        where: { machineId: id },
        include: { user: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.machineStatusLog.findMany({
        where: { machineId: id },
        include: { user: { select: { id: true, name: true } } },
        orderBy: { timestamp: 'desc' },
        take: 50,
      }),
    ])

    // Parse photos and attachments JSON for service records
    const parsedServiceRecords = serviceRecords.map((r) => ({
      ...r,
      photos: parseRefList(r.photos),
      attachments: parseAttachmentList(r.attachments),
    }))
    const parsedMaintenanceRequests = maintenanceRequests.map((r) => ({
      ...r,
      photos: parseRefList(r.photos),
    }))

    res.json({ serviceRecords: parsedServiceRecords, maintenanceRequests: parsedMaintenanceRequests, statusLogs })
  } catch (error) {
    console.error('Get timeline error:', error)
    res.status(500).json({ error: 'Failed to get timeline' })
  }
})

// Get uptime history + computed uptime percentage for a machine
router.get('/:id/uptime', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const days = Math.min(365, Math.max(1, parseInt(req.query.days as string, 10) || 7))
    const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

    const machine = await prisma.machine.findUnique({
      where: { id },
      select: {
        isOnline: true,
        lastOnlineAt: true,
        lastOfflineAt: true,
        monitorUptime: true,
        checkIntervalMinutes: true,
        lastUptimeCheckAt: true,
      },
    })
    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    const events = await prisma.uptimeEvent.findMany({
      where: { machineId: id, timestamp: { gte: windowStart } },
      orderBy: { timestamp: 'asc' },
    })

    // Walk transitions across the window, summing time spent online vs offline.
    // We need the state at windowStart, so look up the most recent event before it.
    const priorEvent = await prisma.uptimeEvent.findFirst({
      where: { machineId: id, timestamp: { lt: windowStart } },
      orderBy: { timestamp: 'desc' },
    })

    let cursor = windowStart
    let currentState = priorEvent?.status ?? events[0]?.status ?? null
    let onlineMs = 0
    let offlineMs = 0

    for (const evt of events) {
      const segment = evt.timestamp.getTime() - cursor.getTime()
      if (currentState === 'online') onlineMs += segment
      else if (currentState === 'offline') offlineMs += segment
      cursor = evt.timestamp
      currentState = evt.status
    }
    // Trailing segment from the last event up to now
    const tail = Date.now() - cursor.getTime()
    if (currentState === 'online') onlineMs += tail
    else if (currentState === 'offline') offlineMs += tail

    const trackedMs = onlineMs + offlineMs
    const uptimePercent = trackedMs > 0 ? (onlineMs / trackedMs) * 100 : null

    res.json({
      isOnline: machine.isOnline,
      monitorUptime: machine.monitorUptime,
      lastOnlineAt: machine.lastOnlineAt,
      lastOfflineAt: machine.lastOfflineAt,
      checkIntervalMinutes: machine.checkIntervalMinutes,
      lastUptimeCheckAt: machine.lastUptimeCheckAt,
      windowDays: days,
      uptimePercent: uptimePercent === null ? null : Math.round(uptimePercent * 100) / 100,
      onlineSeconds: Math.round(onlineMs / 1000),
      offlineSeconds: Math.round(offlineMs / 1000),
      events,
    })
  } catch (error) {
    console.error('Get uptime error:', error)
    res.status(500).json({ error: 'Failed to get uptime history' })
  }
})

// Delete machine (admin only)
router.delete('/:id', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string

    // Collect every uploaded file the cascade delete is about to orphan.
    const machine = await prisma.machine.findUnique({
      where: { id },
      select: {
        attachments: { select: { filename: true } },
        serviceRecords: { select: { photos: true, attachments: true } },
        maintenance: { select: { photos: true, updates: { select: { photos: true } } } },
      },
    })
    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    const files = [
      ...machine.attachments.map((a) => a.filename),
      ...machine.serviceRecords.flatMap((r) => [
        ...parseRefList(r.photos),
        ...parseAttachmentList(r.attachments).map((a) => a.filename),
      ]),
      ...machine.maintenance.flatMap((m) => [
        ...parseRefList(m.photos),
        ...m.updates.flatMap((u) => parseRefList(u.photos)),
      ]),
    ]

    await prisma.machine.delete({ where: { id } })
    await removeUploadedFiles(files)

    res.json({ success: true })
  } catch (error) {
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    console.error('Delete machine error:', error)
    res.status(500).json({ error: 'Failed to delete machine' })
  }
})

// Get service history for machine
router.get('/:id/service-history', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const records = await prisma.serviceRecord.findMany({
      where: { machineId: id },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { performedAt: 'desc' },
    })
    // Parse photos and attachments JSON
    const parsedRecords = records.map((record) => ({
      ...record,
      photos: parseRefList(record.photos),
      attachments: parseAttachmentList(record.attachments),
    }))
    res.json(parsedRecords)
  } catch (error) {
    console.error('Get service history error:', error)
    res.status(500).json({ error: 'Failed to get service history' })
  }
})

// Service record fields arrive as multipart form strings
const createServiceRecordSchema = z.object({
  type: z.enum(['repair', 'upgrade', 'modification', 'calibration']),
  description: z.string().trim().min(1, 'Description is required'),
  partsUsed: z.string().optional(),
  cost: z.string().optional(),
  performedBy: z.string().trim().min(1, 'Performed by is required'),
  performedAt: z.string().min(1, 'Date is required'),
  notes: z.string().optional(),
  // Optional JSON array of existing upload references to attach as photos
  photos: z.string().optional(),
})

// Add service record
router.post('/:id/service-history', authenticate, requireOperator, upload.fields([{ name: 'photos', maxCount: 5 }, { name: 'attachments', maxCount: 10 }]), async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const data = createServiceRecordSchema.parse(req.body)

    const performedAt = parseDate(data.performedAt)
    if (!performedAt) {
      await removeUploadedFiles(requestUploads(req))
      return res.status(400).json({ error: 'Invalid date' })
    }
    const cost = data.cost ? parseFloat(data.cost) : NaN

    // Handle photo uploads
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined
    const photoPaths = files?.photos?.map((f) => `/uploads/${f.filename}`) || []
    // Also accept existing upload references from the body (only our own /uploads paths)
    if (data.photos) {
      photoPaths.push(...parseRefList(data.photos).filter((p) => UPLOAD_REF.test(p)))
    }

    // Handle general file attachments
    const attachments = files?.attachments?.map((f) => ({
      filename: `/uploads/${f.filename}`,
      originalName: f.originalname,
      fileType: f.mimetype,
    })) || []

    const record = await prisma.serviceRecord.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        type: data.type,
        description: data.description,
        partsUsed: data.partsUsed || null,
        cost: isNaN(cost) ? null : cost,
        performedBy: data.performedBy,
        performedAt,
        notes: data.notes || null,
        photos: photoPaths.length > 0 ? JSON.stringify(photoPaths) : null,
        attachments: attachments.length > 0 ? JSON.stringify(attachments) : null,
      },
      include: { user: { select: { id: true, name: true } } },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        action: 'service_recorded',
        details: `Logged ${data.type}: ${data.description}`,
      },
    })

    res.status(201).json({
      ...record,
      photos: photoPaths,
      attachments,
    })
  } catch (error) {
    // Rejected request: the files multer already saved would be orphans.
    await removeUploadedFiles(requestUploads(req))
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isForeignKeyError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    console.error('Add service record error:', error)
    res.status(500).json({ error: 'Failed to add service record' })
  }
})

// Claim machine
router.patch('/:id/claim', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const schema = z.object({
      duration: z.number().min(5).max(1440).optional(),
      userId: z.string().optional() // Admin can claim for another user
    })
    const { duration = 60, userId } = schema.parse(req.body)

    const machine = await prisma.machine.findUnique({ where: { id } })
    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    // Determine who is claiming the machine
    const claimingUserId = userId && req.user!.role === 'admin' ? userId : req.user!.id

    // If claiming for another user, verify they exist
    if (userId && req.user!.role === 'admin') {
      const targetUser = await prisma.user.findUnique({ where: { id: userId } })
      if (!targetUser) {
        return res.status(404).json({ error: 'Target user not found' })
      }
    } else if (userId && req.user!.role !== 'admin') {
      return res.status(403).json({ error: 'Only admins can claim on behalf of other users' })
    }

    // Reject if already claimed by someone else
    if (machine.claimedById && machine.claimedById !== req.user!.id && machine.claimedById !== claimingUserId) {
      // Check if claim is expired
      if (machine.claimExpiresAt && new Date(machine.claimExpiresAt) > new Date()) {
        return res.status(409).json({ error: 'Machine is already claimed by another user' })
      }
    }

    const now = new Date()
    const expiresAt = new Date(now.getTime() + duration * 60 * 1000)

    // Only an available machine becomes in_use; one in maintenance/offline
    // keeps that status (the claim is still recorded).
    const status = machine.status === 'available' ? 'in_use' : machine.status

    const updated = await prisma.machine.update({
      where: { id },
      data: {
        claimedById: claimingUserId,
        claimedAt: now,
        claimExpiresAt: expiresAt,
        status,
      },
      include: {
        type: true,
        claimedBy: { select: { id: true, name: true } },
      },
    })

    // Log status change
    await prisma.machineStatusLog.create({
      data: { machineId: id, userId: claimingUserId, status, source: 'claim' },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        action: 'machine_claimed',
        details: userId && req.user!.role === 'admin'
          ? `Claimed for ${duration} minutes on behalf of ${updated.claimedBy?.name}`
          : `Claimed for ${duration} minutes`,
      },
    })

    const io = req.app.get('io')
    io.emit('machine:claimed', {
      machineId: id,
      claimedById: claimingUserId,
      claimedBy: updated.claimedBy,
      claimedAt: now.toISOString(),
      claimExpiresAt: expiresAt.toISOString(),
      status: updated.status,
    })

    res.json(updated)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    console.error('Claim machine error:', error)
    res.status(500).json({ error: 'Failed to claim machine' })
  }
})

// Release machine claim
router.patch('/:id/release', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string

    const machine = await prisma.machine.findUnique({ where: { id } })
    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    // Allow if claimer is current user OR user is admin
    if (machine.claimedById !== req.user!.id && req.user!.role !== 'admin') {
      return res.status(403).json({ error: 'Only the claimer or an admin can release this machine' })
    }

    // Undo only what claiming did: in_use -> available. A machine moved to
    // maintenance/offline while claimed stays there.
    const status = machine.status === 'in_use' ? 'available' : machine.status

    const updated = await prisma.machine.update({
      where: { id },
      data: {
        claimedById: null,
        claimedAt: null,
        claimExpiresAt: null,
        status,
      },
      include: {
        type: true,
        claimedBy: { select: { id: true, name: true } },
      },
    })

    // Log status change
    await prisma.machineStatusLog.create({
      data: { machineId: id, userId: req.user!.id, status, source: 'release' },
    })

    // Log activity
    await prisma.activityLog.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        action: 'machine_released',
        details: 'Released machine claim',
      },
    })

    const io = req.app.get('io')
    io.emit('machine:released', { machineId: id, status: updated.status })

    res.json(updated)
  } catch (error) {
    console.error('Release machine error:', error)
    res.status(500).json({ error: 'Failed to release machine' })
  }
})

// Upload attachment to machine
router.post('/:id/attachments', authenticate, requireOperator, upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const file = req.file

    if (!file) {
      return res.status(400).json({ error: 'No file uploaded' })
    }

    const machineExists = (await prisma.machine.count({ where: { id } })) > 0
    if (!machineExists) {
      await removeUploadedFiles([file.filename])
      return res.status(404).json({ error: 'Machine not found' })
    }

    const attachment = await prisma.machineAttachment.create({
      data: {
        machineId: id,
        userId: req.user!.id,
        filename: file.filename,
        originalName: file.originalname,
        fileType: file.mimetype,
        description: req.body.description || null,
      },
      include: {
        user: { select: { id: true, name: true } },
      },
    })

    res.status(201).json(attachment)
  } catch (error) {
    console.error('Upload attachment error:', error)
    res.status(500).json({ error: 'Failed to upload attachment' })
  }
})

// Get attachments for machine
router.get('/:id/attachments', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const attachments = await prisma.machineAttachment.findMany({
      where: { machineId: id },
      include: {
        user: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    res.json(attachments)
  } catch (error) {
    console.error('Get attachments error:', error)
    res.status(500).json({ error: 'Failed to get attachments' })
  }
})

// Delete attachment
router.delete('/:id/attachments/:attachmentId', authenticate, requireOperator, async (req: AuthRequest, res) => {
  try {
    const attachmentId = req.params.attachmentId as string

    const attachment = await prisma.machineAttachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) {
      return res.status(404).json({ error: 'Attachment not found' })
    }

    // Only uploader or admin can delete
    if (attachment.userId !== req.user!.id && req.user!.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to delete this attachment' })
    }

    await prisma.machineAttachment.delete({ where: { id: attachmentId } })
    await removeUploadedFiles([attachment.filename])
    res.json({ success: true })
  } catch (error) {
    console.error('Delete attachment error:', error)
    res.status(500).json({ error: 'Failed to delete attachment' })
  }
})

// Add IP address to machine
router.post('/:id/ips', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const { label, ipAddress } = addIPSchema.parse(req.body)

    const ip = await prisma.machineIP.create({
      data: {
        machineId: id,
        label,
        ipAddress,
      },
    })

    res.status(201).json(ip)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isForeignKeyError(error)) {
      return res.status(404).json({ error: 'Machine not found' })
    }
    console.error('Add IP error:', error)
    res.status(500).json({ error: 'Failed to add IP address' })
  }
})

// Update IP address
router.patch('/:id/ips/:ipId', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const ipId = req.params.ipId as string
    const { label, ipAddress } = addIPSchema.partial().parse(req.body)

    const ip = await prisma.machineIP.update({
      where: { id: ipId },
      data: { label, ipAddress },
    })

    res.json(ip)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'IP address not found' })
    }
    console.error('Update IP error:', error)
    res.status(500).json({ error: 'Failed to update IP address' })
  }
})

// Delete IP address
router.delete('/:id/ips/:ipId', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const ipId = req.params.ipId as string
    await prisma.machineIP.delete({ where: { id: ipId } })
    res.json({ success: true })
  } catch (error) {
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'IP address not found' })
    }
    console.error('Delete IP error:', error)
    res.status(500).json({ error: 'Failed to delete IP address' })
  }
})

// Get custom fields for a machine
router.get('/:id/custom-fields', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const customFields = await prisma.machineCustomField.findMany({
      where: { machineId: id },
    })
    res.json(customFields)
  } catch (error) {
    console.error('Get custom fields error:', error)
    res.status(500).json({ error: 'Failed to get custom fields' })
  }
})

const customFieldsSchema = z
  .array(
    z.object({
      fieldName: z.string().trim().min(1).max(100),
      fieldValue: z.string().max(2000),
    })
  )
  .max(100)

// Update custom fields for a machine (bulk replace)
router.put('/:id/custom-fields', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const fields = customFieldsSchema.parse(req.body)

    const machineExists = (await prisma.machine.count({ where: { id } })) > 0
    if (!machineExists) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    // Replace atomically so a failure cannot leave the machine with no fields
    await prisma.$transaction([
      prisma.machineCustomField.deleteMany({ where: { machineId: id } }),
      ...(fields.length > 0
        ? [
            prisma.machineCustomField.createMany({
              data: fields.map((field) => ({
                machineId: id,
                fieldName: field.fieldName,
                fieldValue: field.fieldValue,
              })),
            }),
          ]
        : []),
    ])

    // Return updated custom fields
    const customFields = await prisma.machineCustomField.findMany({
      where: { machineId: id },
    })

    res.json(customFields)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Custom fields must be a list of { fieldName, fieldValue }' })
    }
    console.error('Update custom fields error:', error)
    res.status(500).json({ error: 'Failed to update custom fields' })
  }
})

// Ping machine to check reachability (with retry and caching)
router.get('/:id/ping', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const machine = await prisma.machine.findUnique({
      where: { id },
      include: { ips: true },
    })

    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' })
    }

    if (!machine.ips || machine.ips.length === 0) {
      return res.json({ reachable: false, reason: 'No IP addresses configured' })
    }

    // Ping each IP with retry logic and DNS resolution
    const pingResults = await Promise.all(
      machine.ips.map(async (ip: { id: string; label: string; ipAddress: string }) => {
        const { resolvedIP, resolvedHostname } = await resolveAddress(ip.ipAddress, machine.name)
        const pingTarget = resolvedIP || ip.ipAddress

        // Determine hostname ping target: if ipAddress is an IP, use resolvedHostname; if it's a hostname, use ipAddress
        const hostnamePingTarget = isIPAddress(ip.ipAddress) ? resolvedHostname : ip.ipAddress

        // Check ping cache first
        const cached = getCachedPing(pingTarget)
        if (cached) {
          return {
            id: ip.id,
            label: ip.label,
            ipAddress: ip.ipAddress,
            resolvedIP: cached.resolvedIP ?? resolvedIP,
            resolvedHostname: cached.resolvedHostname ?? resolvedHostname,
            reachable: cached.reachable,
            hostnameReachable: cached.hostnameReachable,
          }
        }

        // Ping IP and hostname in parallel (2 attempts before declaring offline)
        const [reachable, hostnameReachable] = await Promise.all([
          pingHost(pingTarget, 2),
          hostnamePingTarget ? pingHost(hostnamePingTarget, 2) : Promise.resolve(null),
        ])

        // Cache the result
        pingCache.set(pingTarget, {
          reachable,
          hostnameReachable,
          resolvedIP,
          resolvedHostname,
          timestamp: Date.now(),
        })

        return {
          id: ip.id,
          label: ip.label,
          ipAddress: ip.ipAddress,
          resolvedIP,
          resolvedHostname,
          reachable,
          hostnameReachable,
        }
      })
    )

    const anyReachable = pingResults.some((r: { reachable: boolean }) => r.reachable)

    res.json({
      reachable: anyReachable,
      ips: pingResults,
    })
  } catch (error) {
    console.error('Ping error:', error)
    res.status(500).json({ error: 'Failed to ping machine' })
  }
})

// Helper: ping a single machine's first IP with caching and retry
async function pingMachineFirstIP(machine: { id: string; name: string; ips: Array<{ ipAddress: string }> }) {
  if (!machine.ips || machine.ips.length === 0) {
    return { machineId: machine.id, reachable: null, hostnameReachable: null, resolvedIP: null, resolvedHostname: null }
  }

  const ip = machine.ips[0]
  const { resolvedIP, resolvedHostname } = await resolveAddress(ip.ipAddress, machine.name)
  const pingTarget = resolvedIP || ip.ipAddress

  // Determine hostname ping target: if ipAddress is an IP, use resolvedHostname; if it's a hostname, use ipAddress
  const hostnamePingTarget = isIPAddress(ip.ipAddress) ? resolvedHostname : ip.ipAddress

  // Check ping cache first
  const cached = getCachedPing(pingTarget)
  if (cached) {
    return {
      machineId: machine.id,
      reachable: cached.reachable,
      hostnameReachable: cached.hostnameReachable,
      resolvedIP: cached.resolvedIP ?? resolvedIP,
      resolvedHostname: cached.resolvedHostname ?? resolvedHostname,
    }
  }

  // Ping IP and hostname in parallel (2 attempts)
  const [reachable, hostnameReachable] = await Promise.all([
    pingHost(pingTarget, 2),
    hostnamePingTarget ? pingHost(hostnamePingTarget, 2) : Promise.resolve(null),
  ])

  // Cache the result
  pingCache.set(pingTarget, {
    reachable,
    hostnameReachable,
    resolvedIP,
    resolvedHostname,
    timestamp: Date.now(),
  })

  return { machineId: machine.id, reachable, hostnameReachable, resolvedIP, resolvedHostname }
}

// Ping all machines (batch) - with caching so multiple clients share results
router.get('/ping/all', authenticate, async (req: AuthRequest, res) => {
  try {
    const machines = await prisma.machine.findMany({
      include: { ips: true },
    })

    const results = await Promise.all(
      machines.map((machine) => pingMachineFirstIP(machine))
    )

    res.json(results)
  } catch (error) {
    console.error('Batch ping error:', error)
    res.status(500).json({ error: 'Failed to ping machines' })
  }
})

// Ping all machines (public - for kiosk mode)
router.get('/ping/all/public', async (req, res) => {
  try {
    const machines = await prisma.machine.findMany({
      include: { ips: true },
    })

    const results = await Promise.all(
      machines.map((machine) => pingMachineFirstIP(machine))
    )

    res.json(results)
  } catch (error) {
    console.error('Public batch ping error:', error)
    res.status(500).json({ error: 'Failed to ping machines' })
  }
})

export { router as machinesRouter }
