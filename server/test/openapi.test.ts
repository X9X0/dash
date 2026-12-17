import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { useServer } from './helpers.js'
import { projectRoot } from '../src/lib/paths.js'

const srv = useServer()

/** Every Express route, as "METHOD /api/path/{param}", read from the source. */
function routesFromSource(): Set<string> {
  const serverSrc = join(projectRoot, 'server', 'src')
  const app = readFileSync(join(serverSrc, 'app.ts'), 'utf8')
  const mounts = [...app.matchAll(/app\.use\('(\/api[^']*)', (\w+)\)/g)].map((m) => ({ prefix: m[1], variable: m[2] }))
  const files: Record<string, string> = {}
  for (const m of app.matchAll(/import \{([^}]*)\} from '\.\/routes\/(\w+)\.js'/g)) {
    for (const name of m[1].split(',').map((n) => n.trim())) {
      if (name.endsWith('Router')) files[name] = m[2]
    }
  }
  const routes = new Set<string>()
  for (const { prefix, variable } of mounts) {
    const src = readFileSync(join(serverSrc, 'routes', `${files[variable]}.ts`), 'utf8')
    for (const m of src.matchAll(/^router\.(get|post|patch|put|delete)\('([^']*)'/gm)) {
      const path = m[2] === '/' ? '' : m[2].replace(/:(\w+)/g, '{$1}')
      routes.add(`${m[1].toUpperCase()} ${prefix}${path}`)
    }
  }
  // Defined directly on the app rather than a router.
  for (const m of app.matchAll(/app\.(get|post)\('(\/api\/[^'{]*)'/g)) routes.add(`${m[1].toUpperCase()} ${m[2]}`)
  return routes
}

describe('API description', () => {
  it('openapi.json describes every route and nothing else', async () => {
    const s = srv.current()
    const res = await s.get('/openapi.json')
    expect(res.status).toBe(200)
    const spec = res.data
    expect(spec.openapi).toBe('3.1.0')
    expect(spec.info.title).toBe('Dash API')
    expect(spec.info.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(spec.servers[0].url).toBe(s.baseUrl)

    const described = new Set<string>()
    for (const [path, methods] of Object.entries(spec.paths as Record<string, Record<string, unknown>>)) {
      for (const method of Object.keys(methods)) described.add(`${method.toUpperCase()} ${path}`)
    }
    const actual = routesFromSource()

    const missing = [...actual].filter((r) => !described.has(r)).sort()
    const extra = [...described].filter((r) => !actual.has(r)).sort()
    expect(missing, `routes missing from openapi.ts: ${missing.join(', ')}`).toEqual([])
    expect(extra, `operations in openapi.ts with no route: ${extra.join(', ')}`).toEqual([])
    expect(actual.size).toBeGreaterThan(100)

    // Every operation says who may call it, and protected ones name a scheme.
    for (const [path, methods] of Object.entries(spec.paths as Record<string, Record<string, any>>)) {
      for (const [method, op] of Object.entries(methods)) {
        expect(op.summary, `${method} ${path} summary`).toBeTruthy()
        expect(op['x-access'], `${method} ${path} access`).toBeTruthy()
        if (op['x-access'] !== 'public') expect(op.security.length, `${method} ${path} security`).toBeGreaterThan(0)
        for (const p of [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1])) {
          expect(op.parameters.some((x: any) => x.in === 'path' && x.name === p), `${method} ${path} param ${p}`).toBe(true)
        }
      }
    }
    // Referenced schemas exist.
    const text = JSON.stringify(spec)
    for (const m of text.matchAll(/#\/components\/schemas\/(\w+)/g)) {
      expect(spec.components.schemas[m[1]], `schema ${m[1]}`).toBeTruthy()
    }
  })

  it('/api/docs serves the Markdown guide and it covers every resource', async () => {
    const s = srv.current()
    const res = await s.get('/docs')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/markdown')
    expect(typeof res.data).toBe('string')
    expect(res.data).toContain('# Dash API')
    const prefixes = new Set([...routesFromSource()].map((r) => r.split(' ')[1].split('/').slice(0, 3).join('/')))
    for (const prefix of prefixes) {
      expect(res.data, `docs mention ${prefix}`).toContain(prefix)
    }
  })

  it('docs folder exists with the documents the guide links to', () => {
    const files = readdirSync(join(projectRoot, 'docs'))
    for (const f of ['API.md', 'TELEMETRY.md', 'FLEET.md', 'SITES.md', 'UPDATES.md', 'FEEDBACK.md', 'AI.md']) {
      expect(files, f).toContain(f)
    }
  })
})
