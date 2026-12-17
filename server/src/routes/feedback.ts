import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js'
import { isNotFoundError } from '../lib/errors.js'
import { notifyAdmins, notifyUsers } from '../lib/notify.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { getVersionInfo } from '../lib/version.js'
import {
  buildIssue,
  createIssue,
  issueLabels,
  newIssueUrl,
  parseContext,
  TYPE_LABELS,
  upstreamMode,
  getFeedbackDestination,
} from '../lib/upstream.js'

/**
 * Feature requests and bug reports.
 *
 *  - Every signed-in user (viewers included) can submit, and sees only their
 *    own items. Nothing they submit leaves this instance on its own.
 *  - Admins see everything, set status and an internal note, and decide per
 *    item whether to forward it upstream to the base repository.
 */

const router = Router()

const FEEDBACK_TYPES = ['feature', 'bug'] as const
const FEEDBACK_STATUSES = ['open', 'under_review', 'planned', 'forwarded', 'done', 'declined'] as const
type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]

const STATUS_LABELS: Record<FeedbackStatus, string> = {
  open: 'open',
  under_review: 'under review',
  planned: 'planned',
  forwarded: 'forwarded upstream',
  done: 'done',
  declined: 'declined',
}

// Generous for humans, tight enough that a stuck client cannot flood admins.
const submitLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Too many submissions. Try again later.',
})

const contextSchema = z
  .object({
    page: z.string().max(500).optional(),
    userAgent: z.string().max(500).optional(),
    version: z.string().max(100).optional(),
    commit: z.string().max(100).optional(),
  })
  .optional()

const createSchema = z.object({
  type: z.enum(FEEDBACK_TYPES),
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(120, 'Title must be 120 characters or fewer'),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(5000, 'Description must be 5000 characters or fewer'),
  context: contextSchema,
})

const updateSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().min(10).max(5000).optional(),
  // Admin-only fields; ignored for everyone else.
  status: z.enum(FEEDBACK_STATUSES).optional(),
  adminNote: z.string().max(5000).nullable().optional(),
  upstreamUrl: z.string().trim().url().max(500).nullable().optional(),
})

const forwardSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  body: z.string().trim().min(1).max(60000).optional(),
})

const userSelect = { id: true, name: true } as const
const include = {
  user: { select: userSelect },
  forwardedBy: { select: userSelect },
} as const

type FeedbackRow = NonNullable<Awaited<ReturnType<typeof prisma.feedback.findFirst<{ include: typeof include }>>>>

/** API shape: parsed context, and the admin note stripped for non-admins. */
function serialize(row: FeedbackRow, isAdmin: boolean) {
  const { adminNote, context, ...rest } = row
  return {
    ...rest,
    context: parseContext(context),
    ...(isAdmin ? { adminNote } : {}),
  }
}

// List: admins get everything (optionally filtered), others get their own.
router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const isAdmin = req.user!.role === 'admin'
    const { status, type } = req.query

    const where: Record<string, unknown> = isAdmin ? {} : { userId: req.user!.id }
    if (typeof status === 'string' && (FEEDBACK_STATUSES as readonly string[]).includes(status)) where.status = status
    if (typeof type === 'string' && (FEEDBACK_TYPES as readonly string[]).includes(type)) where.type = type

    const rows = await prisma.feedback.findMany({ where, include, orderBy: { createdAt: 'desc' } })
    res.json(rows.map((row) => serialize(row, isAdmin)))
  } catch (error) {
    console.error('List feedback error:', error)
    res.status(500).json({ error: 'Failed to load feedback' })
  }
})

// Submit (any signed-in user, viewers included).
router.post('/', authenticate, submitLimiter.check, async (req: AuthRequest, res) => {
  try {
    const data = createSchema.parse(req.body)
    submitLimiter.hit(req)

    const row = await prisma.feedback.create({
      data: {
        userId: req.user!.id,
        type: data.type,
        title: data.title,
        description: data.description,
        context: data.context && Object.keys(data.context).length > 0 ? JSON.stringify(data.context) : null,
      },
      include,
    })

    // Admins review every submission; nothing is forwarded without them.
    await notifyAdmins({
      type: 'feedback',
      title: data.type === 'bug' ? 'New bug report' : 'New feature request',
      message: `${req.user!.name}: ${data.title}`,
    })

    res.status(201).json(serialize(row, req.user!.role === 'admin'))
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    console.error('Create feedback error:', error)
    res.status(500).json({ error: 'Failed to submit feedback' })
  }
})

// Single item: admin or the submitter.
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const isAdmin = req.user!.role === 'admin'
    const row = await prisma.feedback.findUnique({ where: { id }, include })
    if (!row || (!isAdmin && row.userId !== req.user!.id)) {
      return res.status(404).json({ error: 'Feedback not found' })
    }
    res.json(serialize(row, isAdmin))
  } catch (error) {
    console.error('Get feedback error:', error)
    res.status(500).json({ error: 'Failed to load feedback' })
  }
})

// Edit: admins change anything; submitters may reword their own item while it is still open.
router.patch('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const isAdmin = req.user!.role === 'admin'
    const data = updateSchema.parse(req.body)

    const existing = await prisma.feedback.findUnique({ where: { id } })
    if (!existing || (!isAdmin && existing.userId !== req.user!.id)) {
      return res.status(404).json({ error: 'Feedback not found' })
    }
    if (!isAdmin && existing.status !== 'open') {
      return res.status(403).json({ error: 'This item is being reviewed and can no longer be edited' })
    }

    const updateData: Record<string, unknown> = {}
    if (data.title !== undefined) updateData.title = data.title
    if (data.description !== undefined) updateData.description = data.description
    if (isAdmin) {
      if (data.status !== undefined) updateData.status = data.status
      if (data.adminNote !== undefined) updateData.adminNote = data.adminNote
      if (data.upstreamUrl !== undefined) {
        updateData.upstreamUrl = data.upstreamUrl
        // Recording a link to the upstream issue is what "forwarded" means.
        if (data.upstreamUrl && !existing.upstreamUrl) {
          updateData.forwardedAt = new Date()
          updateData.forwardedById = req.user!.id
          if (data.status === undefined) updateData.status = 'forwarded'
        }
      }
    }

    const row = await prisma.feedback.update({ where: { id }, data: updateData, include })

    // Tell the submitter when an admin moves their item along.
    const newStatus = updateData.status as FeedbackStatus | undefined
    if (newStatus && newStatus !== existing.status && existing.userId && existing.userId !== req.user!.id) {
      await notifyUsers([existing.userId], {
        type: 'feedback',
        title: `Your ${TYPE_LABELS[existing.type]?.toLowerCase() ?? 'request'} was updated`,
        message: `"${existing.title}" is now ${STATUS_LABELS[newStatus]}.`,
      })
    }

    res.json(serialize(row, isAdmin))
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Feedback not found' })
    }
    console.error('Update feedback error:', error)
    res.status(500).json({ error: 'Failed to update feedback' })
  }
})

// Delete: admins always; submitters only while their item is still open.
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const isAdmin = req.user!.role === 'admin'

    const existing = await prisma.feedback.findUnique({ where: { id } })
    if (!existing || (!isAdmin && existing.userId !== req.user!.id)) {
      return res.status(404).json({ error: 'Feedback not found' })
    }
    if (!isAdmin && existing.status !== 'open') {
      return res.status(403).json({ error: 'This item is being reviewed and can no longer be withdrawn' })
    }

    await prisma.feedback.delete({ where: { id } })
    res.json({ success: true })
  } catch (error) {
    if (isNotFoundError(error)) {
      return res.status(404).json({ error: 'Feedback not found' })
    }
    console.error('Delete feedback error:', error)
    res.status(500).json({ error: 'Failed to delete feedback' })
  }
})

// What forwarding would send, for the admin to review and edit first.
router.get('/:id/forward-preview', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const row = await prisma.feedback.findUnique({ where: { id } })
    if (!row) return res.status(404).json({ error: 'Feedback not found' })

    const destination = await getFeedbackDestination()
    if (destination.mode === 'local') {
      return res.status(400).json({ error: 'Forwarding is turned off on this instance (Feedback settings)', destination: 'local' })
    }
    const version = await getVersionInfo()
    const issue = buildIssue(row, version)
    const repo = destination.repo
    const labels = issueLabels(row.type)
    res.json({
      repo,
      destination: destination.mode,
      mode: upstreamMode(),
      labels,
      title: issue.title,
      body: issue.body,
      newIssueUrl: newIssueUrl(repo, issue.title, issue.body, labels),
    })
  } catch (error) {
    console.error('Forward preview error:', error)
    res.status(500).json({ error: 'Failed to build preview' })
  }
})

// Forward upstream (admin only). With GITHUB_TOKEN the issue is created here
// and recorded; otherwise the response carries a pre-filled GitHub URL for the
// admin to open and submit themselves, after which they paste the issue link.
router.post('/:id/forward', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = req.params.id as string
    const overrides = forwardSchema.parse(req.body ?? {})

    const row = await prisma.feedback.findUnique({ where: { id } })
    if (!row) return res.status(404).json({ error: 'Feedback not found' })
    if (row.upstreamUrl) {
      return res.status(409).json({ error: 'Already forwarded', upstreamUrl: row.upstreamUrl })
    }

    const destination = await getFeedbackDestination()
    if (destination.mode === 'local') {
      return res.status(400).json({ error: 'Forwarding is turned off on this instance (Feedback settings)', destination: 'local' })
    }
    const version = await getVersionInfo()
    const defaults = buildIssue(row, version)
    const title = overrides.title ?? defaults.title
    const body = overrides.body ?? defaults.body
    const repo = destination.repo
    const labels = issueLabels(row.type)

    if (upstreamMode() === 'manual') {
      return res.json({ mode: 'manual', repo, url: newIssueUrl(repo, title, body, labels) })
    }

    const issue = await createIssue(repo, title, body, labels)
    const updated = await prisma.feedback.update({
      where: { id },
      data: {
        status: 'forwarded',
        upstreamUrl: issue.url,
        forwardedAt: new Date(),
        forwardedById: req.user!.id,
      },
      include,
    })

    if (row.userId && row.userId !== req.user!.id) {
      await notifyUsers([row.userId], {
        type: 'feedback',
        title: `Your ${TYPE_LABELS[row.type]?.toLowerCase() ?? 'request'} was forwarded`,
        message: `"${row.title}" was sent to the Dash project as ${repo}#${issue.number}.`,
      })
    }

    res.json({ mode: 'api', repo, url: issue.url, feedback: serialize(updated, true) })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0].message })
    }
    console.error('Forward feedback error:', error)
    const message = (error as Error).message || ''
    res.status(502).json({ error: message.startsWith('GitHub API error') ? message : 'Failed to forward feedback upstream' })
  }
})

export { router as feedbackRouter }
