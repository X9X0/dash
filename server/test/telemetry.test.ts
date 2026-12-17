import { describe, expect, it } from 'vitest'
import { createMachine, createUser, prisma, registerAdmin, useServer, type TestUser } from './helpers.js'
import { checkTelemetryStaleness } from '../src/jobs/uptimeMonitoring.js'

const srv = useServer()
let admin: TestUser
let operator: TestUser
let viewer: TestUser
let machine: { id: string; name: string }
let key: string

const report = (body: unknown, k = key) =>
  srv.current().request('POST', '/telemetry', { body, headers: { Authorization: `Bearer ${k}` } })

describe('telemetry', () => {
  it('admins issue and rotate machine keys; only a prefix is ever shown', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    operator = await createUser(s, admin, 'operator')
    viewer = await createUser(s, admin, 'viewer')
    machine = await createMachine(s, admin, { name: 'Hugo' })

    expect((await s.post(`/machines/${machine.id}/telemetry-key`, {}, operator.token)).status).toBe(403)
    expect((await s.post('/machines/missing/telemetry-key', {}, admin.token)).status).toBe(404)

    const issued = await s.post(`/machines/${machine.id}/telemetry-key`, {}, admin.token)
    expect(issued.status).toBe(201)
    expect(issued.data.key).toMatch(/^dtk_[A-Za-z0-9_-]{20,}$/)
    expect(issued.data.key.startsWith(issued.data.prefix)).toBe(true)
    const firstKey = issued.data.key

    const detail = await s.get(`/machines/${machine.id}`, viewer.token)
    expect(detail.data.telemetryKeyPrefix).toBe(issued.data.prefix)
    expect(detail.data).not.toHaveProperty('telemetryKeyHash')
    const list = await s.get('/machines', viewer.token)
    expect(list.data.every((m: any) => !('telemetryKeyHash' in m))).toBe(true)
    const pub = await s.get('/machines/public')
    expect(pub.data.every((m: any) => !('telemetryKeyHash' in m) && !('telemetryKeyPrefix' in m))).toBe(true)

    // The key works, a rotated key replaces it.
    expect((await s.request('GET', '/telemetry/me', { headers: { Authorization: `Bearer ${firstKey}` } })).status).toBe(200)
    const rotated = await s.post(`/machines/${machine.id}/telemetry-key`, {}, admin.token)
    key = rotated.data.key
    expect((await s.request('GET', '/telemetry/me', { headers: { Authorization: `Bearer ${firstKey}` } })).status).toBe(401)
    const me = await s.request('GET', '/telemetry/me', { headers: { Authorization: `Bearer ${key}` } })
    expect(me.status).toBe(200)
    expect(me.data).toMatchObject({ id: machine.id, name: 'Hugo' })

    // User tokens are not machine keys and vice versa.
    expect((await s.request('GET', '/telemetry/me', { headers: { Authorization: `Bearer ${admin.token}` } })).status).toBe(401)
    expect((await s.get('/users/me', key)).status).toBe(401)
    expect((await s.request('GET', '/telemetry/me')).status).toBe(401)
  })

  it('a report is a heartbeat: metrics stored, machine online, status and hours applied', async () => {
    const s = srv.current()
    const res = await report({
      status: 'in_use',
      hoursDelta: 0.25,
      metrics: { load1: 0.42, mem: { percent: 61 }, battery: { percent: 88 } },
      agent: { name: 'dash-agent', version: '1.0.0' },
    })
    expect(res.status).toBe(200)
    expect(res.data.ok).toBe(true)
    expect(res.data.received).toMatchObject({ metrics: true, events: 0, hoursAdded: 0.25 })

    const m = (await s.get(`/machines/${machine.id}`, viewer.token)).data
    expect(m.isOnline).toBe(true)
    expect(m.lastTelemetryAt).toBeTruthy()
    expect(m.telemetry).toEqual({ load1: 0.42, mem: { percent: 61 }, battery: { percent: 88 } })
    expect(m.telemetryAgent).toBe('dash-agent/1.0.0')
    expect(m.status).toBe('in_use')
    expect(m.hourMeter).toBe(0.25)

    const statusLogs = await prisma.machineStatusLog.findMany({ where: { machineId: machine.id } })
    expect(statusLogs.some((l) => l.source === 'telemetry' && l.status === 'in_use')).toBe(true)
    const hours = await prisma.hourEntry.findMany({ where: { machineId: machine.id } })
    expect(hours).toHaveLength(1)
    expect(hours[0].userId).toBeNull()
    const uptime = await prisma.uptimeEvent.findMany({ where: { machineId: machine.id } })
    expect(uptime.map((u) => u.status)).toEqual(['online'])

    // Absolute meter only moves forward; a lower reading is ignored.
    expect((await report({ hourMeter: 2 })).data.received.hoursAdded).toBe(1.75)
    expect((await report({ hourMeter: 1 })).data.received.hoursAdded).toBe(0)
    expect((await s.get(`/machines/${machine.id}`, viewer.token)).data.hourMeter).toBe(2)

    // Same status again: no extra status log.
    await report({ status: 'in_use' })
    expect(await prisma.machineStatusLog.count({ where: { machineId: machine.id, source: 'telemetry' } })).toBe(1)
  })

  it('validates reports', async () => {
    expect((await report({ status: 'exploded' })).status).toBe(400)
    expect((await report({ hoursDelta: 48 })).status).toBe(400)
    expect((await report({ events: [{ level: 'loud', message: 'x' }] })).status).toBe(400)
    expect((await report({ events: Array.from({ length: 51 }, () => ({ level: 'info', message: 'x' })) })).status).toBe(400)
    const big = await report({ metrics: { blob: 'x'.repeat(17 * 1024) } })
    expect(big.status).toBe(400)
    expect(big.data.error).toContain('KB')
    expect((await report({}, 'dtk_notarealkey_000000000000')).status).toBe(401)
  })

  it('error and critical events notify admins and open one failure ticket per fault code', async () => {
    const s = srv.current()
    const res = await report({
      events: [
        { level: 'info', code: 'BOOT', message: 'Started' },
        { level: 'critical', code: 'MOTOR_OVERTEMP', message: 'Left hip motor at 95C', data: { tempC: 95 } },
      ],
    })
    expect(res.status).toBe(200)
    expect(res.data.received.events).toBe(2)
    expect(res.data.received.ticketsOpened).toHaveLength(1)
    const ticketId = res.data.received.ticketsOpened[0]

    const ticket = (await s.get(`/maintenance/${ticketId}`, viewer.token)).data
    expect(ticket.type).toBe('failure')
    expect(ticket.priority).toBe('critical')
    expect(ticket.user).toBeNull()
    expect(ticket.description).toContain('[MOTOR_OVERTEMP] Left hip motor at 95C')
    expect(ticket.description).toContain("Hugo's telemetry")

    const events = await s.get(`/machines/${machine.id}/events`, viewer.token)
    expect(events.status).toBe(200)
    expect(events.data).toHaveLength(2)
    const critical = events.data.find((e: any) => e.level === 'critical')
    expect(critical.data).toEqual({ tempC: 95 })
    expect(critical.maintenanceRequest.id).toBe(ticketId)
    expect(critical.source).toBe('telemetry')
    expect((await s.get(`/machines/${machine.id}/events?level=info`, viewer.token)).data).toHaveLength(1)

    const notes = await s.get('/notifications', admin.token)
    const failure = notes.data.find((n: any) => n.type === 'machine_failure')
    expect(failure.title).toBe('Critical failure: Hugo')
    expect(failure.message).toContain('[MOTOR_OVERTEMP]')
    expect(failure.message).toContain('maintenance request opened')

    // Same code again within a day: attaches to the existing ticket, no new one.
    const again = await report({ events: [{ level: 'error', code: 'MOTOR_OVERTEMP', message: 'Still hot' }] })
    expect(again.data.received.ticketsOpened).toEqual([ticketId])
    expect(await prisma.maintenanceRequest.count({ where: { machineId: machine.id, type: 'failure' } })).toBe(1)

    // Different code: a new high-priority ticket.
    const other = await report({ events: [{ level: 'error', code: 'CAMERA_LOST', message: 'No frames for 30s' }] })
    expect(other.data.received.ticketsOpened[0]).not.toBe(ticketId)
    expect((await s.get(`/maintenance/${other.data.received.ticketsOpened[0]}`, viewer.token)).data.priority).toBe('high')

    // Once the ticket is resolved, the same code opens a fresh one.
    await s.patch(`/maintenance/${ticketId}`, { status: 'resolved' }, operator.token)
    const after = await report({ events: [{ level: 'critical', code: 'MOTOR_OVERTEMP', message: 'Hot again' }] })
    expect(after.data.received.ticketsOpened[0]).not.toBe(ticketId)
  })

  it('auto-ticketing can be switched off per machine; events are still kept and notified', async () => {
    const s = srv.current()
    const quiet = await createMachine(s, admin, { name: 'Quiet', autoTicketOnFailure: false })
    const k = (await s.post(`/machines/${quiet.id}/telemetry-key`, {}, admin.token)).data.key
    const res = await report({ events: [{ level: 'critical', code: 'X', message: 'boom' }] }, k)
    expect(res.data.received.ticketsOpened).toEqual([])
    expect(await prisma.maintenanceRequest.count({ where: { machineId: quiet.id } })).toBe(0)
    expect(await prisma.machineEvent.count({ where: { machineId: quiet.id } })).toBe(1)
    expect((await s.get('/notifications', admin.token)).data.some((n: any) => n.title === 'Critical failure: Quiet')).toBe(true)

    const toggled = await s.patch(`/machines/${quiet.id}`, { autoTicketOnFailure: true, telemetryTimeoutMinutes: 3 }, admin.token)
    expect(toggled.data.autoTicketOnFailure).toBe(true)
    expect(toggled.data.telemetryTimeoutMinutes).toBe(3)
  })

  it('operators log events by hand; viewers cannot; the global feed lists them', async () => {
    const s = srv.current()
    expect((await s.post(`/machines/${machine.id}/events`, { level: 'warning', message: 'Wobbly' }, viewer.token)).status).toBe(403)
    expect((await s.post(`/machines/${machine.id}/events`, { level: 'warning', message: '' }, operator.token)).status).toBe(400)
    expect((await s.post(`/machines/missing/events`, { level: 'warning', message: 'x' }, operator.token)).status).toBe(404)

    const manual = await s.post(`/machines/${machine.id}/events`, { level: 'error', code: 'FELL', message: 'Fell over at the entrance' }, operator.token)
    expect(manual.status).toBe(201)
    expect(manual.data.source).toBe('manual')
    expect(manual.data.user.id).toBe(operator.id)
    expect(manual.data.maintenanceRequest).toBeTruthy()
    const ticket = (await s.get(`/maintenance/${manual.data.maintenanceRequest.id}`, viewer.token)).data
    expect(ticket.user.id).toBe(operator.id)
    expect(ticket.type).toBe('failure')

    const feed = await s.get('/events?level=error', viewer.token)
    expect(feed.status).toBe(200)
    expect(feed.data[0].machine).toMatchObject({ id: machine.id, name: 'Hugo' })
    expect(feed.data.every((e: any) => e.level === 'error')).toBe(true)
    expect((await s.get('/events')).status).toBe(401)
  })

  it('silence beyond the timeout marks the machine offline, with an uptime event and alert', async () => {
    const s = srv.current()
    await report({})
    expect((await s.get(`/machines/${machine.id}`, viewer.token)).data.isOnline).toBe(true)

    // Pretend the last report was 20 minutes ago (timeout defaults to 10).
    await prisma.machine.update({ where: { id: machine.id }, data: { lastTelemetryAt: new Date(Date.now() - 20 * 60 * 1000) } })
    await checkTelemetryStaleness()

    const m = (await s.get(`/machines/${machine.id}`, viewer.token)).data
    expect(m.isOnline).toBe(false)
    expect(m.lastOfflineAt).toBeTruthy()
    const uptime = await prisma.uptimeEvent.findMany({ where: { machineId: machine.id }, orderBy: { timestamp: 'asc' } })
    expect(uptime[uptime.length - 1].status).toBe('offline')
    expect((await s.get('/notifications', admin.token)).data.some((n: any) => n.type === 'machine_offline')).toBe(true)

    // Next report brings it back online and records the transition.
    await report({})
    expect((await s.get(`/machines/${machine.id}`, viewer.token)).data.isOnline).toBe(true)
    const latest = await prisma.uptimeEvent.findFirst({ where: { machineId: machine.id }, orderBy: { timestamp: 'desc' } })
    expect(latest?.status).toBe('online')
    expect(latest?.durationSeconds).toBeGreaterThanOrEqual(0)
  })

  it('revoking the key shuts the door', async () => {
    const s = srv.current()
    expect((await s.delete(`/machines/${machine.id}/telemetry-key`, operator.token)).status).toBe(403)
    expect((await s.delete(`/machines/${machine.id}/telemetry-key`, admin.token)).status).toBe(200)
    expect((await report({})).status).toBe(401)
    expect((await s.get(`/machines/${machine.id}`, viewer.token)).data.telemetryKeyPrefix).toBeNull()
  })

  it('maintenance requests accept the failure type and tolerate a missing user', async () => {
    const s = srv.current()
    const created = await s.post('/maintenance', { machineId: machine.id, type: 'failure', priority: 'high', description: 'Observed failure' }, operator.token)
    expect(created.status).toBe(201)
    expect(created.data.type).toBe('failure')
    const list = await s.get('/maintenance?status=submitted', viewer.token)
    expect(list.status).toBe(200)
    expect(list.data.some((r: any) => r.user === null)).toBe(true)
  })
})
