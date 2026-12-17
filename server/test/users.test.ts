import { describe, expect, it } from 'vitest'
import { createUser, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser

describe('users', () => {
  it('admin creates users; non-admins cannot list or create', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    const viewer = await createUser(s, admin, 'viewer')
    const operator = await createUser(s, admin, 'operator')

    const list = await s.get('/users', admin.token)
    expect(list.status).toBe(200)
    expect(list.data.map((u: any) => u.id)).toEqual(expect.arrayContaining([viewer.id, operator.id]))

    expect((await s.get('/users', viewer.token)).status).toBe(403)
    expect((await s.get('/users', operator.token)).status).toBe(403)
    expect((await s.post('/users', { name: 'x', email: 'x@x.com', role: 'admin', password: 'secret1' }, operator.token)).status).toBe(403)
  })

  it('users edit themselves but not others, and roles only via admin', async () => {
    const s = srv.current()
    const viewer = await createUser(s, admin, 'viewer')
    const other = await createUser(s, admin, 'viewer')

    const self = await s.patch(`/users/${viewer.id}`, { name: 'Renamed', role: 'admin' }, viewer.token)
    expect(self.status).toBe(200)
    expect(self.data.name).toBe('Renamed')
    expect(self.data.role).toBe('viewer') // role change ignored for non-admins

    expect((await s.patch(`/users/${other.id}`, { name: 'Hacked' }, viewer.token)).status).toBe(403)

    const promoted = await s.patch(`/users/${viewer.id}`, { role: 'operator' }, admin.token)
    expect(promoted.data.role).toBe('operator')
  })

  it('changing your own password needs the current one; admins reset without it', async () => {
    const s = srv.current()
    const u = await createUser(s, admin, 'viewer')
    expect((await s.patch(`/users/${u.id}`, { password: 'newpass123' }, u.token)).status).toBe(400)
    expect((await s.patch(`/users/${u.id}`, { password: 'newpass123', currentPassword: 'wrong' }, u.token)).status).toBe(400)
    expect((await s.patch(`/users/${u.id}`, { password: 'newpass123', currentPassword: u.password }, u.token)).status).toBe(200)
    expect((await s.post('/auth/login', { email: u.email, password: 'newpass123' })).status).toBe(200)

    expect((await s.patch(`/users/${u.id}`, { password: 'adminset123' }, admin.token)).status).toBe(200)
    expect((await s.post('/auth/login', { email: u.email, password: 'adminset123' })).status).toBe(200)
  })

  it('never removes the last administrator and never deletes yourself', async () => {
    const s = srv.current()
    expect((await s.patch(`/users/${admin.id}`, { role: 'viewer' }, admin.token)).status).toBe(400)
    expect((await s.delete(`/users/${admin.id}`, admin.token)).status).toBe(400)

    const second = await createUser(s, admin, 'admin')
    const demote = await s.patch(`/users/${second.id}`, { role: 'viewer' }, admin.token)
    expect(demote.status).toBe(200)
    expect((await s.delete(`/users/${second.id}`, admin.token)).status).toBe(200)
    expect((await s.delete(`/users/${second.id}`, admin.token)).status).toBe(404)
  })
})
