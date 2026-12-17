import { join } from 'path'
import { describe, expect, it, afterAll } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createMachine, createUser, registerAdmin, useServer } from './helpers.js'
import { projectRoot } from '../src/lib/paths.js'

const srv = useServer()
const clients: Client[] = []

/** Spawn the MCP server (from source via tsx) pointed at the test Dash with the given token. */
async function connect(token: string): Promise<Client> {
  const transport = new StdioClientTransport({
    command: join(projectRoot, 'node_modules', '.bin', 'tsx'),
    args: [join(projectRoot, 'mcp', 'src', 'index.ts')],
    env: { ...(process.env as Record<string, string>), DASH_URL: srv.current().baseUrl, DASH_TOKEN: token },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await client.connect(transport)
  clients.push(client)
  return client
}

function text(result: { content?: unknown }): string {
  const content = result.content as Array<{ type: string; text?: string }>
  return content.map((c) => c.text ?? '').join('\n')
}

afterAll(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})))
})

describe('dash-mcp server', () => {
  it('exposes tools, resources and a prompt, and acts with the token owner\'s rights', async () => {
    const s = srv.current()
    const admin = await registerAdmin(s)
    const viewer = await createUser(s, admin, 'viewer')
    const site = (await s.post('/sites', { name: 'Orlando Resort' }, admin.token)).data
    const hugo = await createMachine(s, admin, { name: 'Hugo', siteId: site.id })
    await createMachine(s, admin, { name: 'Spot', typeId: hugo.typeId })
    await s.post('/maintenance', { machineId: hugo.id, type: 'failure', priority: 'critical', description: 'Fell over' }, admin.token)

    const rwToken = (await s.post('/auth/tokens', { name: 'mcp rw' }, admin.token)).data.token as string
    const roToken = (await s.post('/auth/tokens', { name: 'mcp ro', readOnly: true }, viewer.token)).data.token as string

    const rw = await connect(rwToken)
    const tools = (await rw.listTools()).tools.map((t) => t.name).sort()
    expect(tools).toEqual(
      [
        'create_maintenance_request', 'get_fleet_overview', 'get_machine', 'get_system_status', 'list_events',
        'list_feedback', 'list_maintenance', 'list_machines', 'list_sites', 'log_machine_event', 'move_machine',
        'submit_feedback', 'update_maintenance_status',
      ].sort()
    )
    expect((await rw.listResources()).resources.map((r) => r.uri).sort()).toEqual(['dash://docs', 'dash://openapi'])
    expect((await rw.listPrompts()).prompts.map((p) => p.name)).toEqual(['fleet_status_summary'])

    // Reads
    const machines = JSON.parse(text(await rw.callTool({ name: 'list_machines', arguments: {} })))
    expect(machines.map((m: any) => m.name).sort()).toEqual(['Hugo', 'Spot'])
    expect(machines.find((m: any) => m.name === 'Hugo').site).toBe('Orlando Resort')
    const atSite = JSON.parse(text(await rw.callTool({ name: 'list_machines', arguments: { siteId: site.id } })))
    expect(atSite.map((m: any) => m.name)).toEqual(['Hugo'])

    const detail = JSON.parse(text(await rw.callTool({ name: 'get_machine', arguments: { machine: 'hugo' } })))
    expect(detail.id).toBe(hugo.id)
    expect(detail.openMaintenance).toHaveLength(1)
    expect(detail.openMaintenance[0].priority).toBe('critical')

    const ambiguous = await rw.callTool({ name: 'get_machine', arguments: { machine: 'o' } })
    expect(ambiguous.isError).toBe(true)
    expect(text(ambiguous)).toContain('matches several machines')
    const missing = await rw.callTool({ name: 'get_machine', arguments: { machine: 'Atlas' } })
    expect(missing.isError).toBe(true)
    expect(text(missing)).toContain('No machine matches')

    const sites = JSON.parse(text(await rw.callTool({ name: 'list_sites', arguments: {} })))
    expect(sites[0]).toMatchObject({ name: 'Orlando Resort', machineCount: 1 })

    const maint = JSON.parse(text(await rw.callTool({ name: 'list_maintenance', arguments: { status: 'submitted' } })))
    expect(maint[0]).toMatchObject({ machine: 'Hugo', type: 'failure', priority: 'critical' })

    const status = JSON.parse(text(await rw.callTool({ name: 'get_system_status', arguments: {} })))
    expect(status.version.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(status.update.supported).toBe(true)

    // Writes with the read-write admin token
    const event = JSON.parse(text(await rw.callTool({ name: 'log_machine_event', arguments: { machine: 'Spot', level: 'warning', code: 'WOBBLE', message: 'Wobbly gait' } })))
    expect(event).toMatchObject({ level: 'warning', code: 'WOBBLE', source: 'manual' })
    const events = JSON.parse(text(await rw.callTool({ name: 'list_events', arguments: { level: 'warning' } })))
    expect(events[0]).toMatchObject({ machine: 'Spot', code: 'WOBBLE' })

    const created = JSON.parse(text(await rw.callTool({ name: 'create_maintenance_request', arguments: { machine: 'Spot', type: 'repair', priority: 'high', description: 'Replace left knee actuator' } })))
    expect(created.machine.name).toBe('Spot')
    const resolved = JSON.parse(text(await rw.callTool({ name: 'update_maintenance_status', arguments: { id: created.id, status: 'resolved', note: 'Actuator replaced' } })))
    expect(resolved.status).toBe('resolved')
    expect((await s.get(`/maintenance/${created.id}/updates`, admin.token)).data[0].content).toBe('Actuator replaced')

    const moved = JSON.parse(text(await rw.callTool({ name: 'move_machine', arguments: { machine: 'Spot', siteId: site.id, note: 'Season opening' } })))
    expect(moved.site).toBe('Orlando Resort')

    const fb = JSON.parse(text(await rw.callTool({ name: 'submit_feedback', arguments: { type: 'feature', title: 'MCP tool for reservations', description: 'It would be handy to book machines from Claude.' } })))
    expect(fb.status).toBe('open')
    expect(JSON.parse(text(await rw.callTool({ name: 'list_feedback', arguments: {} }))).some((f: any) => f.id === fb.id)).toBe(true)

    const fleet = JSON.parse(text(await rw.callTool({ name: 'get_fleet_overview', arguments: {} })))
    expect(Array.isArray(fleet)).toBe(true)

    // Resources
    const docs = await rw.readResource({ uri: 'dash://docs' })
    expect((docs.contents[0] as { text: string }).text).toContain('# Dash API')
    const openapi = JSON.parse((await rw.readResource({ uri: 'dash://openapi' })).contents[0].text as string)
    expect(openapi.openapi).toBe('3.1.0')

    const prompt = await rw.getPrompt({ name: 'fleet_status_summary', arguments: { siteId: site.id } })
    expect((prompt.messages[0].content as { text: string }).text).toContain(site.id)

    // Read-only viewer token: reads work, writes and admin tools fail with hints
    const ro = await connect(roToken)
    expect(JSON.parse(text(await ro.callTool({ name: 'list_machines', arguments: {} }))).length).toBe(2)
    const denied = await ro.callTool({ name: 'log_machine_event', arguments: { machine: 'Hugo', level: 'info', message: 'x' } })
    expect(denied.isError).toBe(true)
    expect(text(denied)).toContain('read-only')
    const noFleet = await ro.callTool({ name: 'get_fleet_overview', arguments: {} })
    expect(noFleet.isError).toBe(true)
    expect(text(noFleet)).toContain('403')
    const viewerStatus = JSON.parse(text(await ro.callTool({ name: 'get_system_status', arguments: {} })))
    expect(viewerStatus.update).toContain('admin only')
  })
})
