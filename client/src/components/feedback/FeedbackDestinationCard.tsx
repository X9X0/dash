import { useEffect, useState } from 'react'
import { GitFork, GitBranch, Loader2, Lock, Settings2 } from 'lucide-react'
import { Button, Card, CardContent, Input } from '@/components/common'
import { settingsService } from '@/services/settings'
import type { FeedbackDestinationMode, FeedbackDestinationSettings } from '@/types'

/**
 * Admin control for where "Forward upstream" sends requests: the Dash
 * project, a fork (for teams developing Dash privately), or nowhere.
 */
export function FeedbackDestinationCard() {
  const [settings, setSettings] = useState<FeedbackDestinationSettings | null>(null)
  const [repo, setRepo] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    settingsService
      .getFeedbackDestination()
      .then((s) => {
        setSettings(s)
        setRepo(s.mode === 'custom' ? s.repo : '')
      })
      .catch(() => {})
  }, [])

  const choose = async (mode: FeedbackDestinationMode) => {
    setError('')
    setSaving(true)
    try {
      const saved = await settingsService.setFeedbackDestination({ mode, repo: mode === 'custom' ? repo.trim() : undefined })
      setSettings(saved)
    } catch (err) {
      const e = err as { response?: { data?: { error?: string } } }
      setError(e.response?.data?.error || 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  if (!settings) return null

  const label =
    settings.mode === 'local'
      ? 'Requests stay on this instance'
      : settings.mode === 'custom'
        ? `Forwarded to fork ${settings.repo}`
        : `Forwarded to the Dash project (${settings.repo})`

  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <Settings2 className="h-4 w-4 text-muted-foreground" />
            <span className="text-muted-foreground">Destination:</span>
            <span className="font-medium">{label}</span>
            {settings.tokenConfigured && settings.mode !== 'local' && <span className="text-xs text-muted-foreground">· issues created automatically (GITHUB_TOKEN)</span>}
          </div>
          <Button variant="ghost" size="sm" onClick={() => setOpen((v) => !v)}>
            {open ? 'Close' : 'Change'}
          </Button>
        </div>

        {open && (
          <div className="grid gap-2 sm:grid-cols-3 pt-2 border-t">
            {error && <div className="sm:col-span-3 rounded-md bg-destructive/10 p-2 text-xs text-destructive">{error}</div>}
            <button
              type="button"
              disabled={saving}
              onClick={() => choose('upstream')}
              className={`rounded-md border p-3 text-left text-sm transition-colors ${settings.mode === 'upstream' ? 'border-primary bg-primary/10' : 'hover:bg-accent'}`}
            >
              <p className="flex items-center gap-2 font-medium">
                <GitBranch className="h-4 w-4" /> Dash project
              </p>
              <p className="text-xs text-muted-foreground mt-1">Send to {settings.defaultRepo}, where Dash is developed.</p>
            </button>
            <div className={`rounded-md border p-3 text-sm ${settings.mode === 'custom' ? 'border-primary bg-primary/10' : ''}`}>
              <p className="flex items-center gap-2 font-medium">
                <GitFork className="h-4 w-4" /> A fork
              </p>
              <p className="text-xs text-muted-foreground mt-1">For teams developing Dash privately.</p>
              <div className="flex gap-2 mt-2">
                <Input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repo" className="h-8 text-xs" />
                <Button size="sm" variant="outline" disabled={saving || !/^[\w.-]+\/[\w.-]+$/.test(repo.trim())} onClick={() => choose('custom')}>
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Use'}
                </Button>
              </div>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => choose('local')}
              className={`rounded-md border p-3 text-left text-sm transition-colors ${settings.mode === 'local' ? 'border-primary bg-primary/10' : 'hover:bg-accent'}`}
            >
              <p className="flex items-center gap-2 font-medium">
                <Lock className="h-4 w-4" /> Local only
              </p>
              <p className="text-xs text-muted-foreground mt-1">No forwarding. Requests are handled by this instance&apos;s admins.</p>
            </button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
