import { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { format, formatDistanceToNow, parseISO } from 'date-fns'
import { Bot, Check, Copy, KeyRound, Loader2, Plus, Trash2, X } from 'lucide-react'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from '@/components/common'
import { authService } from '@/services/auth'
import type { ApiToken } from '@/types'

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: string } } }
  return e.response?.data?.error || fallback
}

/**
 * Settings → API tokens. Personal access tokens let scripts, integrations and
 * AI assistants call the API as you. They carry your role; read-only ones are
 * refused for anything but GET. The token is shown once, on creation.
 */
export function ApiTokens() {
  const [tokens, setTokens] = useState<ApiToken[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)
  const [error, setError] = useState('')
  // Captured once per mount: expiry display does not need to tick.
  const [now] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    authService
      .listTokens()
      .then((data) => {
        if (!cancelled) setTokens(data)
      })
      .catch(() => {
        if (!cancelled) setError('Could not load tokens')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const revoke = async () => {
    if (!revoking) return
    setError('')
    try {
      await authService.revokeToken(revoking.id)
      setTokens((prev) => prev.filter((t) => t.id !== revoking.id))
    } catch (err) {
      setError(errorMessage(err, 'Failed to revoke token'))
    } finally {
      setRevoking(null)
    }
  }

  const docsUrl = `${window.location.origin}/api/docs`

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5" />
              API tokens
            </CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              For scripts, integrations and AI assistants. A token acts as you, with your role. Prefer read-only unless it needs to change things.
            </p>
          </div>
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            New token
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

          {loading ? (
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          ) : tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tokens yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="p-3 font-medium">Name</th>
                    <th className="p-3 font-medium">Token</th>
                    <th className="p-3 font-medium">Access</th>
                    <th className="p-3 font-medium">Last used</th>
                    <th className="p-3 font-medium">Expires</th>
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t) => {
                    const expired = !!t.expiresAt && Date.parse(t.expiresAt) < now
                    return (
                      <tr key={t.id} className="border-b last:border-0">
                        <td className="p-3 font-medium">{t.name}</td>
                        <td className="p-3 font-mono text-muted-foreground">{t.prefix}…</td>
                        <td className="p-3">
                          <Badge variant={t.readOnly ? 'secondary' : 'default'}>{t.readOnly ? 'Read-only' : 'Read & write'}</Badge>
                        </td>
                        <td className="p-3 text-muted-foreground">{t.lastUsedAt ? formatDistanceToNow(parseISO(t.lastUsedAt), { addSuffix: true }) : 'never'}</td>
                        <td className="p-3 text-muted-foreground">
                          {t.expiresAt ? (
                            <span className={expired ? 'text-destructive' : ''}>
                              {expired ? 'expired ' : ''}
                              {format(parseISO(t.expiresAt), 'MMM d, yyyy')}
                            </span>
                          ) : (
                            'never'
                          )}
                        </td>
                        <td className="p-3 text-right">
                          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setRevoking(t)} title="Revoke">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4" />
            Using a token
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Send it as a bearer token. The API is described at{' '}
            <a href={docsUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
              /api/docs
            </a>{' '}
            (Markdown, written for people and AI assistants) and{' '}
            <a href={`${window.location.origin}/api/openapi.json`} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
              /api/openapi.json
            </a>
            .
          </p>
          <pre className="rounded-md bg-muted p-3 text-xs overflow-x-auto">{`curl -H "Authorization: Bearer dpat_…" ${window.location.origin}/api/machines`}</pre>
          <p className="text-muted-foreground">
            With Claude Desktop or Claude Code, point the Dash MCP server (<code>mcp/</code> in the repo) at this instance with the token; see <code>docs/AI.md</code>.
          </p>
        </CardContent>
      </Card>

      {creating && (
        <CreateTokenDialog
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setTokens((prev) => [t, ...prev])
          }}
        />
      )}

      <AlertDialog.Root open={!!revoking} onOpenChange={(open) => !open && setRevoking(null)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">Revoke token?</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
              <strong>{revoking?.name}</strong> stops working immediately. Anything using it will get 401s.
            </AlertDialog.Description>
            <div className="flex justify-end gap-3 mt-6">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">Cancel</Button>
              </AlertDialog.Cancel>
              <Button variant="destructive" onClick={revoke}>
                Revoke
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  )
}

function CreateTokenDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (t: ApiToken) => void }) {
  const [name, setName] = useState('')
  const [readOnly, setReadOnly] = useState(true)
  const [expiry, setExpiry] = useState('90')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      const result = await authService.createToken({
        name: name.trim(),
        readOnly,
        expiresInDays: expiry === 'never' ? null : Number(expiry),
      })
      const { token, ...row } = result
      onCreated(row)
      setCreated(token)
    } catch (err) {
      setError(errorMessage(err, 'Failed to create token'))
    } finally {
      setSaving(false)
    }
  }

  const copy = async () => {
    if (!created) return
    try {
      await navigator.clipboard.writeText(created)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // clipboard unavailable; the token is visible to select
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">{created ? 'Token created' : 'New API token'}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            {created ? 'Copy it now. For your safety it is not stored and cannot be shown again.' : 'The token acts as you. Give it the least access the job needs.'}
          </Dialog.Description>

          {created ? (
            <div className="mt-4 space-y-4">
              <div className="flex items-center gap-2 rounded-md bg-muted p-3">
                <code className="flex-1 break-all text-xs">{created}</code>
                <Button variant="ghost" size="sm" onClick={copy} title="Copy">
                  {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <div className="flex justify-end">
                <Button onClick={onClose}>Done</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-4 space-y-4">
              {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
              <div className="space-y-2">
                <Label htmlFor="tok-name">Name</Label>
                <Input id="tok-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude on my laptop" required maxLength={80} autoFocus />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="tok-ro">Read-only</Label>
                  <p className="text-xs text-muted-foreground">Can look at everything you can, but change nothing.</p>
                </div>
                <Switch id="tok-ro" checked={readOnly} onCheckedChange={setReadOnly} />
              </div>
              <div className="space-y-2">
                <Label>Expires</Label>
                <Select value={expiry} onValueChange={setExpiry}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30">In 30 days</SelectItem>
                    <SelectItem value="90">In 90 days</SelectItem>
                    <SelectItem value="365">In a year</SelectItem>
                    <SelectItem value="never">Never</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || !name.trim()}>
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Create token
                </Button>
              </div>
            </form>
          )}

          <Dialog.Close asChild>
            <button className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
