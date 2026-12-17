import { afterEach, describe, expect, it } from 'vitest'
import { createUser, prisma, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser
let viewer: TestUser

describe('feedback destination setting', () => {
  afterEach(() => {
    delete process.env.UPSTREAM_REPO
  })

  it('defaults to the Dash project, or to UPSTREAM_REPO when that env var is set', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    viewer = await createUser(s, admin, 'viewer')

    expect((await s.get('/settings/feedback', viewer.token)).status).toBe(403)
    const def = await s.get('/settings/feedback', admin.token)
    expect(def.status).toBe(200)
    expect(def.data).toMatchObject({ mode: 'upstream', repo: 'X9X0/dash', defaultRepo: 'X9X0/dash', tokenConfigured: false, envRepo: null })

    process.env.UPSTREAM_REPO = 'acme/dash-fork'
    const seeded = await s.get('/settings/feedback', admin.token)
    expect(seeded.data).toMatchObject({ mode: 'custom', repo: 'acme/dash-fork', envRepo: 'acme/dash-fork' })
  })

  it('admins switch between the main repo, a fork and local-only; forwarding follows', async () => {
    const s = srv.current()
    const item = (await s.post('/feedback', { type: 'feature', title: 'Fork routing', description: 'Send requests to our own fork.' }, viewer.token)).data

    expect((await s.put('/settings/feedback', { mode: 'custom', repo: 'not a repo' }, admin.token)).status).toBe(400)
    expect((await s.put('/settings/feedback', { mode: 'sideways' }, admin.token)).status).toBe(400)
    expect((await s.put('/settings/feedback', { mode: 'local' }, viewer.token)).status).toBe(403)

    const fork = await s.put('/settings/feedback', { mode: 'custom', repo: 'acme/dash-private' }, admin.token)
    expect(fork.status).toBe(200)
    expect(fork.data).toMatchObject({ mode: 'custom', repo: 'acme/dash-private' })
    const preview = await s.get(`/feedback/${item.id}/forward-preview`, admin.token)
    expect(preview.data.repo).toBe('acme/dash-private')
    expect(preview.data.destination).toBe('custom')
    expect(preview.data.newIssueUrl).toContain('github.com/acme/dash-private/issues/new')
    const forward = await s.post(`/feedback/${item.id}/forward`, {}, admin.token)
    expect(forward.data.url).toContain('acme/dash-private')

    // The env var no longer wins once a setting is stored.
    process.env.UPSTREAM_REPO = 'someone/else'
    expect((await s.get('/settings/feedback', admin.token)).data.repo).toBe('acme/dash-private')

    const local = await s.put('/settings/feedback', { mode: 'local' }, admin.token)
    expect(local.data.mode).toBe('local')
    const blockedPreview = await s.get(`/feedback/${item.id}/forward-preview`, admin.token)
    expect(blockedPreview.status).toBe(400)
    expect(blockedPreview.data.destination).toBe('local')
    expect((await s.post(`/feedback/${item.id}/forward`, {}, admin.token)).status).toBe(400)
    // Submitting and triaging still work locally.
    expect((await s.patch(`/feedback/${item.id}`, { status: 'planned' }, admin.token)).status).toBe(200)

    const back = await s.put('/settings/feedback', { mode: 'upstream', repo: 'ignored/when-upstream' }, admin.token)
    expect(back.data.repo).toBe('X9X0/dash')
    expect((await s.get(`/feedback/${item.id}/forward-preview`, admin.token)).data.repo).toBe('X9X0/dash')

    // A personal access token may read but not change the setting.
    const pat = (await s.post('/auth/tokens', { name: 'bot' }, admin.token)).data.token
    expect((await s.get('/settings/feedback', pat)).status).toBe(200)
    expect((await s.put('/settings/feedback', { mode: 'local' }, pat)).status).toBe(403)

    // Corrupt stored JSON falls back to the default instead of breaking.
    delete process.env.UPSTREAM_REPO
    await prisma.instanceSetting.update({ where: { key: 'feedbackDestination' }, data: { value: '{not json' } })
    expect((await s.get('/settings/feedback', admin.token)).data.mode).toBe('upstream')
  })
})
