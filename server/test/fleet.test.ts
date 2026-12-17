import { describe, expect, it } from 'vitest'
import { createMachine, createUser, prisma, registerAdmin, useServer, type TestUser } from './helpers.js'
import { fleetReportTick } from '../src/jobs/fleetReport.js'

const srv = useServer()
let admin: TestUser
let viewer: TestUser
let hubToken: string
let instanceId: string

describe('fleet sharing (reporter side)', () => {
  it('is off by default and the preview shows exactly what would be sent, with no personal data', async () => {
    const s = srv.current()
    admin = await registerAdmin(s, 'Pat Admin')
    viewer = await createUser(s, admin, 'viewer', 'Vera Viewer')
    const site = (await s.post('/sites', { name: 'Orlando Resort', address: '1 Secret Lane', notes: 'gate code 4242' }, admin.token)).data
    const m = await createMachine(s, admin, { name: 'Hugo', siteId: site.id, notes: 'internal note about a customer', alertEmails: 'ops@customer.com' })
    await s.post(`/machines/${m.id}/ips`, { label: 'wifi', ipAddress: '10.0.0.42' }, admin.token)
    await s.post('/maintenance', { machineId: m.id, type: 'failure', priority: 'critical', description: 'Fell over' }, admin.token)

    expect((await s.get('/fleet/settings', viewer.token)).status).toBe(403)
    const settings = await s.get('/fleet/settings', admin.token)
    expect(settings.status).toBe(200)
    expect(settings.data.enabled).toBe(false)
    expect(settings.data.tokenSet).toBe(false)
    expect(settings.data).not.toHaveProperty('token')

    const preview = await s.get('/fleet/preview', admin.token)
    expect(preview.status).toBe(200)
    const report = preview.data
    expect(report.schema).toBe(1)
    expect(report.instance.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(report.instance.sites).toEqual([{ id: site.id, name: 'Orlando Resort' }])
    expect(report.summary.machines).toBe(1)
    expect(report.summary.byStatus).toEqual({ available: 1 })
    expect(report.summary.openMaintenance).toEqual({ total: 1, byPriority: { critical: 1 } })
    expect(report.machines).toHaveLength(1)
    expect(report.machines[0]).toMatchObject({ name: 'Hugo', site: 'Orlando Resort', status: 'available', openMaintenance: 1 })

    const text = JSON.stringify(report)
    for (const secret of ['Pat Admin', 'Vera Viewer', admin.email, viewer.email, '1 Secret Lane', 'gate code', 'internal note', 'ops@customer.com', '10.0.0.42', 'dtk_', 'passwordHash']) {
      expect(text).not.toContain(secret)
    }
  })

  it('validates settings and refuses to enable without a hub and token', async () => {
    const s = srv.current()
    expect((await s.put('/fleet/settings', { hubUrl: 'not a url' }, admin.token)).status).toBe(400)
    expect((await s.put('/fleet/settings', { intervalMinutes: 1 }, admin.token)).status).toBe(400)
    const noTarget = await s.put('/fleet/settings', { enabled: true }, admin.token)
    expect(noTarget.status).toBe(400)
    expect(noTarget.data.error).toContain('hub URL and token')

    const saved = await s.put('/fleet/settings', { instanceName: 'Acme Robotics', includeMachines: false, intervalMinutes: 30 }, admin.token)
    expect(saved.status).toBe(200)
    expect(saved.data).toMatchObject({ instanceName: 'Acme Robotics', includeMachines: false, intervalMinutes: 30, enabled: false })

    const preview = await s.get('/fleet/preview', admin.token)
    expect(preview.data.instance.name).toBe('Acme Robotics')
    expect(preview.data).not.toHaveProperty('machines')

    // A personal access token cannot change sharing settings.
    const pat = (await s.post('/auth/tokens', { name: 'bot' }, admin.token)).data.token
    expect((await s.put('/fleet/settings', { instanceName: 'x' }, pat)).status).toBe(403)
    expect((await s.get('/fleet/settings', pat)).status).toBe(200)
  })

  it('reports end to end to a hub (this very server, registered as a hub instance)', async () => {
    const s = srv.current()
    // Hub side: register the instance and get its token.
    const registered = await s.post('/hub/instances', { name: 'Acme (customer)', notes: 'POC fleet' }, admin.token)
    expect(registered.status).toBe(201)
    expect(registered.data.token).toMatch(/^dhub_/)
    expect(registered.data.lastSeenAt).toBeNull()
    hubToken = registered.data.token
    instanceId = registered.data.id

    // Reporter side: point at the hub and send now.
    const saved = await s.put('/fleet/settings', { hubUrl: s.baseUrl, token: hubToken, includeMachines: true, enabled: true }, admin.token)
    expect(saved.status).toBe(200)
    expect(saved.data.enabled).toBe(true)
    expect(saved.data.tokenSet).toBe(true)
    expect(saved.data.tokenPreview).toMatch(/^dhub_.{5}…$/)

    const sent = await s.post('/fleet/send', {}, admin.token)
    expect(sent.status).toBe(200)
    expect(sent.data).toMatchObject({ ok: true, statusCode: 200, error: null })

    const status = (await s.get('/fleet/settings', admin.token)).data.status
    expect(status.lastSuccessAt).toBeTruthy()
    expect(status.lastError).toBeNull()

    // Hub side sees it.
    const list = await s.get('/hub/instances', admin.token)
    const inst = list.data.find((i: any) => i.id === instanceId)
    expect(inst.lastSeenAt).toBeTruthy()
    expect(inst.reportedName).toBe('Acme Robotics')
    expect(inst.lastReportVersion).toMatch(/^\d+\.\d+\.\d+/)
    expect(inst.summary.machines).toBe(1)
    expect(inst.machineCount).toBe(1)
    expect(inst).not.toHaveProperty('token')
    expect(inst).not.toHaveProperty('tokenHash')

    const detail = await s.get(`/hub/instances/${instanceId}`, admin.token)
    expect(detail.data.report.machines[0].name).toBe('Hugo')
    expect((await s.get(`/hub/instances/${instanceId}`, viewer.token)).status).toBe(403)
  })

  it('the periodic job honours enabled/interval and records failures', async () => {
    const s = srv.current()
    // Interval not yet elapsed since the manual send: nothing happens.
    expect(await fleetReportTick()).toBe(false)
    // Pretend the last attempt was long ago: the tick sends.
    await prisma.instanceSetting.update({
      where: { key: 'fleetSharingStatus' },
      data: { value: JSON.stringify({ lastAttemptAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), lastSuccessAt: null, lastError: null, lastStatusCode: null }) },
    })
    expect(await fleetReportTick()).toBe(true)
    expect((await s.get('/fleet/settings', admin.token)).data.status.lastSuccessAt).toBeTruthy()

    // Disabled: never sends, even when due.
    await s.put('/fleet/settings', { enabled: false }, admin.token)
    await prisma.instanceSetting.update({
      where: { key: 'fleetSharingStatus' },
      data: { value: JSON.stringify({ lastAttemptAt: null, lastSuccessAt: null, lastError: null, lastStatusCode: null }) },
    })
    expect(await fleetReportTick()).toBe(false)

    // A hub that rejects the token is reported as an error, not thrown.
    await s.put('/fleet/settings', { token: 'dhub_wrong_token_value_000000', enabled: true }, admin.token)
    const failed = await s.post('/fleet/send', {}, admin.token)
    expect(failed.status).toBe(502)
    expect(failed.data.ok).toBe(false)
    expect(failed.data.error).toContain('401')
    expect((await s.get('/fleet/settings', admin.token)).data.status.lastError).toContain('401')

    // Unreachable hub.
    await s.put('/fleet/settings', { hubUrl: 'http://127.0.0.1:9', token: hubToken }, admin.token)
    const down = await s.post('/fleet/send', {}, admin.token)
    expect(down.status).toBe(502)
    expect(down.data.error).toContain('Could not reach hub')
  })
})

describe('hub (receiving side)', () => {
  const post = (body: unknown, token = hubToken) =>
    srv.current().request('POST', '/hub/report', { body, headers: { Authorization: `Bearer ${token}` } })

  const minimal = () => ({
    schema: 1,
    instance: { name: 'Remote Co', version: '1.1.0', commit: 'abc1234', reportedAt: new Date().toISOString(), sites: [] },
    summary: { machines: 3, online: 2, offline: 1 },
    machines: [{ id: 'r1', name: 'Bot 1' }, { id: 'r2', name: 'Bot 2' }, { id: 'r3', name: 'Bot 3' }],
  })

  it('accepts reports only with a valid, enabled token and validates their shape', async () => {
    const s = srv.current()
    expect((await s.post('/hub/report', minimal())).status).toBe(401)
    expect((await post(minimal(), 'dhub_nope_nope_nope_nope_nope')).status).toBe(401)
    expect((await post(minimal(), admin.token)).status).toBe(401)
    expect((await post({ schema: 1 })).status).toBe(400)

    const ok = await post(minimal())
    expect(ok.status).toBe(200)
    expect(ok.data.ok).toBe(true)

    const inst = (await s.get(`/hub/instances/${instanceId}`, admin.token)).data
    expect(inst.reportedName).toBe('Remote Co')
    expect(inst.report.summary.machines).toBe(3)
    expect(inst.lastReportVersion).toBe('1.1.0')

    // Disabled on the hub: refused until re-enabled.
    await s.patch(`/hub/instances/${instanceId}`, { enabled: false }, admin.token)
    expect((await post(minimal())).status).toBe(403)
    await s.patch(`/hub/instances/${instanceId}`, { enabled: true }, admin.token)
    expect((await post(minimal())).status).toBe(200)
  })

  it('admins manage instances; tokens rotate; removal revokes', async () => {
    const s = srv.current()
    expect((await s.post('/hub/instances', { name: 'x' }, viewer.token)).status).toBe(403)
    expect((await s.post('/hub/instances', { name: '' }, admin.token)).status).toBe(400)
    const pat = (await s.post('/auth/tokens', { name: 'bot2' }, admin.token)).data.token
    expect((await s.post('/hub/instances', { name: 'via token' }, pat)).status).toBe(403)
    expect((await s.get('/hub/instances', pat)).status).toBe(200)

    const renamed = await s.patch(`/hub/instances/${instanceId}`, { name: 'Acme Robotics (POC)', notes: 'six units' }, admin.token)
    expect(renamed.data.name).toBe('Acme Robotics (POC)')

    const rotated = await s.post(`/hub/instances/${instanceId}/rotate-token`, {}, admin.token)
    expect(rotated.data.token).toMatch(/^dhub_/)
    expect((await post(minimal(), hubToken)).status).toBe(401)
    expect((await post(minimal(), rotated.data.token)).status).toBe(200)
    hubToken = rotated.data.token

    expect((await s.delete(`/hub/instances/${instanceId}`, viewer.token)).status).toBe(403)
    expect((await s.delete(`/hub/instances/${instanceId}`, admin.token)).status).toBe(200)
    expect((await s.delete(`/hub/instances/${instanceId}`, admin.token)).status).toBe(404)
    expect((await post(minimal(), hubToken)).status).toBe(401)
  })
})
