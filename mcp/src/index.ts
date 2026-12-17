#!/usr/bin/env node
/**
 * dash-mcp: a Model Context Protocol server that lets an AI assistant work
 * with a running Dash instance through its HTTP API.
 *
 * Configuration (environment):
 *   DASH_URL    base URL of the instance, e.g. https://dash.example.com
 *   DASH_TOKEN  a personal access token (Settings → API tokens). Read-only
 *               tokens make every mutating tool fail with a clear message.
 *
 * Transport: stdio. Register it with Claude Code:
 *   claude mcp add dash -e DASH_URL=… -e DASH_TOKEN=… -- node /path/to/dash/mcp/dist/index.js
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const DASH_URL = (process.env.DASH_URL ?? '').replace(/\/+$/, '')
const DASH_TOKEN = process.env.DASH_TOKEN ?? ''

if (!DASH_URL || !DASH_TOKEN) {
  console.error('dash-mcp: DASH_URL and DASH_TOKEN must be set')
  process.exit(1)
}

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function api<T = unknown>(method: string, path: string, body?: unknown, raw = false): Promise<T> {
  const res = await fetch(`${DASH_URL}/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${DASH_TOKEN}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      'User-Agent': 'dash-mcp/1.0',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) {
    let message = text
    try {
      message = (JSON.parse(text) as { error?: string }).error ?? text
    } catch {
      // plain text error
    }
    throw new ApiError(res.status, message || `${res.status} ${res.statusText}`)
  }
  if (raw) return text as unknown as T
  return (text ? JSON.parse(text) : null) as T
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }

function ok(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] }
}

function failure(error: unknown): ToolResult {
  const e = error as ApiError
  const hint =
    e.status === 403 && /read-only/i.test(e.message)
      ? ' (the configured DASH_TOKEN is read-only; create a read-write token in Settings → API tokens to change things)'
      : e.status === 403
        ? ' (the token owner lacks the role for this action)'
        : e.status === 401
          ? ' (check DASH_TOKEN; it may be expired or revoked)'
          : ''
  return { content: [{ type: 'text', text: `Dash API error${e.status ? ` ${e.status}` : ''}: ${e.message ?? String(error)}${hint}` }], isError: true }
}

interface Machine {
  id: string
  name: string
  model: string
  location: string
  status: string
  condition: string
  conditionNote: string | null
  statusNote: string | null
  hourMeter: number
  isOnline: boolean | null
  lastOnlineAt: string | null
  lastTelemetryAt: string | null
  telemetryAgent: string | null
  telemetry: Record<string, unknown> | null
  siteId: string | null
  site: { id: string; name: string } | null
  type?: { name: string; category: string }
  claimedBy?: { id: string; name: string } | null
  claimExpiresAt: string | null
}

function compactMachine(m: Machine) {
  return {
    id: m.id,
    name: m.name,
    type: m.type?.name ?? null,
    model: m.model,
    site: m.site?.name ?? null,
    location: m.location,
    status: m.status,
    condition: m.condition,
    conditionNote: m.conditionNote,
    statusNote: m.statusNote,
    isOnline: m.isOnline,
    lastOnlineAt: m.lastOnlineAt,
    lastTelemetryAt: m.lastTelemetryAt,
    hourMeter: m.hourMeter,
    claimedBy: m.claimedBy?.name ?? null,
    claimExpiresAt: m.claimExpiresAt,
  }
}

/** Accepts an id or a (case-insensitive, unique-prefix) machine name. */
async function resolveMachine(ref: string): Promise<Machine> {
  const machines = await api<Machine[]>('GET', '/machines')
  const byId = machines.find((m) => m.id === ref)
  if (byId) return byId
  const needle = ref.trim().toLowerCase()
  const exact = machines.filter((m) => m.name.toLowerCase() === needle)
  if (exact.length === 1) return exact[0]
  const partial = machines.filter((m) => m.name.toLowerCase().includes(needle))
  if (partial.length === 1) return partial[0]
  if (partial.length > 1) throw new ApiError(400, `"${ref}" matches several machines: ${partial.map((m) => m.name).join(', ')}`)
  throw new ApiError(404, `No machine matches "${ref}"`)
}

const server = new McpServer({ name: 'dash', version: '1.0.0' })

server.registerTool(
  'list_machines',
  {
    title: 'List machines',
    description: 'List machines with status, condition, online state, site, hours and current claim. Filter by site, status, or online state.',
    inputSchema: {
      siteId: z.string().optional().describe('Only machines at this site id (see list_sites)'),
      status: z.enum(['available', 'in_use', 'maintenance', 'offline']).optional(),
      online: z.boolean().optional().describe('true = only online, false = only offline'),
    },
  },
  async ({ siteId, status, online }) => {
    try {
      let machines = await api<Machine[]>('GET', `/machines${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`)
      if (status) machines = machines.filter((m) => m.status === status)
      if (online !== undefined) machines = machines.filter((m) => m.isOnline === online)
      return ok(machines.map(compactMachine))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'get_machine',
  {
    title: 'Get machine details',
    description: 'Full details for one machine by id or name: state, latest telemetry metrics, recent events, uptime summary and open maintenance.',
    inputSchema: { machine: z.string().describe('Machine id or name') },
  },
  async ({ machine }) => {
    try {
      const m = await resolveMachine(machine)
      const [events, uptime, maintenance] = await Promise.all([
        api<unknown[]>('GET', `/machines/${m.id}/events?limit=10`),
        api<Record<string, unknown>>('GET', `/machines/${m.id}/uptime`).catch(() => null),
        api<Array<{ status: string }>>('GET', `/maintenance?machineId=${m.id}`),
      ])
      const { events: _e, ...uptimeSummary } = (uptime ?? {}) as Record<string, unknown>
      return ok({
        ...compactMachine(m),
        telemetryAgent: m.telemetryAgent,
        telemetry: m.telemetry,
        uptime: uptimeSummary,
        openMaintenance: maintenance.filter((r) => r.status !== 'resolved'),
        recentEvents: events,
      })
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'list_sites',
  { title: 'List sites', description: 'Sites (locations) with machine counts.', inputSchema: {} },
  async () => {
    try {
      return ok(await api('GET', '/sites'))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'move_machine',
  {
    title: 'Move machine to a site',
    description: 'Move a machine to another site (or to no site). The move is recorded in the activity log. Requires operator or admin.',
    inputSchema: {
      machine: z.string().describe('Machine id or name'),
      siteId: z.string().nullable().describe('Target site id, or null for no site'),
      note: z.string().optional(),
    },
  },
  async ({ machine, siteId, note }) => {
    try {
      const m = await resolveMachine(machine)
      return ok(compactMachine(await api<Machine>('PATCH', `/machines/${m.id}/site`, { siteId, note })))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'list_maintenance',
  {
    title: 'List maintenance requests',
    description: 'Maintenance requests, most urgent first. Filter by status, priority or machine.',
    inputSchema: {
      status: z.enum(['submitted', 'in_progress', 'resolved']).optional(),
      priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
      machine: z.string().optional().describe('Machine id or name'),
    },
  },
  async ({ status, priority, machine }) => {
    try {
      const params = new URLSearchParams()
      if (status) params.set('status', status)
      if (priority) params.set('priority', priority)
      if (machine) params.set('machineId', (await resolveMachine(machine)).id)
      const q = params.toString()
      const rows = await api<Array<Record<string, unknown>>>('GET', `/maintenance${q ? `?${q}` : ''}`)
      return ok(
        rows.map((r) => ({
          id: r.id,
          machine: (r.machine as { name?: string } | null)?.name ?? null,
          type: r.type,
          priority: r.priority,
          status: r.status,
          description: r.description,
          submittedBy: (r.user as { name?: string } | null)?.name ?? 'telemetry',
          createdAt: r.createdAt,
          resolvedAt: r.resolvedAt,
        }))
      )
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'create_maintenance_request',
  {
    title: 'Create maintenance request',
    description: 'Open a maintenance request for a machine. Requires operator or admin.',
    inputSchema: {
      machine: z.string().describe('Machine id or name'),
      type: z.enum(['damage', 'repair', 'upgrade', 'checkout', 'failure']),
      priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
      description: z.string().min(1),
    },
  },
  async ({ machine, type, priority, description }) => {
    try {
      const m = await resolveMachine(machine)
      return ok(await api('POST', '/maintenance', { machineId: m.id, type, priority, description }))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'update_maintenance_status',
  {
    title: 'Update maintenance status',
    description: 'Move a maintenance request to in_progress or resolved, optionally adding a work-log note. Requires operator or admin.',
    inputSchema: {
      id: z.string(),
      status: z.enum(['submitted', 'in_progress', 'resolved']),
      note: z.string().optional().describe('Work-log entry to add'),
    },
  },
  async ({ id, status, note }) => {
    try {
      if (note) await api('POST', `/maintenance/${id}/updates`, { content: note })
      return ok(await api('PATCH', `/maintenance/${id}`, { status }))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'log_machine_event',
  {
    title: 'Log machine event',
    description: 'Record an event on a machine (info, warning, error, critical). Error and critical events notify admins and may open a failure ticket. Requires operator or admin.',
    inputSchema: {
      machine: z.string().describe('Machine id or name'),
      level: z.enum(['info', 'warning', 'error', 'critical']),
      code: z.string().max(64).optional().describe('Short stable identifier such as E42 or MOTOR_OVERTEMP'),
      message: z.string().min(1),
    },
  },
  async ({ machine, level, code, message }) => {
    try {
      const m = await resolveMachine(machine)
      return ok(await api('POST', `/machines/${m.id}/events`, { level, code, message }))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'list_events',
  {
    title: 'List recent events',
    description: 'Recent events across all machines (faults from telemetry, notes from operators), newest first.',
    inputSchema: {
      level: z.enum(['info', 'warning', 'error', 'critical']).optional(),
      siteId: z.string().optional(),
      limit: z.number().int().min(1).max(500).default(50),
    },
  },
  async ({ level, siteId, limit }) => {
    try {
      const params = new URLSearchParams({ limit: String(limit) })
      if (level) params.set('level', level)
      if (siteId) params.set('siteId', siteId)
      const rows = await api<Array<Record<string, unknown>>>('GET', `/events?${params}`)
      return ok(
        rows.map((e) => ({
          id: e.id,
          machine: (e.machine as { name?: string } | null)?.name ?? e.machineId,
          level: e.level,
          code: e.code,
          message: e.message,
          source: e.source,
          ticket: (e.maintenanceRequest as { id?: string; status?: string } | null) ?? null,
          createdAt: e.createdAt,
        }))
      )
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'get_system_status',
  {
    title: 'Get system status',
    description: 'Dash version and commit, and (for admins) whether an update is available.',
    inputSchema: {},
  },
  async () => {
    try {
      const version = await api('GET', '/system/version')
      let update: unknown = 'not available to this token (admin only)'
      try {
        update = await api('GET', '/system/update-check')
      } catch {
        // non-admin token
      }
      return ok({ version, update })
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'submit_feedback',
  {
    title: 'Submit feedback',
    description: 'File a feature request or bug report with this instance\'s admins (they decide whether it goes upstream to the Dash project).',
    inputSchema: {
      type: z.enum(['feature', 'bug']),
      title: z.string().min(3).max(120),
      description: z.string().min(10).max(5000),
    },
  },
  async ({ type, title, description }) => {
    try {
      return ok(await api('POST', '/feedback', { type, title, description, context: { userAgent: 'dash-mcp' } }))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'list_feedback',
  {
    title: 'List feedback',
    description: 'Feature requests and bug reports: your own, or every item for admin tokens.',
    inputSchema: { status: z.enum(['open', 'under_review', 'planned', 'forwarded', 'done', 'declined']).optional() },
  },
  async ({ status }) => {
    try {
      return ok(await api('GET', `/feedback${status ? `?status=${status}` : ''}`))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerTool(
  'get_fleet_overview',
  {
    title: 'Get fleet overview (hub)',
    description: 'For a hub: every remote Dash instance reporting here with its latest summary. Admin only.',
    inputSchema: {},
  },
  async () => {
    try {
      return ok(await api('GET', '/hub/instances'))
    } catch (e) {
      return failure(e)
    }
  }
)

server.registerResource(
  'api-guide',
  'dash://docs',
  { title: 'Dash API guide', description: 'Markdown guide to the HTTP API of this instance', mimeType: 'text/markdown' },
  async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: await api<string>('GET', '/docs', undefined, true) }] })
)

server.registerResource(
  'openapi',
  'dash://openapi',
  { title: 'Dash OpenAPI document', description: 'OpenAPI 3.1 description of this instance', mimeType: 'application/json' },
  async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: await api<string>('GET', '/openapi.json', undefined, true) }] })
)

server.registerPrompt(
  'fleet_status_summary',
  {
    title: 'Fleet status summary',
    description: 'Summarise the current state of the fleet: offline machines, open maintenance, recent failures.',
    argsSchema: { siteId: z.string().optional().describe('Limit to one site') },
  },
  ({ siteId }) => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text:
            `Using the Dash tools, produce a short status summary${siteId ? ` for site ${siteId}` : ''}: ` +
            'which machines are offline or degraded/broken and since when, open maintenance requests by priority, ' +
            'error/critical events in the last day, and anything that needs a person today. Call list_machines, ' +
            'list_maintenance (status submitted and in_progress) and list_events (level error, then critical) first.',
        },
      },
    ],
  })
)

const transport = new StdioServerTransport()
await server.connect(transport)
