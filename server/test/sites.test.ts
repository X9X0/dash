import { describe, expect, it } from 'vitest'
import { createMachine, createUser, prisma, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser
let operator: TestUser
let viewer: TestUser
let boston: { id: string; name: string }
let orlando: { id: string; name: string }

describe('sites', () => {
  it('admins manage sites; names are unique; everyone can read them', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    operator = await createUser(s, admin, 'operator')
    viewer = await createUser(s, admin, 'viewer')

    expect((await s.post('/sites', { name: 'Nope' }, operator.token)).status).toBe(403)
    expect((await s.post('/sites', { name: '' }, admin.token)).status).toBe(400)

    const b = await s.post('/sites', { name: 'Boston HQ', address: '1 Main St', timezone: 'America/New_York' }, admin.token)
    expect(b.status).toBe(201)
    expect(b.data.machineCount).toBe(0)
    boston = b.data
    const o = await s.post('/sites', { name: 'Orlando Park' }, admin.token)
    orlando = o.data

    expect((await s.post('/sites', { name: 'boston hq'.toUpperCase().replace('BOSTON HQ', 'Boston HQ') }, admin.token)).status).toBe(400)

    const list = await s.get('/sites', viewer.token)
    expect(list.status).toBe(200)
    expect(list.data.map((x: any) => x.name)).toEqual(['Boston HQ', 'Orlando Park'])

    const pub = await s.get('/sites/public')
    expect(pub.status).toBe(200)
    expect(pub.data[0]).toEqual({ id: boston.id, name: 'Boston HQ' })

    const renamed = await s.patch(`/sites/${orlando.id}`, { name: 'Orlando Resort', notes: 'guest-facing' }, admin.token)
    expect(renamed.data.name).toBe('Orlando Resort')
    orlando = renamed.data
    expect((await s.patch(`/sites/${orlando.id}`, { name: 'x' }, viewer.token)).status).toBe(403)
    expect((await s.get('/sites/does-not-exist', viewer.token)).status).toBe(404)
  })

  it('machines are assigned to sites, listed per site, and counted', async () => {
    const s = srv.current()
    const hugo = await createMachine(s, admin, { name: 'Hugo', siteId: boston.id })
    const spot = await createMachine(s, admin, { name: 'Spot', siteId: orlando.id, typeId: hugo.typeId })
    const unassigned = await createMachine(s, admin, { name: 'Bench', typeId: hugo.typeId })

    expect(hugo.site).toEqual({ id: boston.id, name: 'Boston HQ' })
    expect(unassigned.siteId).toBeNull()

    const inBoston = await s.get(`/machines?siteId=${boston.id}`, viewer.token)
    expect(inBoston.data.map((m: any) => m.id)).toEqual([hugo.id])
    const all = await s.get('/machines', viewer.token)
    expect(all.data.length).toBeGreaterThanOrEqual(3)
    expect(all.data.find((m: any) => m.id === spot.id).site.name).toBe('Orlando Resort')

    const pub = await s.get(`/machines/public?siteId=${orlando.id}`)
    expect(pub.data.map((m: any) => m.id)).toEqual([spot.id])
    expect(pub.data[0].site).toEqual({ id: orlando.id, name: 'Orlando Resort' })

    const sites = await s.get('/sites', admin.token)
    expect(sites.data.find((x: any) => x.id === boston.id).machineCount).toBe(1)
    expect(sites.data.find((x: any) => x.id === orlando.id).machineCount).toBe(1)

    expect((await s.post('/machines', { name: 'Ghost', typeId: hugo.typeId, model: 'x', location: 'y', siteId: 'missing' }, admin.token)).status).toBe(404)
  })

  it('operators move machines between sites and the move is logged with both names', async () => {
    const s = srv.current()
    const m = await createMachine(s, admin, { name: 'Traveller', siteId: boston.id })

    expect((await s.patch(`/machines/${m.id}/site`, { siteId: orlando.id }, viewer.token)).status).toBe(403)
    expect((await s.patch(`/machines/${m.id}/site`, { siteId: 'missing' }, operator.token)).status).toBe(404)
    expect((await s.patch(`/machines/missing/site`, { siteId: orlando.id }, operator.token)).status).toBe(404)

    const moved = await s.patch(`/machines/${m.id}/site`, { siteId: orlando.id, note: 'Season opening' }, operator.token)
    expect(moved.status).toBe(200)
    expect(moved.data.site).toEqual({ id: orlando.id, name: 'Orlando Resort' })

    const logs = await prisma.activityLog.findMany({ where: { machineId: m.id, action: 'machine_transferred' } })
    expect(logs).toHaveLength(1)
    expect(logs[0].details).toBe('Moved from Boston HQ to Orlando Resort: Season opening')
    expect(logs[0].userId).toBe(operator.id)

    // Same site again: no new log entry.
    await s.patch(`/machines/${m.id}/site`, { siteId: orlando.id }, operator.token)
    expect(await prisma.activityLog.count({ where: { machineId: m.id, action: 'machine_transferred' } })).toBe(1)

    // Admin edit form path logs too, including moving to "no site".
    const cleared = await s.patch(`/machines/${m.id}`, { siteId: null }, admin.token)
    expect(cleared.data.siteId).toBeNull()
    const latest = await prisma.activityLog.findFirst({ where: { machineId: m.id, action: 'machine_transferred' }, orderBy: { timestamp: 'desc' } })
    expect(latest?.details).toBe('Moved from Orlando Resort to no site')
  })

  it('deleting a site keeps its machines, unassigned', async () => {
    const s = srv.current()
    const temp = await s.post('/sites', { name: 'Pop-up Venue' }, admin.token)
    const m = await createMachine(s, admin, { name: 'Popup Bot', siteId: temp.data.id })

    expect((await s.delete(`/sites/${temp.data.id}`, operator.token)).status).toBe(403)
    expect((await s.delete(`/sites/${temp.data.id}`, admin.token)).status).toBe(200)
    expect((await s.delete(`/sites/${temp.data.id}`, admin.token)).status).toBe(404)

    const after = await s.get(`/machines/${m.id}`, admin.token)
    expect(after.status).toBe(200)
    expect(after.data.siteId).toBeNull()
    expect(after.data.site).toBeNull()
  })
})
