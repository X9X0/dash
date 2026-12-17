import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js'
import { isNotFoundError, isUniqueViolation } from '../lib/errors.js'

/**
 * Sites: the places machines live. One Dash instance can serve a company with
 * several locations; machines are assigned to a site and can be moved between
 * them (see PATCH /api/machines/:id/site). Admins manage sites; everyone can
 * read them so lists can be filtered by site.
 */

const router = Router()

const siteSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  address: z.string().trim().max(300).nullable().optional(),
  timezone: z.string().trim().max(64).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
})

const withCount = { _count: { select: { machines: true } } } as const

function serialize(site: { _count: { machines: number }; [k: string]: unknown }) {
  const { _count, ...rest } = site
  return { ...rest, machineCount: _count.machines }
}

// Minimal public list for the kiosk's site switcher (no addresses or notes).
router.get('/public', async (req, res) => {
  try {
    const sites = await prisma.site.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
    res.json(sites)
  } catch (error) {
    console.error('Get public sites error:', error)
    res.status(500).json({ error: 'Failed to get sites' })
  }
})

router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const sites = await prisma.site.findMany({ include: withCount, orderBy: { name: 'asc' } })
    res.json(sites.map(serialize))
  } catch (error) {
    console.error('Get sites error:', error)
    res.status(500).json({ error: 'Failed to get sites' })
  }
})

router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const site = await prisma.site.findUnique({ where: { id: req.params.id as string }, include: withCount })
    if (!site) return res.status(404).json({ error: 'Site not found' })
    res.json(serialize(site))
  } catch (error) {
    console.error('Get site error:', error)
    res.status(500).json({ error: 'Failed to get site' })
  }
})

router.post('/', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const data = siteSchema.parse(req.body)
    const site = await prisma.site.create({ data, include: withCount })
    res.status(201).json(serialize(site))
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    if (isUniqueViolation(error)) return res.status(400).json({ error: 'A site with that name already exists' })
    console.error('Create site error:', error)
    res.status(500).json({ error: 'Failed to create site' })
  }
})

router.patch('/:id', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const data = siteSchema.partial().parse(req.body)
    const site = await prisma.site.update({ where: { id: req.params.id as string }, data, include: withCount })
    res.json(serialize(site))
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    if (isUniqueViolation(error)) return res.status(400).json({ error: 'A site with that name already exists' })
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Site not found' })
    console.error('Update site error:', error)
    res.status(500).json({ error: 'Failed to update site' })
  }
})

// Deleting a site keeps its machines (their siteId becomes null).
router.delete('/:id', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    await prisma.site.delete({ where: { id: req.params.id as string } })
    res.json({ success: true })
  } catch (error) {
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Site not found' })
    console.error('Delete site error:', error)
    res.status(500).json({ error: 'Failed to delete site' })
  }
})

export { router as sitesRouter }
