import { useEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { format, parseISO } from 'date-fns'
import {
  Bug,
  ExternalLink,
  Filter,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/common'
import { feedbackService } from '@/services/feedback'
import { systemService } from '@/services/system'
import { FeedbackDestinationCard } from '@/components/feedback/FeedbackDestinationCard'
import { useAuthStore } from '@/store/authStore'
import type { Feedback as FeedbackItem, FeedbackStatus, FeedbackType, ForwardPreview, VersionInfo } from '@/types'

const TYPE_META: Record<FeedbackType, { label: string; icon: React.ReactNode }> = {
  feature: { label: 'Feature request', icon: <Lightbulb className="h-4 w-4 text-yellow-500" /> },
  bug: { label: 'Bug report', icon: <Bug className="h-4 w-4 text-red-500" /> },
}

const STATUS_META: Record<FeedbackStatus, { label: string; variant: 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' }> = {
  open: { label: 'Open', variant: 'secondary' },
  under_review: { label: 'Under review', variant: 'default' },
  planned: { label: 'Planned', variant: 'warning' },
  forwarded: { label: 'Forwarded upstream', variant: 'outline' },
  done: { label: 'Done', variant: 'success' },
  declined: { label: 'Declined', variant: 'destructive' },
}

const STATUS_ORDER: FeedbackStatus[] = ['open', 'under_review', 'planned', 'forwarded', 'done', 'declined']

const textareaClass =
  'flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: string } } }
  return e.response?.data?.error || fallback
}

/**
 * /feedback. Everyone can ask for a feature or report a bug; what they submit
 * stays on this instance and only its admins see it. Admins triage the queue
 * here and choose, item by item, whether to forward one to the base repo.
 */
export function Feedback() {
  const { user } = useAuthStore()
  const isAdmin = user?.role === 'admin'

  const [items, setItems] = useState<FeedbackItem[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [showNew, setShowNew] = useState(false)
  const [selected, setSelected] = useState<FeedbackItem | null>(null)
  const [version, setVersion] = useState<VersionInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    feedbackService
      .getAll()
      .then((data) => {
        if (!cancelled) setItems(data)
      })
      .catch((err) => console.error('Failed to load feedback:', err))
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    systemService.getVersion().then(setVersion).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const filtered = useMemo(
    () =>
      items.filter(
        (f) => (statusFilter === 'all' || f.status === statusFilter) && (typeFilter === 'all' || f.type === typeFilter)
      ),
    [items, statusFilter, typeFilter]
  )

  const openCount = items.filter((f) => f.status === 'open').length

  const upsert = (item: FeedbackItem) => {
    setItems((prev) => (prev.some((f) => f.id === item.id) ? prev.map((f) => (f.id === item.id ? item : f)) : [item, ...prev]))
    setSelected((prev) => (prev?.id === item.id ? item : prev))
  }

  const remove = (id: string) => {
    setItems((prev) => prev.filter((f) => f.id !== id))
    setSelected(null)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Feedback</h1>
          <p className="text-muted-foreground">
            {isAdmin
              ? openCount > 0
                ? `${openCount} open ${openCount === 1 ? 'request' : 'requests'} waiting for review`
                : 'Feature requests and bug reports from your users'
              : 'Request a feature or report a bug. Your admins review every submission.'}
          </p>
        </div>
        <Button onClick={() => setShowNew(true)}>
          <Plus className="h-4 w-4" />
          New request
        </Button>
      </div>

      {isAdmin && <FeedbackDestinationCard />}

      {isAdmin && (
        <Card>
          <CardContent className="p-4">
            <div className="flex flex-col gap-4 sm:flex-row">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-[200px]">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Filter by status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {STATUS_ORDER.map((s) => (
                    <SelectItem key={s} value={s}>
                      {STATUS_META[s].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-full sm:w-[200px]">
                  <SelectValue placeholder="Filter by type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="feature">Feature requests</SelectItem>
                  <SelectItem value="bug">Bug reports</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <MessageSquarePlus className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">
              {items.length === 0
                ? isAdmin
                  ? 'No feedback has been submitted yet'
                  : "You haven't submitted anything yet"
                : 'Nothing matches your filters'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <Card key={item.id} className="hover:shadow-md transition-shadow cursor-pointer" onClick={() => setSelected(item)}>
              <CardContent className="p-4">
                <div className="flex items-start gap-3">
                  <div className="mt-1 shrink-0">{TYPE_META[item.type].icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{item.title}</h3>
                      <Badge variant={STATUS_META[item.status].variant}>{STATUS_META[item.status].label}</Badge>
                      {item.upstreamUrl && (
                        <a
                          href={item.upstreamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Upstream issue
                        </a>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground mt-1 line-clamp-2">{item.description}</p>
                    <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                      <span>{TYPE_META[item.type].label}</span>
                      {isAdmin && <span>by {item.user?.name ?? 'former user'}</span>}
                      <span>{format(parseISO(item.createdAt), 'MMM d, yyyy h:mm a')}</span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {showNew && <NewFeedbackDialog version={version} onClose={() => setShowNew(false)} onCreated={upsert} />}

      {selected && (
        <FeedbackDetailDialog
          item={selected}
          isAdmin={!!isAdmin}
          currentUserId={user?.id}
          onClose={() => setSelected(null)}
          onUpdated={upsert}
          onDeleted={remove}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

interface NewFeedbackDialogProps {
  version: VersionInfo | null
  onClose: () => void
  onCreated: (item: FeedbackItem) => void
}

function NewFeedbackDialog({ version, onClose, onCreated }: NewFeedbackDialogProps) {
  const [type, setType] = useState<FeedbackType>('feature')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // The page the user came from, not this one.
  const [page] = useState(() => document.referrer ? new URL(document.referrer).pathname : window.location.pathname)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const item = await feedbackService.create({
        type,
        title: title.trim(),
        description: description.trim(),
        context: {
          page,
          userAgent: navigator.userAgent,
          version: version?.version,
          commit: version?.shortCommit ?? undefined,
        },
      })
      onCreated(item)
      onClose()
    } catch (err) {
      setError(errorMessage(err, 'Failed to submit'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">New request</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            Sent to the administrators of this Dash instance. They decide whether to pass it on to the Dash project.
          </Dialog.Description>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

            <div className="space-y-2">
              <Label>What is it?</Label>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(TYPE_META) as FeedbackType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors ${
                      type === t ? 'border-primary bg-primary/10' : 'hover:bg-accent'
                    }`}
                  >
                    {TYPE_META[t].icon}
                    {TYPE_META[t].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="fb-title">Title</Label>
              <Input
                id="fb-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={type === 'bug' ? 'What goes wrong, in one line' : 'What would you like Dash to do?'}
                maxLength={120}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="fb-description">Details</Label>
              <textarea
                id="fb-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  type === 'bug'
                    ? 'What did you do, what did you expect, and what happened instead?'
                    : 'Describe the feature and the problem it would solve for you.'
                }
                required
                minLength={10}
                maxLength={5000}
                className={`${textareaClass} min-h-[140px]`}
              />
            </div>

            <p className="text-xs text-muted-foreground">
              Your name, the page you were on, your browser and the Dash version are attached so admins can follow up.
            </p>

            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Submit
              </Button>
            </div>
          </form>

          <Dialog.Close asChild>
            <button
              className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// ---------------------------------------------------------------------------

interface FeedbackDetailDialogProps {
  item: FeedbackItem
  isAdmin: boolean
  currentUserId?: string
  onClose: () => void
  onUpdated: (item: FeedbackItem) => void
  onDeleted: (id: string) => void
}

function FeedbackDetailDialog({ item, isAdmin, currentUserId, onClose, onUpdated, onDeleted }: FeedbackDetailDialogProps) {
  const [adminNote, setAdminNote] = useState(item.adminNote ?? '')
  const [upstreamUrl, setUpstreamUrl] = useState(item.upstreamUrl ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [forwarding, setForwarding] = useState(false)

  const canWithdraw = isAdmin || (item.userId === currentUserId && item.status === 'open')

  const save = async (updates: Parameters<typeof feedbackService.update>[1]) => {
    setError('')
    setSaving(true)
    try {
      onUpdated(await feedbackService.update(item.id, updates))
    } catch (err) {
      setError(errorMessage(err, 'Failed to save'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setError('')
    setSaving(true)
    try {
      await feedbackService.delete(item.id)
      onDeleted(item.id)
    } catch (err) {
      setError(errorMessage(err, 'Failed to delete'))
      setSaving(false)
      setConfirmDelete(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-2xl max-h-[90vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <div className="flex items-start gap-3 pr-8">
            <div className="mt-1 shrink-0">{TYPE_META[item.type].icon}</div>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-lg font-semibold break-words">{item.title}</Dialog.Title>
              <Dialog.Description className="text-xs text-muted-foreground mt-1">
                {TYPE_META[item.type].label}
                {isAdmin && <> · by {item.user?.name ?? 'former user'}</>} · {format(parseISO(item.createdAt), 'MMM d, yyyy h:mm a')}
              </Dialog.Description>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant={STATUS_META[item.status].variant}>{STATUS_META[item.status].label}</Badge>
              {item.upstreamUrl && (
                <a
                  href={item.upstreamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {item.upstreamUrl.replace(/^https?:\/\/(www\.)?github\.com\//, '')}
                </a>
              )}
              {item.forwardedAt && (
                <span className="text-xs text-muted-foreground">
                  forwarded {format(parseISO(item.forwardedAt), 'MMM d, yyyy')}
                  {item.forwardedBy && <> by {item.forwardedBy.name}</>}
                </span>
              )}
            </div>

            <p className="text-sm whitespace-pre-wrap">{item.description}</p>

            {isAdmin && (item.context.page || item.context.userAgent || item.context.version) && (
              <dl className="rounded-md border p-3 text-xs grid gap-1 sm:grid-cols-[auto_1fr] sm:gap-x-4">
                {item.context.version && (
                  <>
                    <dt className="text-muted-foreground">Dash version</dt>
                    <dd className="font-mono">
                      {item.context.version}
                      {item.context.commit && ` (${item.context.commit})`}
                    </dd>
                  </>
                )}
                {item.context.page && (
                  <>
                    <dt className="text-muted-foreground">Page</dt>
                    <dd className="font-mono break-all">{item.context.page}</dd>
                  </>
                )}
                {item.context.userAgent && (
                  <>
                    <dt className="text-muted-foreground">Browser</dt>
                    <dd className="break-all">{item.context.userAgent}</dd>
                  </>
                )}
              </dl>
            )}

            {isAdmin && (
              <div className="space-y-4 border-t pt-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Status</Label>
                    <Select value={item.status} onValueChange={(v) => save({ status: v as FeedbackStatus })} disabled={saving}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_ORDER.map((s) => (
                          <SelectItem key={s} value={s}>
                            {STATUS_META[s].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">The submitter is notified when this changes.</p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="fb-upstream">Upstream issue link</Label>
                    <div className="flex gap-2">
                      <Input
                        id="fb-upstream"
                        type="url"
                        value={upstreamUrl}
                        onChange={(e) => setUpstreamUrl(e.target.value)}
                        placeholder="https://github.com/…/issues/123"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={saving || upstreamUrl.trim() === (item.upstreamUrl ?? '')}
                        onClick={() => save({ upstreamUrl: upstreamUrl.trim() || null })}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="fb-note">Internal note (admins only)</Label>
                  <textarea
                    id="fb-note"
                    value={adminNote}
                    onChange={(e) => setAdminNote(e.target.value)}
                    placeholder="Why it was accepted / declined, who is looking at it, …"
                    className={`${textareaClass} min-h-[80px]`}
                  />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={saving || adminNote === (item.adminNote ?? '')}
                      onClick={() => save({ adminNote: adminNote || null })}
                    >
                      Save note
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <div>
                {canWithdraw && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setConfirmDelete(true)}
                    disabled={saving}
                  >
                    <Trash2 className="h-4 w-4" />
                    {isAdmin ? 'Delete' : 'Withdraw'}
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Close
                </Button>
                {isAdmin && !item.upstreamUrl && (
                  <Button type="button" onClick={() => setForwarding(true)} disabled={saving}>
                    <Send className="h-4 w-4" />
                    Forward upstream
                  </Button>
                )}
              </div>
            </div>
          </div>

          <Dialog.Close asChild>
            <button
              className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>

      {forwarding && (
        <ForwardDialog
          item={item}
          onClose={() => setForwarding(false)}
          onForwarded={(updated) => {
            onUpdated(updated)
            setUpstreamUrl(updated.upstreamUrl ?? '')
            setForwarding(false)
          }}
        />
      )}

      <AlertDialog.Root open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-[60]" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[60] w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">{isAdmin ? 'Delete this item?' : 'Withdraw this request?'}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
              <strong>{item.title}</strong> will be removed from this instance. This cannot be undone.
            </AlertDialog.Description>
            <div className="flex justify-end gap-3 mt-6">
              <AlertDialog.Cancel asChild>
                <Button variant="outline" disabled={saving}>
                  Cancel
                </Button>
              </AlertDialog.Cancel>
              <Button variant="destructive" onClick={handleDelete} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                {isAdmin ? 'Delete' : 'Withdraw'}
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </Dialog.Root>
  )
}

// ---------------------------------------------------------------------------

interface ForwardDialogProps {
  item: FeedbackItem
  onClose: () => void
  onForwarded: (item: FeedbackItem) => void
}

/**
 * Admin reviews (and may edit) exactly what will be sent to the base repo.
 * With GITHUB_TOKEN configured the server files the issue; otherwise GitHub's
 * "new issue" page opens pre-filled and the admin pastes the resulting link.
 */
function ForwardDialog({ item, onClose, onForwarded }: ForwardDialogProps) {
  const [preview, setPreview] = useState<ForwardPreview | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [openedUrl, setOpenedUrl] = useState<string | null>(null)
  const [pastedUrl, setPastedUrl] = useState('')

  useEffect(() => {
    let cancelled = false
    feedbackService
      .forwardPreview(item.id)
      .then((p) => {
        if (cancelled) return
        setPreview(p)
        setTitle(p.title)
        setBody(p.body)
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, 'Could not prepare the issue'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [item.id])

  const handleForward = async () => {
    setError('')
    setSending(true)
    try {
      const result = await feedbackService.forward(item.id, { title: title.trim(), body: body.trim() })
      if (result.mode === 'api' && result.feedback) {
        onForwarded(result.feedback)
        return
      }
      // Manual mode: hand off to the admin's browser session on GitHub.
      window.open(result.url, '_blank', 'noopener,noreferrer')
      setOpenedUrl(result.url)
    } catch (err) {
      setError(errorMessage(err, 'Failed to forward'))
    } finally {
      setSending(false)
    }
  }

  const handleSaveLink = async () => {
    setError('')
    setSending(true)
    try {
      onForwarded(await feedbackService.update(item.id, { upstreamUrl: pastedUrl.trim(), status: 'forwarded' }))
    } catch (err) {
      setError(errorMessage(err, 'Failed to save the link'))
      setSending(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-[60]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[60] w-full max-w-2xl max-h-[90vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">Forward to the Dash project</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            {preview ? (
              <>
                Opens an issue in <span className="font-mono">{preview.repo}</span>
                {preview.mode === 'api'
                  ? ' from this server. '
                  : ' in your browser, where you submit it under your own GitHub account. '}
                Review the text below; the submitter&apos;s name and email are never included.
              </>
            ) : (
              'Preparing…'
            )}
          </Dialog.Description>

          <div className="mt-4 space-y-4">
            {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

            {loading ? (
              <div className="flex items-center justify-center h-32">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : openedUrl ? (
              <div className="space-y-4">
                <div className="rounded-md bg-muted p-3 text-sm space-y-2">
                  <p>A pre-filled GitHub issue page was opened in a new tab. Submit it there, then paste the link to the created issue here so this item is marked as forwarded.</p>
                  <a href={openedUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open it again
                  </a>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fb-pasted">Issue link</Label>
                  <Input
                    id="fb-pasted"
                    type="url"
                    value={pastedUrl}
                    onChange={(e) => setPastedUrl(e.target.value)}
                    placeholder={`https://github.com/${preview?.repo ?? ''}/issues/123`}
                  />
                </div>
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={onClose}>
                    Later
                  </Button>
                  <Button type="button" onClick={handleSaveLink} disabled={sending || !/^https?:\/\//.test(pastedUrl.trim())}>
                    {sending && <Loader2 className="h-4 w-4 animate-spin" />}
                    Mark as forwarded
                  </Button>
                </div>
              </div>
            ) : preview ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="fw-title">Issue title</Label>
                  <Input id="fw-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fw-body">Issue body (Markdown)</Label>
                  <textarea
                    id="fw-body"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className={`${textareaClass} min-h-[240px] font-mono text-xs`}
                  />
                </div>
                {preview.labels.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Labels: {preview.labels.join(', ')} (applied only if the account has permission to label issues)
                  </p>
                )}
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button type="button" onClick={handleForward} disabled={sending || title.trim().length < 3 || !body.trim()}>
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : preview.mode === 'api' ? <Send className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}
                    {preview.mode === 'api' ? 'Create issue' : 'Open on GitHub'}
                  </Button>
                </div>
              </>
            ) : null}
          </div>

          <Dialog.Close asChild>
            <button
              className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
