import { afterEach, describe, expect, it, vi } from 'vitest'
import { createUser, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser
let viewer: TestUser

describe('feedback', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.GITHUB_TOKEN
    delete process.env.UPSTREAM_REPO
  })

  it('any signed-in user can submit; admins are notified; viewers see only their own', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    viewer = await createUser(s, admin, 'viewer', 'Vic Viewer')
    const other = await createUser(s, admin, 'operator', 'Olly Operator')

    expect((await s.post('/feedback', { type: 'bug', title: 'Anon', description: 'should fail without auth' })).status).toBe(401)

    const bug = await s.post(
      '/feedback',
      {
        type: 'bug',
        title: 'Calendar shows wrong day',
        description: 'Reservations after 10pm show on the next day.',
        context: { page: '/calendar', userAgent: 'TestUA/1.0', version: '1.0.0', commit: 'abc1234' },
      },
      viewer.token
    )
    expect(bug.status).toBe(201)
    expect(bug.data.status).toBe('open')
    expect(bug.data.context).toEqual({ page: '/calendar', userAgent: 'TestUA/1.0', version: '1.0.0', commit: 'abc1234' })
    expect(bug.data).not.toHaveProperty('adminNote')

    const feature = await s.post('/feedback', { type: 'feature', title: 'Dark kiosk', description: 'Let the kiosk follow dark mode too.' }, other.token)
    expect(feature.status).toBe(201)

    expect((await s.post('/feedback', { type: 'feature', title: 'ab', description: 'long enough description' }, viewer.token)).status).toBe(400)
    expect((await s.post('/feedback', { type: 'nope', title: 'valid title', description: 'long enough description' }, viewer.token)).status).toBe(400)

    const adminNotes = await s.get('/notifications', admin.token)
    const titles = adminNotes.data.filter((n: any) => n.type === 'feedback').map((n: any) => n.title)
    expect(titles).toEqual(expect.arrayContaining(['New bug report', 'New feature request']))

    const mine = await s.get('/feedback', viewer.token)
    expect(mine.data.map((f: any) => f.id)).toEqual([bug.data.id])
    expect(mine.data[0]).not.toHaveProperty('adminNote')

    const all = await s.get('/feedback', admin.token)
    expect(all.data.length).toBeGreaterThanOrEqual(2)
    expect(all.data.every((f: any) => 'adminNote' in f)).toBe(true)
    expect((await s.get(`/feedback/${bug.data.id}`, other.token)).status).toBe(404)
    expect((await s.get('/feedback?type=bug', admin.token)).data.every((f: any) => f.type === 'bug')).toBe(true)
  })

  it('admin-only fields are ignored for submitters; status changes notify them and lock editing', async () => {
    const s = srv.current()
    const item = await s.post('/feedback', { type: 'feature', title: 'Site transfers', description: 'Move robots between sites with history.' }, viewer.token)
    const id = item.data.id

    const sneaky = await s.patch(`/feedback/${id}`, { status: 'done', adminNote: 'hax', title: 'Edited title' }, viewer.token)
    expect(sneaky.status).toBe(200)
    expect(sneaky.data.status).toBe('open')
    expect(sneaky.data.title).toBe('Edited title')
    expect(sneaky.data).not.toHaveProperty('adminNote')

    const reviewed = await s.patch(`/feedback/${id}`, { status: 'under_review', adminNote: 'Looks useful' }, admin.token)
    expect(reviewed.data.status).toBe('under_review')
    expect(reviewed.data.adminNote).toBe('Looks useful')

    const notes = await s.get('/notifications', viewer.token)
    expect(notes.data.some((n: any) => n.type === 'feedback' && n.message.includes('under review'))).toBe(true)

    expect((await s.patch(`/feedback/${id}`, { title: 'Too late' }, viewer.token)).status).toBe(403)
    expect((await s.delete(`/feedback/${id}`, viewer.token)).status).toBe(403)
    expect((await s.delete(`/feedback/${id}`, admin.token)).status).toBe(200)
  })

  it('manual forwarding returns a pre-filled GitHub URL without personal data, then records the pasted link', async () => {
    const s = srv.current()
    const item = await s.post(
      '/feedback',
      { type: 'bug', title: 'Crash on upload', description: 'Uploading a 9MB photo fails.', context: { page: '/machines/1', userAgent: 'UA', version: '1.0.0' } },
      viewer.token
    )
    const id = item.data.id

    expect((await s.get(`/feedback/${id}/forward-preview`, viewer.token)).status).toBe(403)
    const preview = await s.get(`/feedback/${id}/forward-preview`, admin.token)
    expect(preview.status).toBe(200)
    expect(preview.data.mode).toBe('manual')
    expect(preview.data.repo).toBe('X9X0/dash')
    expect(preview.data.labels).toEqual(['bug'])
    expect(preview.data.body).toContain('Uploading a 9MB photo fails.')
    expect(preview.data.body).toContain('Page: `/machines/1`')
    expect(preview.data.body).not.toContain(viewer.name)
    expect(preview.data.body).not.toContain(viewer.email)
    expect(preview.data.newIssueUrl).toMatch(/^https:\/\/github\.com\/X9X0\/dash\/issues\/new\?/)

    process.env.UPSTREAM_REPO = 'someone/private-fork'
    const forward = await s.post(`/feedback/${id}/forward`, { title: 'Custom title' }, admin.token)
    expect(forward.status).toBe(200)
    expect(forward.data.mode).toBe('manual')
    expect(forward.data.url).toContain('github.com/someone/private-fork/issues/new?')
    expect(decodeURIComponent(forward.data.url)).toContain('title=Custom+title')
    // Manual mode does not mark it forwarded until the admin pastes the link.
    expect((await s.get(`/feedback/${id}`, admin.token)).data.status).toBe('open')

    const linked = await s.patch(`/feedback/${id}`, { upstreamUrl: 'https://github.com/someone/private-fork/issues/7' }, admin.token)
    expect(linked.data.status).toBe('forwarded')
    expect(linked.data.forwardedBy.id).toBe(admin.id)
    expect(linked.data.forwardedAt).toBeTruthy()
    expect((await s.post(`/feedback/${id}/forward`, {}, admin.token)).status).toBe(409)

    // Submitter can see where it went, but still not the admin note.
    const seen = await s.get(`/feedback/${id}`, viewer.token)
    expect(seen.data.upstreamUrl).toBe('https://github.com/someone/private-fork/issues/7')
    expect(seen.data).not.toHaveProperty('adminNote')
  })

  it('api forwarding creates the issue via GitHub and records it', async () => {
    const s = srv.current()
    const item = await s.post('/feedback', { type: 'feature', title: 'Telemetry agent', description: 'Ship a tiny agent for robots.' }, viewer.token)
    const id = item.data.id
    process.env.GITHUB_TOKEN = 'ghp_test'

    const realFetch = globalThis.fetch
    const calls: Array<{ url: string; init: RequestInit }> = []
    vi.stubGlobal('fetch', (url: any, init?: RequestInit) => {
      if (String(url).startsWith('https://api.github.com/')) {
        calls.push({ url: String(url), init: init! })
        return Promise.resolve(new Response(JSON.stringify({ html_url: 'https://github.com/X9X0/dash/issues/99', number: 99 }), { status: 201 }))
      }
      return realFetch(url, init)
    })

    const preview = await s.get(`/feedback/${id}/forward-preview`, admin.token)
    expect(preview.data.mode).toBe('api')

    const forward = await s.post(`/feedback/${id}/forward`, { body: 'Edited body by admin' }, admin.token)
    expect(forward.status).toBe(200)
    expect(forward.data.mode).toBe('api')
    expect(forward.data.url).toBe('https://github.com/X9X0/dash/issues/99')
    expect(forward.data.feedback.status).toBe('forwarded')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.github.com/repos/X9X0/dash/issues')
    const sent = JSON.parse(calls[0].init.body as string)
    expect(sent).toEqual({ title: 'Telemetry agent', body: 'Edited body by admin', labels: ['enhancement'] })
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer ghp_test')

    const notes = await s.get('/notifications', viewer.token)
    expect(notes.data.some((n: any) => n.message.includes('X9X0/dash#99'))).toBe(true)

    // GitHub failure surfaces as 502 with the API message and leaves the item untouched.
    const item2 = await s.post('/feedback', { type: 'bug', title: 'Second item', description: 'Another one for the failure path.' }, viewer.token)
    vi.stubGlobal('fetch', (url: any, init?: RequestInit) =>
      String(url).startsWith('https://api.github.com/')
        ? Promise.resolve(new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401, statusText: 'Unauthorized' }))
        : realFetch(url, init)
    )
    const failed = await s.post(`/feedback/${item2.data.id}/forward`, {}, admin.token)
    expect(failed.status).toBe(502)
    expect(failed.data.error).toContain('Bad credentials')
    expect((await s.get(`/feedback/${item2.data.id}`, admin.token)).data.status).toBe('open')
  })
})
