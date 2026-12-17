import { useEffect, useState } from 'react'
import { format, formatDistanceToNow, parseISO } from 'date-fns'
import { AlertTriangle, CheckCircle2, Eye, Loader2, Radio, Save, Send, XCircle } from 'lucide-react'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Switch } from '@/components/common'
import { fleetService } from '@/services/settings'
import type { FleetReport, FleetSendResult, FleetSharingSettings } from '@/types'

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: string } } }
  return e.response?.data?.error || fallback
}

/**
 * Settings → Sharing (admins). Opt-in reporting of this instance's fleet
 * state to a hub, typically the vendor who supports the robots. Off by
 * default; the exact payload is shown before anything is sent, and it never
 * includes users, notes, addresses, keys or IPs.
 */
export function FleetSharing() {
  const [settings, setSettings] = useState<FleetSharingSettings | null>(null)
  const [form, setForm] = useState({ hubUrl: '', token: '', instanceName: '', includeMachines: true, intervalMinutes: 60 })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<FleetReport | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [lastSend, setLastSend] = useState<FleetSendResult | null>(null)

  useEffect(() => {
    let cancelled = false
    fleetService
      .getSettings()
      .then((data) => {
        if (cancelled) return
        setSettings(data)
        setForm({ hubUrl: data.hubUrl, token: '', instanceName: data.instanceName, includeMachines: data.includeMachines, intervalMinutes: data.intervalMinutes })
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, 'Could not load sharing settings'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const save = async (patch: Partial<typeof form> & { enabled?: boolean } = {}) => {
    setError('')
    setNotice('')
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        hubUrl: form.hubUrl.trim(),
        instanceName: form.instanceName.trim(),
        includeMachines: form.includeMachines,
        intervalMinutes: Number(form.intervalMinutes) || 60,
        ...patch,
      }
      if (form.token.trim()) payload.token = form.token.trim()
      const updated = await fleetService.updateSettings(payload)
      setSettings(updated)
      setForm((f) => ({ ...f, token: '' }))
      setNotice('Saved')
      setTimeout(() => setNotice(''), 2500)
    } catch (err) {
      setError(errorMessage(err, 'Failed to save'))
    } finally {
      setSaving(false)
    }
  }

  const toggleEnabled = async (enabled: boolean) => {
    await save({ enabled })
  }

  const loadPreview = async () => {
    setError('')
    try {
      setPreview(await fleetService.preview())
      setPreviewOpen(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not build preview'))
    }
  }

  const sendNow = async () => {
    setError('')
    setSending(true)
    try {
      const result = await fleetService.sendNow()
      setLastSend(result)
      setSettings(await fleetService.getSettings())
    } catch (err) {
      setError(errorMessage(err, 'Failed to send'))
    } finally {
      setSending(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const status = settings?.status
  const cannotEnable = !settings?.enabled && (!form.hubUrl.trim() || (!settings?.tokenSet && !form.token.trim()))

  return (
    <div className="space-y-6">
      {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Radio className="h-5 w-5" />
              Fleet sharing
            </CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              Send a summary of this instance&apos;s fleet to a hub on a schedule, for example to the vendor who maintains your robots. Off
              by default. Nothing else about your users or data leaves this server.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={settings?.enabled ? 'success' : 'secondary'}>{settings?.enabled ? 'Sharing' : 'Off'}</Badge>
            <Switch
              checked={!!settings?.enabled}
              onCheckedChange={toggleEnabled}
              disabled={saving || cannotEnable}
              title={cannotEnable ? 'Save a hub URL and token first' : undefined}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="fs-url">Hub URL</Label>
              <Input id="fs-url" value={form.hubUrl} onChange={(e) => setForm({ ...form, hubUrl: e.target.value })} placeholder="https://hub.example.com" />
              <p className="text-xs text-muted-foreground">The Dash instance that receives your reports. Its admin gives you the token.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fs-token">Hub token</Label>
              <Input
                id="fs-token"
                type="password"
                value={form.token}
                onChange={(e) => setForm({ ...form, token: e.target.value })}
                placeholder={settings?.tokenSet ? `Stored (${settings.tokenPreview}). Paste to replace.` : 'dhub_…'}
                autoComplete="off"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fs-name">How this instance is named on the hub</Label>
              <Input id="fs-name" value={form.instanceName} onChange={(e) => setForm({ ...form, instanceName: e.target.value })} placeholder="Acme Robotics" maxLength={80} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fs-interval">Report every (minutes)</Label>
              <Input id="fs-interval" type="number" min={5} max={1440} value={form.intervalMinutes} onChange={(e) => setForm({ ...form, intervalMinutes: Number(e.target.value) })} />
            </div>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="fs-machines">Include the machine list</Label>
              <p className="text-xs text-muted-foreground">
                Per machine: name, type, model, site, status, condition, online state, hour meter, last seen and open ticket count. Off sends totals only.
              </p>
            </div>
            <Switch id="fs-machines" checked={form.includeMachines} onCheckedChange={(v) => setForm({ ...form, includeMachines: v })} />
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button onClick={() => save()} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save
            </Button>
            <Button variant="outline" onClick={loadPreview}>
              <Eye className="h-4 w-4" />
              Show what would be sent
            </Button>
            <Button variant="outline" onClick={sendNow} disabled={sending || !settings?.tokenSet || !settings?.hubUrl}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send now
            </Button>
            {notice && <span className="text-sm text-green-600 dark:text-green-500">{notice}</span>}
          </div>

          {(status?.lastAttemptAt || lastSend) && (
            <div className="rounded-md border p-3 text-sm space-y-1">
              {lastSend && (
                <p className="flex items-center gap-2">
                  {lastSend.ok ? <CheckCircle2 className="h-4 w-4 text-green-500" /> : <XCircle className="h-4 w-4 text-destructive" />}
                  {lastSend.ok ? 'Report accepted by the hub.' : lastSend.error}
                </p>
              )}
              {status?.lastSuccessAt && (
                <p className="text-xs text-muted-foreground">Last successful report {formatDistanceToNow(parseISO(status.lastSuccessAt), { addSuffix: true })}</p>
              )}
              {status?.lastError && !lastSend && (
                <p className="flex items-center gap-2 text-xs text-yellow-700 dark:text-yellow-400">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Last attempt {status.lastAttemptAt && format(parseISO(status.lastAttemptAt), 'MMM d, h:mm a')}: {status.lastError}
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {previewOpen && preview && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Exactly what is sent</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => setPreviewOpen(false)}>
              Hide
            </Button>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Machines</p>
                <p className="text-xl font-semibold">{preview.summary.machines}</p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Online / offline</p>
                <p className="text-xl font-semibold">
                  {preview.summary.online} / {preview.summary.offline}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Open maintenance</p>
                <p className="text-xl font-semibold">{preview.summary.openMaintenance.total}</p>
              </div>
            </div>
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground select-none">Raw JSON</summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(preview, null, 2)}</pre>
            </details>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
