import { prisma } from './prisma.js'
import { getVersionInfo } from './version.js'
import { getFleetSharing, getFleetSharingStatus, writeSetting, type FleetSharing, type FleetSharingStatus } from './settings.js'

/**
 * Fleet sharing: this instance can opt in to send a summary of its fleet to
 * a hub (another Dash running in hub mode, typically the vendor who supports
 * the robots). The report is built here so the admin can see exactly what
 * would leave the building before enabling it. It never contains users,
 * emails, notes, addresses, keys or IPs.
 */

export const FLEET_REPORT_SCHEMA = 1

export interface FleetReportMachine {
  id: string
  name: string
  type: string | null
  category: string | null
  model: string
  site: string | null
  status: string
  condition: string
  isOnline: boolean | null
  hourMeter: number
  lastOnlineAt: string | null
  lastTelemetryAt: string | null
  openMaintenance: number
}

export interface FleetReport {
  schema: number
  instance: {
    name: string
    version: string
    commit: string | null
    reportedAt: string
    sites: Array<{ id: string; name: string }>
  }
  summary: {
    machines: number
    byStatus: Record<string, number>
    byCondition: Record<string, number>
    online: number
    offline: number
    unknown: number
    openMaintenance: { total: number; byPriority: Record<string, number> }
    failuresLast7Days: number
  }
  machines?: FleetReportMachine[]
}

function tally<T>(items: T[], pick: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const item of items) {
    const key = pick(item)
    out[key] = (out[key] ?? 0) + 1
  }
  return out
}

export async function buildFleetReport(settings?: FleetSharing): Promise<FleetReport> {
  const cfg = settings ?? (await getFleetSharing())
  const [version, machines, sites, openMaintenance, failures] = await Promise.all([
    getVersionInfo(),
    prisma.machine.findMany({
      select: {
        id: true,
        name: true,
        model: true,
        status: true,
        condition: true,
        isOnline: true,
        hourMeter: true,
        lastOnlineAt: true,
        lastTelemetryAt: true,
        type: { select: { name: true, category: true } },
        site: { select: { name: true } },
        _count: { select: { maintenance: { where: { status: { not: 'resolved' } } } } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.site.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.maintenanceRequest.findMany({ where: { status: { not: 'resolved' } }, select: { priority: true } }),
    prisma.machineEvent.count({ where: { level: { in: ['error', 'critical'] }, createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } } }),
  ])

  const report: FleetReport = {
    schema: FLEET_REPORT_SCHEMA,
    instance: {
      name: cfg.instanceName || 'Dash instance',
      version: version.version,
      commit: version.shortCommit,
      reportedAt: new Date().toISOString(),
      sites,
    },
    summary: {
      machines: machines.length,
      byStatus: tally(machines, (m) => m.status),
      byCondition: tally(machines, (m) => m.condition),
      online: machines.filter((m) => m.isOnline === true).length,
      offline: machines.filter((m) => m.isOnline === false).length,
      unknown: machines.filter((m) => m.isOnline === null).length,
      openMaintenance: { total: openMaintenance.length, byPriority: tally(openMaintenance, (r) => r.priority) },
      failuresLast7Days: failures,
    },
  }

  if (cfg.includeMachines) {
    report.machines = machines.map((m) => ({
      id: m.id,
      name: m.name,
      type: m.type?.name ?? null,
      category: m.type?.category ?? null,
      model: m.model,
      site: m.site?.name ?? null,
      status: m.status,
      condition: m.condition,
      isOnline: m.isOnline,
      hourMeter: m.hourMeter,
      lastOnlineAt: m.lastOnlineAt?.toISOString() ?? null,
      lastTelemetryAt: m.lastTelemetryAt?.toISOString() ?? null,
      openMaintenance: m._count.maintenance,
    }))
  }

  return report
}

export interface SendResult {
  ok: boolean
  statusCode: number | null
  error: string | null
  sentAt: string
}

/** Build and POST the report to the configured hub, recording the outcome. */
export async function sendFleetReport(settings?: FleetSharing): Promise<SendResult> {
  const cfg = settings ?? (await getFleetSharing())
  const sentAt = new Date().toISOString()
  let result: SendResult

  if (!cfg.hubUrl || !cfg.token) {
    result = { ok: false, statusCode: null, error: 'Hub URL and token are required', sentAt }
  } else {
    const report = await buildFleetReport(cfg)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20_000)
    try {
      const resp = await fetch(`${cfg.hubUrl.replace(/\/+$/, '')}/api/hub/report`, {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', 'User-Agent': `dash-fleet/${FLEET_REPORT_SCHEMA}` },
        body: JSON.stringify(report),
      })
      if (resp.ok) {
        result = { ok: true, statusCode: resp.status, error: null, sentAt }
      } else {
        let detail = `${resp.status} ${resp.statusText}`
        try {
          const data = (await resp.json()) as { error?: string }
          if (data.error) detail = `${resp.status}: ${data.error}`
        } catch {
          // non-JSON body
        }
        result = { ok: false, statusCode: resp.status, error: `Hub rejected the report (${detail})`, sentAt }
      }
    } catch (error) {
      result = { ok: false, statusCode: null, error: `Could not reach hub: ${(error as Error).message}`, sentAt }
    } finally {
      clearTimeout(timeout)
    }
  }

  const previous = await getFleetSharingStatus()
  const status: FleetSharingStatus = {
    lastAttemptAt: sentAt,
    lastSuccessAt: result.ok ? sentAt : previous.lastSuccessAt,
    lastError: result.error,
    lastStatusCode: result.statusCode,
  }
  await writeSetting('fleetSharingStatus', status)
  return result
}
