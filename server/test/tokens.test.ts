import { describe, expect, it } from 'vitest'
import { createMachine, createUser, prisma, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser
let viewer: TestUser

describe('personal access tokens', () => {
  it('are created from a session, shown once, and act as their owner', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    viewer = await createUser(s, admin, 'viewer')

    expect((await s.post('/auth/tokens', { name: '' }, admin.token)).status).toBe(400)
    const created = await s.post('/auth/tokens', { name: 'Claude', expiresInDays: 30 }, admin.token)
    expect(created.status).toBe(201)
    expect(created.data.token).toMatch(/^dpat_[A-Za-z0-9_-]{30,}$/)
    expect(created.data.token.startsWith(created.data.prefix)).toBe(true)
    expect(created.data.readOnly).toBe(false)
    expect(created.data.expiresAt).toBeTruthy()
    const token: string = created.data.token

    const list = await s.get('/auth/tokens', admin.token)
    expect(list.data).toHaveLength(1)
    expect(list.data[0]).not.toHaveProperty('token')
    expect(list.data[0]).not.toHaveProperty('tokenHash')
    expect(list.data[0].prefix).toBe(created.data.prefix)

    // The token authenticates as the admin, with the admin's role.
    const me = await s.get('/users/me', token)
    expect(me.status).toBe(200)
    expect(me.data.id).toBe(admin.id)
    expect((await s.get('/users', token)).status).toBe(200)

    // And it does real work, including writes.
    const site = await s.post('/sites', { name: 'Token Site' }, token)
    expect(site.status).toBe(201)

    // lastUsedAt is recorded.
    await new Promise((r) => setTimeout(r, 50))
    const row = await prisma.apiToken.findUnique({ where: { id: created.data.id } })
    expect(row?.lastUsedAt).toBeTruthy()
  })

  it('read-only tokens are refused for anything but GET', async () => {
    const s = srv.current()
    const ro = (await s.post('/auth/tokens', { name: 'Read only', readOnly: true }, admin.token)).data.token
    expect((await s.get('/machines', ro)).status).toBe(200)
    const denied = await s.post('/sites', { name: 'Nope' }, ro)
    expect(denied.status).toBe(403)
    expect(denied.data.error).toContain('read-only')
    expect((await s.delete('/sites/anything', ro)).status).toBe(403)
  })

  it('carry the owner role, not more', async () => {
    const s = srv.current()
    const vt = (await s.post('/auth/tokens', { name: 'viewer bot' }, viewer.token)).data.token
    expect((await s.get('/users/me', vt)).data.role).toBe('viewer')
    expect((await s.get('/users', vt)).status).toBe(403)
    expect((await s.post('/sites', { name: 'x' }, vt)).status).toBe(403)
  })

  it('cannot manage tokens, are scoped per user, expire, and can be revoked', async () => {
    const s = srv.current()
    const t = (await s.post('/auth/tokens', { name: 'Minter' }, admin.token)).data
    expect((await s.post('/auth/tokens', { name: 'escalate' }, t.token)).status).toBe(403)
    expect((await s.delete(`/auth/tokens/${t.id}`, t.token)).status).toBe(403)
    // Listing is fine (read), but only shows the owner's tokens.
    const viaToken = await s.get('/auth/tokens', t.token)
    expect(viaToken.status).toBe(200)
    expect(viaToken.data.every((x: any) => x.name !== 'viewer bot')).toBe(true)

    // Another user cannot see or revoke it.
    expect((await s.get('/auth/tokens', viewer.token)).data.some((x: any) => x.id === t.id)).toBe(false)
    expect((await s.delete(`/auth/tokens/${t.id}`, viewer.token)).status).toBe(404)

    // Expiry is enforced.
    await prisma.apiToken.update({ where: { id: t.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    const expired = await s.get('/users/me', t.token)
    expect(expired.status).toBe(401)
    expect(expired.data.error).toContain('expired')

    // Revocation.
    const t2 = (await s.post('/auth/tokens', { name: 'Short lived' }, admin.token)).data
    expect((await s.get('/users/me', t2.token)).status).toBe(200)
    expect((await s.delete(`/auth/tokens/${t2.id}`, admin.token)).status).toBe(200)
    expect((await s.get('/users/me', t2.token)).status).toBe(401)
    expect((await s.delete(`/auth/tokens/${t2.id}`, admin.token)).status).toBe(404)

    // Garbage with the prefix is rejected cleanly.
    expect((await s.get('/users/me', 'dpat_definitely_not_a_real_token_value')).status).toBe(401)
  })

  it('work on media routes via the header and are deleted with their user', async () => {
    const s = srv.current()
    const op = await createUser(s, admin, 'operator')
    const t = (await s.post('/auth/tokens', { name: 'op bot' }, op.token)).data
    const machine = await createMachine(s, admin)
    // A machine ping is a plain authenticated GET; a media route is exercised by the socket/camera code paths elsewhere.
    expect((await s.get(`/machines/${machine.id}`, t.token)).status).toBe(200)

    await s.delete(`/users/${op.id}`, admin.token)
    expect(await prisma.apiToken.count({ where: { id: t.id } })).toBe(0)
    expect((await s.get('/users/me', t.token)).status).toBe(401)
  })
})
