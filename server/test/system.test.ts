import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUser, registerAdmin, useServer, type TestUser } from './helpers.js'

const srv = useServer()
let admin: TestUser
let viewer: TestUser

const dataDir = () => process.env.DASH_DATA_DIR!

function writeState(state: Record<string, unknown>) {
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(join(dataDir(), 'update-state.json'), JSON.stringify(state))
}

describe('system', () => {
  afterEach(() => {
    delete process.env.WEB_UPDATES
  })

  it('exposes version identity to every user', async () => {
    const s = srv.current()
    admin = await registerAdmin(s)
    viewer = await createUser(s, admin, 'viewer')

    expect((await s.get('/system/version')).status).toBe(401)
    const v = await s.get('/system/version', viewer.token)
    expect(v.status).toBe(200)
    expect(v.data.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(v.data.nodeVersion).toBe(process.version)
    // This test suite runs from a git checkout, so git metadata is present.
    expect(v.data.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(v.data.shortCommit).toBe(v.data.commit.slice(0, 7))
  })

  it('update endpoints are admin only and describe capability honestly', async () => {
    const s = srv.current()
    expect((await s.get('/system/update-check', viewer.token)).status).toBe(403)
    expect((await s.get('/system/update/status', viewer.token)).status).toBe(403)
    expect((await s.post('/system/update', {}, viewer.token)).status).toBe(403)

    process.env.WEB_UPDATES = 'false'
    const status = await s.get('/system/update/status', admin.token)
    expect(status.status).toBe(200)
    expect(status.data.capability.available).toBe(false)
    expect(status.data.capability.reasons[0]).toContain('WEB_UPDATES=false')
    expect(status.data.version.version).toMatch(/^\d+\.\d+\.\d+/)

    const start = await s.post('/system/update', {}, admin.token)
    expect(start.status).toBe(400)
    expect(start.data.reasons).toEqual(status.data.capability.reasons)
  })

  it('infers the outcome of an update whose script was killed by the restart', async () => {
    const s = srv.current()
    const version = (await s.get('/system/version', admin.token)).data

    // Script died while restarting the service: the build was done, so success.
    writeState({
      status: 'restarting',
      step: 'Restarting service',
      pid: 999999,
      triggeredBy: 'test',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      fromCommit: 'deadbeef',
      toCommit: version.commit,
      backupFile: null,
      restarted: false,
      error: null,
    })
    let status = await s.get('/system/update/status', admin.token)
    expect(status.data.state.status).toBe('success')
    expect(status.data.state.inferred).toBe(true)
    expect(status.data.state.restarted).toBe(true)

    // Script died mid-build with HEAD unchanged: failure, with a pointer to the log.
    writeState({
      status: 'running',
      step: 'Building client',
      pid: 999999,
      triggeredBy: 'test',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      fromCommit: version.commit,
      toCommit: null,
      backupFile: null,
      restarted: false,
      error: null,
    })
    status = await s.get('/system/update/status', admin.token)
    expect(status.data.state.status).toBe('failed')
    expect(status.data.state.error).toContain('Building client')

    // A live pid is trusted as still running (our own pid is certainly alive).
    writeState({
      status: 'running',
      step: 'Installing dependencies',
      pid: process.pid,
      triggeredBy: 'test',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      fromCommit: version.commit,
      toCommit: null,
      backupFile: null,
      restarted: false,
      error: null,
    })
    status = await s.get('/system/update/status', admin.token)
    expect(status.data.state.status).toBe('running')
    expect((await s.post('/system/update', {}, admin.token)).status).toBe(409)
  })

  it('update-check returns the comparison shape even when the remote is unreachable', async () => {
    const s = srv.current()
    const check = await s.get('/system/update-check', admin.token)
    expect(check.status).toBe(200)
    expect(check.data.supported).toBe(true)
    expect(check.data.currentCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(typeof check.data.behind).toBe('number')
    expect(Array.isArray(check.data.commits)).toBe(true)
    // Second call is served from cache: identical checkedAt.
    const again = await s.get('/system/update-check', admin.token)
    expect(again.data.checkedAt).toBe(check.data.checkedAt)
  })
})
