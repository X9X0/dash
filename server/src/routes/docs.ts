import { Router } from 'express'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { projectRoot } from '../lib/paths.js'
import { getVersionInfo } from '../lib/version.js'
import { buildOpenApi } from '../openapi.js'

/**
 * Machine-readable and human-readable API descriptions. Both are public:
 * they describe the surface, never data, and an assistant or integrator
 * needs them before it has a token.
 */
const router = Router()

router.get('/openapi.json', async (req, res) => {
  try {
    const version = (await getVersionInfo()).version
    const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] || req.protocol
    const serverUrl = `${proto}://${req.get('host')}`
    res.json(buildOpenApi(serverUrl, version))
  } catch (error) {
    console.error('OpenAPI error:', error)
    res.status(500).json({ error: 'Failed to build API description' })
  }
})

let docsCache: { text: string; at: number } | null = null

router.get('/docs', async (req, res) => {
  try {
    if (!docsCache || Date.now() - docsCache.at > 60_000) {
      const text = await readFile(join(projectRoot, 'docs', 'API.md'), 'utf8')
      docsCache = { text, at: Date.now() }
    }
    res.type('text/markdown; charset=utf-8').send(docsCache.text)
  } catch (error) {
    console.error('Docs error:', error)
    res.status(500).json({ error: 'API guide not available' })
  }
})

export { router as docsRouter }
