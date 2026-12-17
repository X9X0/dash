import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import { describe, expect, it } from 'vitest'
import { createMachine, registerAdmin, useServer } from './helpers.js'
import { projectRoot } from '../src/lib/paths.js'

const execFileAsync = promisify(execFile)
const AGENT = join(projectRoot, 'agent', 'dash-agent.py')

async function hasPython(): Promise<boolean> {
  try {
    await execFileAsync('python3', ['--version'])
    return existsSync(AGENT)
  } catch {
    return false
  }
}

const srv = useServer()

describe('dash-agent (python)', () => {
  it('reports real system metrics with `once`, verifies with `test`, and sends events', async () => {
    if (!(await hasPython())) return // python3 not installed on this machine; agent is exercised elsewhere
    const s = srv.current()
    const admin = await registerAdmin(s)
    const machine = await createMachine(s, admin, { name: 'Agent Bot' })
    const key = (await s.post(`/machines/${machine.id}/telemetry-key`, {}, admin.token)).data.key as string
    const env = { ...process.env, DASH_URL: s.baseUrl, DASH_KEY: key }
    // -I: isolated mode, so nothing in the working directory can shadow stdlib modules.
    const run = (args: string[]) => execFileAsync('python3', ['-I', AGENT, '--conf', '/nonexistent', ...args], { env, timeout: 30_000 })

    const test = await run(['test'])
    expect(test.stdout).toContain('OK: key belongs to machine')
    expect(test.stdout).toContain('Agent Bot')

    const once = await run(['once'])
    expect(once.stdout).toContain('Reported:')

    const m = (await s.get(`/machines/${machine.id}`, admin.token)).data
    expect(m.isOnline).toBe(true)
    expect(m.telemetryAgent).toMatch(/^dash-agent\//)
    expect(m.telemetry.hostname).toBeTruthy()
    expect(m.telemetry.os).toBeTruthy()
    if (process.platform === 'linux') {
      expect(m.telemetry.memory.percent).toBeGreaterThan(0)
      expect(m.telemetry.disk.totalBytes).toBeGreaterThan(0)
      expect(typeof m.telemetry.uptimeSeconds).toBe('number')
      expect(Array.isArray(m.telemetry.processes)).toBe(true)
      expect(m.telemetry.processes[0]).toHaveProperty('pid')
      expect(m.telemetry.processes[0]).toHaveProperty('name')
    }

    const ev = await run(['event', '--level', 'critical', '--code', 'E42', '--message', 'Arm fault', '--data', '{"joint":3}'])
    expect(ev.stdout).toContain('Event recorded (maintenance request')
    const events = (await s.get(`/machines/${machine.id}/events`, admin.token)).data
    expect(events[0]).toMatchObject({ level: 'critical', code: 'E42', message: 'Arm fault', data: { joint: 3 } })

    // A bad key fails loudly with a non-zero exit.
    await expect(
      execFileAsync('python3', ['-I', AGENT, '--conf', '/nonexistent', 'test'], { env: { ...env, DASH_KEY: 'dtk_wrong_key_0000000000000' }, timeout: 30_000 })
    ).rejects.toMatchObject({ code: 1 })
  })
})
