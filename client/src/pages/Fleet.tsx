import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import * as Dialog from '@radix-ui/react-dialog'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { format, formatDistanceToNow, parseISO } from 'date-fns'
import { Building2, Check, Copy, Globe, KeyRound, Loader2, Pencil, Plus, Power, RefreshCw, Trash2, X } from 'lucide-react'
import { Badge, Button, Card, CardContent, Input, Label, Switch } from '@/components/common'
import { hubService } from '@/services/settings'
import { useAuthStore } from '@/store/authStore'
import type { FleetInstance, FleetInstanceDetail } from '@/types'

/** An instance that has not reported for this long is shown as stale. */
const STALE_MS = 3 * 60 * 60 * 1000

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: string } } }
  return e.response?.data?.error || fallback
}

/**
 * /fleet (admins): every remote Dash instance that reports to this hub, with
 * the summary it last sent. Register an instance here, hand its admin the
 * token, and they enable sharing on their side.
 */
export function Fleet() {
  const { user } = useAuthStore()
  const isAdmin = user?.role === 'admin'
  const [instances, setInstances] = useState<FleetInstance[]>([])
  const [loading, setLoading] = useState(true)
  const [registering, setRegistering] = useState(false)
  const [editing, setEditing] = useState<FleetInstance | null>(null)
  const [removing, setRemoving] = useState<FleetInstance | null>(null)
  const [selected, setSelected] = useState<FleetInstance | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!isAdmin) return
    let cancelled = false
    const load = async () => {
      try {
        const data = await hubService.listInstances()
        if (cancelled) return
        setInstances(data)
        setNow(Date.now())
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, 'Could not load instances'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    const timer = setInterval(() => void load(), 60_000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [isAdmin])

  if (!isAdmin) return <Navigate to="/dashboard" replace />

  const upsert = (inst: FleetInstance) =>
    setInstances((prev) => (prev.some((i) => i.id === inst.id) ? prev.map((i) => (i.id === inst.id ? inst : i)) : [...prev, inst].sort((a, b) => a.name.localeCompare(b.name))))

  const totals = instances.reduce(
    (acc, i) => {
      acc.machines += i.summary?.machines ?? 0
      acc.online += i.summary?.online ?? 0
      acc.open += i.summary?.openMaintenance?.total ?? 0
      return acc
    },
    { machines: 0, online: 0, open: 0 }
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Fleet</h1>
          <p className="text-muted-foreground">Dash instances that share their fleet state with this hub. Each one chose to, and can stop any time.</p>
        </div>
        <Button onClick={() => setRegistering(true)}>
          <Plus className="h-4 w-4" />
          Register instance
        </Button>
      </div>

      {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

      {instances.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Instances</p>
              <p className="text-2xl font-semibold">{instances.length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Machines reported</p>
              <p className="text-2xl font-semibold">
                {totals.machines} <span className="text-sm font-normal text-muted-foreground">({totals.online} online)</span>
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Open maintenance across fleet</p>
              <p className="text-2xl font-semibold">{totals.open}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : instances.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Globe className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No instances yet.</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-md">
              Register one to get a token. On that instance, an admin pastes this hub&apos;s URL and the token under Settings → Sharing and turns sharing on.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {instances.map((inst) => {
            const seen = inst.lastSeenAt ? parseISO(inst.lastSeenAt) : null
            const stale = !seen || now - seen.getTime() > STALE_MS
            const s = inst.summary
            return (
              <Card key={inst.id} className={`cursor-pointer hover:shadow-md transition-shadow ${!inst.enabled ? 'opacity-60' : ''}`} onClick={() => setSelected(inst)}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-semibold truncate">{inst.name}</h3>
                      <p className="text-xs text-muted-foreground truncate">
                        {inst.reportedName && inst.reportedName !== inst.name ? `reports as "${inst.reportedName}" · ` : ''}
                        {inst.lastReportVersion ? `Dash ${inst.lastReportVersion}` : 'never reported'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {!inst.enabled ? (
                        <Badge variant="secondary">Disabled</Badge>
                      ) : seen ? (
                        <Badge variant={stale ? 'warning' : 'success'}>{stale ? 'Stale' : 'Live'}</Badge>
                      ) : (
                        <Badge variant="outline">Waiting</Badge>
                      )}
                      <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); setEditing(inst) }} title="Edit">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setRemoving(inst) }} title="Remove">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  {s ? (
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="rounded-md bg-muted p-2">
                        <p className="text-lg font-semibold">{s.machines}</p>
                        <p className="text-[10px] text-muted-foreground">machines</p>
                      </div>
                      <div className="rounded-md bg-muted p-2">
                        <p className="text-lg font-semibold text-green-600 dark:text-green-500">{s.online}</p>
                        <p className="text-[10px] text-muted-foreground">online</p>
                      </div>
                      <div className="rounded-md bg-muted p-2">
                        <p className={`text-lg font-semibold ${s.offline > 0 ? 'text-red-600 dark:text-red-500' : ''}`}>{s.offline}</p>
                        <p className="text-[10px] text-muted-foreground">offline</p>
                      </div>
                      <div className="rounded-md bg-muted p-2">
                        <p className={`text-lg font-semibold ${s.openMaintenance.total > 0 ? 'text-yellow-600 dark:text-yellow-500' : ''}`}>{s.openMaintenance.total}</p>
                        <p className="text-[10px] text-muted-foreground">open tickets</p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">No report received yet.</p>
                  )}
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{seen ? `Last report ${formatDistanceToNow(seen, { addSuffix: true })}` : `Registered ${format(parseISO(inst.createdAt), 'MMM d, yyyy')}`}</span>
                    {inst.sites && inst.sites.length > 0 && (
                      <span className="flex items-center gap-1">
                        <Building2 className="h-3 w-3" />
                        {inst.sites.length} {inst.sites.length === 1 ? 'site' : 'sites'}
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {registering && <RegisterDialog onClose={() => setRegistering(false)} onRegistered={(inst) => upsert(inst)} />}
      {editing && <EditDialog instance={editing} onClose={() => setEditing(null)} onSaved={(inst) => { upsert(inst); setEditing(null) }} />}
      {selected && <InstanceDetailDialog instance={selected} onClose={() => setSelected(null)} />}

      <AlertDialog.Root open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">Remove instance?</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
              <strong>{removing?.name}</strong> and its last report are deleted here and its token stops working. Nothing changes on that instance.
            </AlertDialog.Description>
            <div className="flex justify-end gap-3 mt-6">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">Cancel</Button>
              </AlertDialog.Cancel>
              <Button
                variant="destructive"
                onClick={async () => {
                  if (!removing) return
                  try {
                    await hubService.remove(removing.id)
                    setInstances((prev) => prev.filter((i) => i.id !== removing.id))
                  } catch (err) {
                    setError(errorMessage(err, 'Failed to remove'))
                  } finally {
                    setRemoving(null)
                  }
                }}
              >
                Remove
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  )
}

function TokenReveal({ token, hubUrl }: { token: string; hubUrl: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // clipboard unavailable; the token is visible to select
    }
  }
  return (
    <div className="space-y-3 rounded-md bg-muted p-3 text-sm">
      <p className="font-medium">Token for this instance. Copy it now; it is not shown again.</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 break-all text-xs">{token}</code>
        <Button variant="ghost" size="sm" onClick={copy} title="Copy">
          {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Give it to that instance&apos;s admin together with this hub&apos;s URL (<code>{hubUrl}</code>). They enter both under Settings → Sharing and turn sharing on.
      </p>
    </div>
  )
}

function RegisterDialog({ onClose, onRegistered }: { onClose: () => void; onRegistered: (i: FleetInstance) => void }) {
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [token, setToken] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      const created = await hubService.register({ name: name.trim(), notes: notes.trim() || null })
      const { token: t, ...inst } = created
      onRegistered(inst)
      setToken(t)
    } catch (err) {
      setError(errorMessage(err, 'Failed to register'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">{token ? 'Instance registered' : 'Register an instance'}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            {token ? 'Hand over the token below.' : 'A customer or partner deployment of Dash that will report its fleet state here.'}
          </Dialog.Description>
          {token ? (
            <div className="mt-4 space-y-4">
              <TokenReveal token={token} hubUrl={window.location.origin} />
              <div className="flex justify-end">
                <Button onClick={onClose}>Done</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-4 space-y-4">
              {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
              <div className="space-y-2">
                <Label htmlFor="fi-name">Name</Label>
                <Input id="fi-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Robotics" required maxLength={120} autoFocus />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fi-notes">Notes</Label>
                <Input id="fi-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Contact, contract, what they run…" maxLength={2000} />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || !name.trim()}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                  Register & issue token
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

function EditDialog({ instance, onClose, onSaved }: { instance: FleetInstance; onClose: () => void; onSaved: (i: FleetInstance) => void }) {
  const [name, setName] = useState(instance.name)
  const [notes, setNotes] = useState(instance.notes ?? '')
  const [enabled, setEnabled] = useState(instance.enabled)
  const [saving, setSaving] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [error, setError] = useState('')
  const [token, setToken] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      onSaved(await hubService.update(instance.id, { name: name.trim(), notes: notes.trim() || null, enabled }))
    } catch (err) {
      setError(errorMessage(err, 'Failed to save'))
    } finally {
      setSaving(false)
    }
  }

  const rotate = async () => {
    setError('')
    setRotating(true)
    try {
      const { token: t, ...inst } = await hubService.rotateToken(instance.id)
      setToken(t)
      onSaved(inst)
    } catch (err) {
      setError(errorMessage(err, 'Failed to rotate token'))
    } finally {
      setRotating(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">Edit instance</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            Token <code>{instance.tokenPrefix}…</code>
          </Dialog.Description>
          <form onSubmit={submit} className="mt-4 space-y-4">
            {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
            {token && <TokenReveal token={token} hubUrl={window.location.origin} />}
            <div className="space-y-2">
              <Label htmlFor="fe-name">Name</Label>
              <Input id="fe-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fe-notes">Notes</Label>
              <Input id="fe-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="fe-enabled" className="flex items-center gap-1">
                  <Power className="h-3.5 w-3.5" /> Accept reports
                </Label>
                <p className="text-xs text-muted-foreground">Off refuses reports (403) without deleting anything.</p>
              </div>
              <Switch id="fe-enabled" checked={enabled} onCheckedChange={setEnabled} />
            </div>
            <div className="flex flex-wrap justify-between gap-3 pt-2">
              <Button type="button" variant="outline" onClick={rotate} disabled={rotating}>
                {rotating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                Rotate token
              </Button>
              <div className="flex gap-3">
                <Button type="button" variant="outline" onClick={onClose}>
                  Close
                </Button>
                <Button type="submit" disabled={saving || !name.trim()}>
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save
                </Button>
              </div>
            </div>
          </form>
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

function InstanceDetailDialog({ instance, onClose }: { instance: FleetInstance; onClose: () => void }) {
  const [detail, setDetail] = useState<FleetInstanceDetail | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    hubService
      .getInstance(instance.id)
      .then((d) => {
        if (!cancelled) setDetail(d)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [instance.id])

  const report = detail?.report ?? null

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-3xl max-h-[90vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">{instance.name}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            {report ? (
              <>
                Reported {formatDistanceToNow(parseISO(report.instance.reportedAt), { addSuffix: true })} · Dash {report.instance.version}
                {report.instance.commit && <span className="font-mono"> ({report.instance.commit})</span>}
              </>
            ) : (
              'No report received yet.'
            )}
          </Dialog.Description>

          {loading ? (
            <div className="flex items-center justify-center h-32">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : report ? (
            <div className="mt-4 space-y-4 text-sm">
              <div className="grid gap-2 sm:grid-cols-4">
                {[
                  ['Machines', report.summary.machines],
                  ['Online', report.summary.online],
                  ['Offline', report.summary.offline],
                  ['Open tickets', report.summary.openMaintenance.total],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-md border p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="text-xl font-semibold">{value}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {Object.entries(report.summary.byStatus).map(([k, v]) => (
                  <Badge key={k} variant="secondary">
                    {k.replace('_', ' ')}: {v}
                  </Badge>
                ))}
                {Object.entries(report.summary.byCondition)
                  .filter(([k]) => k !== 'functional')
                  .map(([k, v]) => (
                    <Badge key={k} variant={k === 'broken' ? 'destructive' : 'warning'}>
                      {k}: {v}
                    </Badge>
                  ))}
                {report.summary.failuresLast7Days > 0 && <Badge variant="destructive">{report.summary.failuresLast7Days} failures in 7d</Badge>}
                {report.instance.sites.length > 0 && <Badge variant="outline">{report.instance.sites.map((s) => s.name).join(', ')}</Badge>}
              </div>

              {report.machines && report.machines.length > 0 ? (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left">
                      <tr>
                        <th className="p-2 font-medium">Machine</th>
                        <th className="p-2 font-medium">Site</th>
                        <th className="p-2 font-medium">Status</th>
                        <th className="p-2 font-medium">Online</th>
                        <th className="p-2 font-medium text-right">Hours</th>
                        <th className="p-2 font-medium text-right">Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.machines.map((m) => (
                        <tr key={m.id} className="border-t">
                          <td className="p-2">
                            <p className="font-medium">{m.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {m.type ?? '—'} · {m.model}
                            </p>
                          </td>
                          <td className="p-2 text-muted-foreground">{m.site ?? '—'}</td>
                          <td className="p-2">
                            <span className={m.condition !== 'functional' ? 'text-yellow-600 dark:text-yellow-500' : ''}>
                              {m.status.replace('_', ' ')}
                              {m.condition !== 'functional' && ` · ${m.condition}`}
                            </span>
                          </td>
                          <td className="p-2">{m.isOnline === null ? '—' : m.isOnline ? <span className="text-green-600 dark:text-green-500">yes</span> : <span className="text-red-600 dark:text-red-500">no</span>}</td>
                          <td className="p-2 text-right font-mono">{m.hourMeter.toFixed(1)}</td>
                          <td className="p-2 text-right">{m.openMaintenance || ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-muted-foreground">This instance shares totals only, not its machine list.</p>
              )}
            </div>
          ) : null}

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
