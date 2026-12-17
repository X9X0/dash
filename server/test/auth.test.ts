import { describe, expect, it } from 'vitest'
import { registerAdmin, uniqueEmail, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser

describe('auth', () => {
  it('makes the first registered account an admin and later ones viewers', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    expect(admin.role).toBe('admin')

    const second = await s.post('/auth/register', { email: uniqueEmail(), password: 'secret123', name: 'Second' })
    expect(second.status).toBe(201)
    expect(second.data.user.role).toBe('viewer')
    expect(typeof second.data.token).toBe('string')
  })

  it('honours REGISTRATION_ROLE and ALLOW_REGISTRATION=false', async () => {
    const s = srv.current()
    process.env.REGISTRATION_ROLE = 'operator'
    const op = await s.post('/auth/register', { email: uniqueEmail(), password: 'secret123', name: 'Op' })
    expect(op.data.user.role).toBe('operator')
    delete process.env.REGISTRATION_ROLE

    process.env.ALLOW_REGISTRATION = 'false'
    const blocked = await s.post('/auth/register', { email: uniqueEmail(), password: 'secret123', name: 'Nope' })
    expect(blocked.status).toBe(403)
    delete process.env.ALLOW_REGISTRATION
  })

  it('rejects bad credentials and malformed bodies', async () => {
    const s = srv.current()
    const email = uniqueEmail()
    await s.post('/auth/register', { email, password: 'secret123', name: 'Login Test' })

    const ok = await s.post('/auth/login', { email, password: 'secret123' })
    expect(ok.status).toBe(200)
    expect(ok.data.user.email).toBe(email)
    expect(ok.data.user).not.toHaveProperty('passwordHash')

    const bad = await s.post('/auth/login', { email, password: 'wrong' })
    expect(bad.status).toBe(401)
    const unknown = await s.post('/auth/login', { email: uniqueEmail('ghost'), password: 'x' })
    expect(unknown.status).toBe(401)
    const malformed = await s.post('/auth/login', { email: 'not-an-email', password: 'x' })
    expect(malformed.status).toBe(400)
  })

  it('protects authenticated routes and media tokens cannot be used as session tokens', async () => {
    const s = srv.current()
    const login = await s.post('/auth/login', { email: uniqueEmail('none'), password: 'x' })
    expect(login.status).toBe(401)

    expect((await s.get('/users/me')).status).toBe(401)
    expect((await s.get('/users/me', 'garbage.token.here')).status).toBe(401)

    const media = await s.get('/auth/media-token', admin.token)
    expect(media.status).toBe(200)
    expect(media.data.expiresIn).toBe(900)
    // A media token must not work as a bearer token for the regular API.
    expect((await s.get('/users/me', media.data.token)).status).toBe(401)
  })

  it('rate limits registration per address after five attempts', async () => {
    const s = srv.current()
    // The tests above already used five registration attempts from 127.0.0.1
    // (failed and blocked ones count too), so the next one must be refused.
    const limited = await s.post('/auth/register', { email: uniqueEmail(), password: 'secret123', name: 'Sixth' })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
  })
})
