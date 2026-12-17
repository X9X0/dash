import { Router } from 'express'
import { z } from 'zod'
import { authenticate, requireAdmin, requireSession, AuthRequest } from '../middleware/auth.js'
import {
  DEFAULT_UPSTREAM_REPO,
  defaultFeedbackDestination,
  feedbackDestinationSchema,
  getFeedbackDestination,
  writeSetting,
} from '../lib/settings.js'

/** Admin-editable instance settings. Fleet sharing has its own router (/api/fleet). */
const router = Router()

router.get('/feedback', authenticate, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const destination = await getFeedbackDestination()
    res.json({
      ...destination,
      defaultRepo: DEFAULT_UPSTREAM_REPO,
      envRepo: defaultFeedbackDestination().mode === 'custom' ? defaultFeedbackDestination().repo : null,
      tokenConfigured: !!process.env.GITHUB_TOKEN?.trim(),
    })
  } catch (error) {
    console.error('Get feedback settings error:', error)
    res.status(500).json({ error: 'Failed to read settings' })
  }
})

const putFeedbackSchema = z.object({
  mode: z.enum(['upstream', 'custom', 'local']),
  repo: z.string().trim().optional(),
})

router.put('/feedback', authenticate, requireAdmin, requireSession, async (req: AuthRequest, res) => {
  try {
    const input = putFeedbackSchema.parse(req.body)
    const repo = input.mode === 'custom' ? (input.repo ?? '') : DEFAULT_UPSTREAM_REPO
    const value = feedbackDestinationSchema.parse({ mode: input.mode, repo })
    await writeSetting('feedbackDestination', value)
    res.json({ ...value, defaultRepo: DEFAULT_UPSTREAM_REPO, tokenConfigured: !!process.env.GITHUB_TOKEN?.trim() })
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0].message })
    console.error('Update feedback settings error:', error)
    res.status(500).json({ error: 'Failed to save settings' })
  }
})

export { router as settingsRouter }
