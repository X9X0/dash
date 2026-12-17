import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import * as Dialog from '@radix-ui/react-dialog'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { Building2, Loader2, MapPin, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Button, Card, CardContent, Input, Label } from '@/components/common'
import { siteService, type SiteInput } from '@/services/sites'
import { useAuthStore } from '@/store/authStore'
import { useSiteStore } from '@/store/siteStore'
import type { Site } from '@/types'

const textareaClass =
  'flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: string } } }
  return e.response?.data?.error || fallback
}

/** Admin page: the places machines live. The sidebar's site selector reads from the same store. */
export function Sites() {
  const { user } = useAuthStore()
  const isAdmin = user?.role === 'admin'
  const { sites, setSites } = useSiteStore()
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Site | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<Site | null>(null)

  useEffect(() => {
    if (!isAdmin) return
    let cancelled = false
    siteService
      .getAll()
      .then((data) => {
        if (!cancelled) setSites(data)
      })
      .catch((err) => console.error('Failed to load sites:', err))
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isAdmin, setSites])

  if (!isAdmin) return <Navigate to="/dashboard" replace />

  const upsert = (site: Site) => {
    setSites(sites.some((s) => s.id === site.id) ? sites.map((s) => (s.id === site.id ? site : s)) : [...sites, site].sort((a, b) => a.name.localeCompare(b.name)))
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Sites</h1>
          <p className="text-muted-foreground">Locations your machines live at. Pick one in the sidebar to scope every page to it.</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" />
          Add Site
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : sites.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Building2 className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No sites yet.</p>
            <p className="text-sm text-muted-foreground mt-1">
              Single-location installs do not need any. Add sites when machines live in more than one place.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sites.map((site) => (
            <Card key={site.id}>
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-semibold truncate">{site.name}</h3>
                    {site.address && (
                      <p className="text-sm text-muted-foreground flex items-center gap-1 mt-0.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{site.address}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(site)} title="Edit">
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleting(site)} title="Delete">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span>
                    {site.machineCount ?? 0} {site.machineCount === 1 ? 'machine' : 'machines'}
                  </span>
                  {site.timezone && <span>{site.timezone}</span>}
                </div>
                {site.notes && <p className="text-sm text-muted-foreground whitespace-pre-wrap line-clamp-3">{site.notes}</p>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {(creating || editing) && (
        <SiteDialog
          site={editing}
          onClose={() => {
            setCreating(false)
            setEditing(null)
          }}
          onSaved={(site) => {
            upsert(site)
            setCreating(false)
            setEditing(null)
          }}
        />
      )}

      {deleting && (
        <DeleteSiteDialog
          site={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={(id) => {
            setSites(sites.filter((s) => s.id !== id))
            setDeleting(null)
          }}
        />
      )}
    </div>
  )
}

function SiteDialog({ site, onClose, onSaved }: { site: Site | null; onClose: () => void; onSaved: (site: Site) => void }) {
  const [form, setForm] = useState<SiteInput>({
    name: site?.name ?? '',
    address: site?.address ?? '',
    timezone: site?.timezone ?? '',
    notes: site?.notes ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      const payload: SiteInput = {
        name: form.name.trim(),
        address: form.address?.trim() || null,
        timezone: form.timezone?.trim() || null,
        notes: form.notes?.trim() || null,
      }
      onSaved(site ? await siteService.update(site.id, payload) : await siteService.create(payload))
    } catch (err) {
      setError(errorMessage(err, 'Failed to save site'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">{site ? 'Edit Site' : 'Add Site'}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            A site is a place where machines are deployed. Machines can be moved between sites at any time.
          </Dialog.Description>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
            <div className="space-y-2">
              <Label htmlFor="site-name">Name *</Label>
              <Input id="site-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Orlando Resort" required maxLength={80} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="site-address">Address</Label>
              <Input id="site-address" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Street, city" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="site-tz">Time zone</Label>
              <Input id="site-tz" value={form.timezone ?? ''} onChange={(e) => setForm({ ...form, timezone: e.target.value })} placeholder="America/New_York" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="site-notes">Notes</Label>
              <textarea id="site-notes" value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${textareaClass} min-h-[80px]`} placeholder="Access, contacts, hours…" />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !form.name.trim()}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {site ? 'Save' : 'Create'}
              </Button>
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

function DeleteSiteDialog({ site, onClose, onDeleted }: { site: Site; onClose: () => void; onDeleted: (id: string) => void }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleDelete = async () => {
    setError('')
    setLoading(true)
    try {
      await siteService.delete(site.id)
      onDeleted(site.id)
    } catch (err) {
      setError(errorMessage(err, 'Failed to delete site'))
      setLoading(false)
    }
  }

  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <AlertDialog.Title className="text-lg font-semibold">Delete site?</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
            <strong>{site.name}</strong> will be removed. Its {site.machineCount ?? 0} machine{site.machineCount === 1 ? '' : 's'} stay in Dash without a site.
          </AlertDialog.Description>
          {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive mt-4">{error}</div>}
          <div className="flex justify-end gap-3 mt-6">
            <AlertDialog.Cancel asChild>
              <Button variant="outline" disabled={loading}>
                Cancel
              </Button>
            </AlertDialog.Cancel>
            <Button variant="destructive" onClick={handleDelete} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Delete
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
