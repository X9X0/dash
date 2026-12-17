import { describe, expect, it } from 'vitest'
import { createMachine, createUser, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser

describe('maintenance requests', () => {
  it('operators submit, viewers may only read, critical requests notify admins', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    const operator = await createUser(s, admin, 'operator')
    const viewer = await createUser(s, admin, 'viewer')
    const machine = await createMachine(s, admin)

    const denied = await s.post('/maintenance', { machineId: machine.id, type: 'repair', description: 'Viewer attempt' }, viewer.token)
    expect(denied.status).toBe(403)

    const created = await s.post(
      '/maintenance',
      { machineId: machine.id, type: 'damage', priority: 'critical', description: 'Arm joint seized during demo' },
      operator.token
    )
    expect(created.status).toBe(201)
    expect(created.data.status).toBe('submitted')
    expect(created.data.machine.id).toBe(machine.id)

    const notifications = await s.get('/notifications', admin.token)
    expect(notifications.data.some((n: any) => n.type === 'critical_maintenance')).toBe(true)

    const list = await s.get('/maintenance', viewer.token)
    expect(list.status).toBe(200)
    expect(list.data.find((r: any) => r.id === created.data.id)).toBeTruthy()

    const unknownMachine = await s.post('/maintenance', { machineId: 'nope', type: 'repair', description: 'x' }, operator.token)
    expect(unknownMachine.status).toBe(404)
  })

  it('status moves to resolved with a timestamp; only admins delete', async () => {
    const s = srv.current()
    const operator = await createUser(s, admin, 'operator')
    const machine = await createMachine(s, admin)
    const created = await s.post('/maintenance', { machineId: machine.id, type: 'repair', description: 'Replace belt' }, operator.token)

    const progress = await s.patch(`/maintenance/${created.data.id}`, { status: 'in_progress' }, operator.token)
    expect(progress.data.status).toBe('in_progress')
    const resolved = await s.patch(`/maintenance/${created.data.id}`, { status: 'resolved' }, operator.token)
    expect(resolved.data.status).toBe('resolved')
    expect(resolved.data.resolvedAt).toBeTruthy()

    const update = await s.post(`/maintenance/${created.data.id}/updates`, { content: 'Belt replaced, tested OK' }, operator.token)
    expect(update.status).toBe(201)
    const updates = await s.get(`/maintenance/${created.data.id}/updates`, operator.token)
    expect(updates.data).toHaveLength(1)

    expect((await s.delete(`/maintenance/${created.data.id}`, operator.token)).status).toBe(403)
    expect((await s.delete(`/maintenance/${created.data.id}`, admin.token)).status).toBe(200)
    expect((await s.get(`/maintenance/${created.data.id}`, admin.token)).status).toBe(404)
  })
})
