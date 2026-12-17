import type { AddressInfo } from 'net'
import { afterAll, beforeAll } from 'vitest'
import { createApp, type DashApp } from '../src/app.js'
import { prisma } from '../src/lib/prisma.js'

export interface ApiResponse<T = any> {
  status: number
  data: T
  headers: Headers
}

export interface RequestOptions {
  token?: string
  body?: unknown
  headers?: Record<string, string>
}

export interface TestServer {
  baseUrl: string
  app: DashApp
  /** Perform a JSON request against the test server. */
  request<T = any>(method: string, path: string, options?: RequestOptions): Promise<ApiResponse<T>>
  get<T = any>(path: string, token?: string): Promise<ApiResponse<T>>
  post<T = any>(path: string, body?: unknown, token?: string): Promise<ApiResponse<T>>
  patch<T = any>(path: string, body?: unknown, token?: string): Promise<ApiResponse<T>>
  put<T = any>(path: string, body?: unknown, token?: string): Promise<ApiResponse<T>>
  delete<T = any>(path: string, token?: string): Promise<ApiResponse<T>>
}

let counter = 0
/** Unique email per call so tests in one file never collide. */
export function uniqueEmail(prefix = 'user'): string {
  counter += 1
  return `${prefix}-${Date.now()}-${counter}@test.local`
}

export async function startServer(): Promise<TestServer> {
  const app = createApp()
  await new Promise<void>((resolve) => app.httpServer.listen(0, '127.0.0.1', resolve))
  const { port } = app.httpServer.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`

  async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    let body: string | undefined
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.body)
    }
    const res = await fetch(`${baseUrl}/api${path}`, { method, headers, body })
    const text = await res.text()
    let data: any = text
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      // non-JSON body (e.g. markdown docs)
    }
    return { status: res.status, data, headers: res.headers }
  }

  return {
    baseUrl,
    app,
    request,
    get: (path, token) => request('GET', path, { token }),
    post: (path, body, token) => request('POST', path, { body, token }),
    patch: (path, body, token) => request('PATCH', path, { body, token }),
    put: (path, body, token) => request('PUT', path, { body, token }),
    delete: (path, token) => request('DELETE', path, { token }),
  }
}

export async function stopServer(server: TestServer): Promise<void> {
  await new Promise<void>((resolve) => server.app.io.close(() => resolve()))
  await prisma.$disconnect()
}

/** Shared server for a test file: started before the first test, stopped after the last. */
export function useServer(): { current: () => TestServer } {
  let server: TestServer | null = null
  beforeAll(async () => {
    server = await startServer()
  })
  afterAll(async () => {
    if (server) await stopServer(server)
  })
  return {
    current: () => {
      if (!server) throw new Error('server not started')
      return server
    },
  }
}

export interface TestUser {
  id: string
  email: string
  name: string
  role: 'admin' | 'operator' | 'viewer'
  token: string
  password: string
}

/**
 * Register the first account of this database (always admin). Call once per
 * file; later accounts are created through the admin API with createUser().
 */
export async function registerAdmin(server: TestServer, name = 'Ada Admin'): Promise<TestUser> {
  const email = uniqueEmail('admin')
  const password = 'adminpass123'
  const res = await server.post('/auth/register', { email, password, name })
  if (res.status !== 201) throw new Error(`register admin failed: ${res.status} ${JSON.stringify(res.data)}`)
  if (res.data.user.role !== 'admin') throw new Error(`first user should be admin, got ${res.data.user.role}`)
  return { ...res.data.user, token: res.data.token, password }
}

export async function createUser(
  server: TestServer,
  admin: TestUser,
  role: 'admin' | 'operator' | 'viewer',
  name = `${role} user`
): Promise<TestUser> {
  const email = uniqueEmail(role)
  const password = `${role}-pass-123`
  const created = await server.post('/users', { name, email, role, password }, admin.token)
  if (created.status !== 201) throw new Error(`create ${role} failed: ${created.status} ${JSON.stringify(created.data)}`)
  const login = await server.post('/auth/login', { email, password })
  if (login.status !== 200) throw new Error(`login ${role} failed: ${login.status}`)
  return { ...created.data, token: login.data.token, password }
}

/** A machine type plus one machine, for routes that need a target. */
export async function createMachine(server: TestServer, admin: TestUser, overrides: Record<string, unknown> = {}) {
  let typeId = overrides.typeId as string | undefined
  if (!typeId) {
    const type = await server.post('/machine-types', { name: `Type ${uniqueEmail('t')}`, category: 'robot' }, admin.token)
    if (type.status !== 201) throw new Error(`create type failed: ${type.status} ${JSON.stringify(type.data)}`)
    typeId = type.data.id as string
  }
  const machine = await server.post(
    '/machines',
    { name: `Robot ${uniqueEmail('m')}`, typeId, model: 'X1', location: 'Bay 1', ...overrides },
    admin.token
  )
  if (machine.status !== 201) throw new Error(`create machine failed: ${machine.status} ${JSON.stringify(machine.data)}`)
  return machine.data as { id: string; name: string; [k: string]: unknown }
}

export { prisma }
