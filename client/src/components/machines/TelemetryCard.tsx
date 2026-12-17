import { useEffect, useState } from 'react'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { formatDistanceToNow, parseISO } from 'date-fns'
import { Activity, Check, Copy, KeyRound, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/common'
import { machineService } from '@/services/machines'
import type { Machine } from '@/types'

interface TelemetryCardProps {
  machine: Pick<Machine, 'id' | 'name' | 'telemetryKeyPrefix' | 'lastTelemetryAt' | 'telemetry' | 'telemetryAgent' | 'telemetryTimeoutMinutes' | 'isOnline'>
  isAdmin: boolean
  onKeyChanged: (prefix: string | null) => void
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

/** Flatten a metrics object into display rows, with friendlier formatting for the agent's well-known keys. */
function metricRows(metrics: Record<string, unknown>): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = []
  const skip = new Set(['processes', 'hostname', 'os', 'arch', 'ipAddresses'])
  const pct = (v: unknown) => (typeof v === 'number' ? `${v}%` : String(v))
  for (const [key, value] of Object.entries(metrics)) {
    if (skip.has(key) || value === null || value === undefined) continue
    if (key === 'memory' && typeof value === 'object') {
      const m = value as { usedBytes?: number; totalBytes?: number; percent?: number }
      rows.push({ label: 'Memory', value: `${m.percent ?? '?'}%${m.usedBytes && m.totalBytes ? ` (${formatBytes(m.usedBytes)} / ${formatBytes(m.totalBytes)})` : ''}` })
    } else if (key === 'disk' && typeof value === 'object') {
      const d = value as { path?: string; usedBytes?: number; totalBytes?: number; percent?: number }
      rows.push({ label: `Disk ${d.path ?? ''}`.trim(), value: `${d.percent ?? '?'}%${d.usedBytes && d.totalBytes ? ` (${formatBytes(d.usedBytes)} / ${formatBytes(d.totalBytes)})` : ''}` })
    } else if (key === 'battery' && typeof value === 'object') {
      const b = value as { percent?: number | null; status?: string | null }
      rows.push({ label: 'Battery', value: `${b.percent ?? '?'}%${b.status ? ` · ${b.status}` : ''}` })
    } else if (key === 'temperaturesC' && typeof value === 'object') {
      rows.push({ label: 'Temperatures', value: Object.entries(value as Record<string, number>).map(([k, v]) => `${k} ${v}°C`).join(', ') })
    } else if (key === 'uptimeSeconds' && typeof value === 'number') {
      const h = Math.floor(value / 3600)
      rows.push({ label: 'Uptime', value: h >= 48 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${Math.floor((value % 3600) / 60)}m` })
    } else if (key === 'cpuPercent') {
      rows.push({ label: 'CPU', value: pct(value) })
    } else if (key === 'load1' || key === 'load5' || key === 'load15') {
      if (key === 'load1') rows.push({ label: 'Load', value: `${metrics.load1} / ${metrics.load5 ?? '-'} / ${metrics.load15 ?? '-'}` })
    } else if (typeof value === 'object') {
      rows.push({ label: key, value: JSON.stringify(value) })
    } else {
      rows.push({ label: key, value: String(value) })
    }
  }
  return rows
}

/**
 * Telemetry state of a machine plus, for admins, the key a robot (or the
 * agent) uses to report in. The plaintext key is shown exactly once.
 */
export function TelemetryCard({ machine, isAdmin, onKeyChanged }: TelemetryCardProps) {
  const [issuing, setIssuing] = useState(false)
  const [issued, setIssued] = useState<string | null>(null)
  const [copied, setCopied] = useState<'key' | 'cmd' | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [confirmRotate, setConfirmRotate] = useState(false)
  const [error, setError] = useState('')

  // Re-evaluated every half minute so the Reporting/Silent badge stays honest
  // without a reload.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const metrics = (machine.telemetry ?? null) as Record<string, unknown> | null
  const processes = Array.isArray(metrics?.processes) ? (metrics!.processes as Array<{ pid: number; name: string; cpuPercent?: number; rssBytes?: number }>) : []
  const rows = metrics ? metricRows(metrics) : []
  const last = machine.lastTelemetryAt ? parseISO(machine.lastTelemetryAt) : null
  const stale = !!last && !!machine.telemetryTimeoutMinutes && now - last.getTime() > machine.telemetryTimeoutMinutes * 60_000

  const issue = async () => {
    setError('')
    setIssuing(true)
    try {
      const result = await machineService.issueTelemetryKey(machine.id)
      setIssued(result.key)
      onKeyChanged(result.prefix)
    } catch (err) {
      const e = err as { response?: { data?: { error?: string } } }
      setError(e.response?.data?.error || 'Failed to issue key')
    } finally {
      setIssuing(false)
      setConfirmRotate(false)
    }
  }

  const revoke = async () => {
    setError('')
    try {
      await machineService.revokeTelemetryKey(machine.id)
      setIssued(null)
      onKeyChanged(null)
    } catch (err) {
      const e = err as { response?: { data?: { error?: string } } }
      setError(e.response?.data?.error || 'Failed to revoke key')
    } finally {
      setConfirmRevoke(false)
    }
  }

  const copy = async (text: string, what: 'key' | 'cmd') => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      // clipboard unavailable (http origin); the text is visible to select
    }
  }

  const installCmd = issued
    ? `sudo ./install.sh --url ${window.location.origin} --key ${issued}`
    : null

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between p-4 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Activity className="h-4 w-4" />
          Telemetry
        </CardTitle>
        {last && (
          <Badge variant={stale ? 'warning' : 'success'} className="text-[10px]">
            {stale ? 'Silent' : 'Reporting'}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="px-4 pb-4 space-y-3 text-sm">
        {error && <div className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">{error}</div>}

        {last ? (
          <p className="text-muted-foreground">
            Last report {formatDistanceToNow(last, { addSuffix: true })}
            {machine.telemetryAgent && <> · {machine.telemetryAgent}</>}
            {typeof metrics?.hostname === 'string' && <> · {metrics.hostname}</>}
          </p>
        ) : machine.telemetryKeyPrefix ? (
          <p className="text-muted-foreground">Key issued, nothing reported yet.</p>
        ) : (
          <p className="text-muted-foreground">
            This machine does not report telemetry.{isAdmin ? ' Issue a key to let it (or the dash-agent) check in with status, hours and faults.' : ''}
          </p>
        )}

        {rows.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {rows.map((r) => (
              <div key={r.label} className="contents">
                <dt className="text-muted-foreground">{r.label}</dt>
                <dd className="font-mono truncate" title={r.value}>
                  {r.value}
                </dd>
              </div>
            ))}
            {Array.isArray(metrics?.ipAddresses) && (
              <div className="contents">
                <dt className="text-muted-foreground">Addresses</dt>
                <dd className="font-mono truncate">{(metrics!.ipAddresses as string[]).join(', ')}</dd>
              </div>
            )}
          </dl>
        )}

        {processes.length > 0 && (
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground select-none">Top processes</summary>
            <table className="mt-1 w-full text-xs">
              <tbody>
                {processes.map((p) => (
                  <tr key={p.pid} className="border-t">
                    <td className="py-0.5 font-mono text-muted-foreground w-14">{p.pid}</td>
                    <td className="py-0.5 truncate max-w-[12rem]">{p.name}</td>
                    <td className="py-0.5 text-right font-mono">{p.cpuPercent !== undefined ? `${p.cpuPercent}%` : ''}</td>
                    <td className="py-0.5 text-right font-mono text-muted-foreground">{p.rssBytes ? formatBytes(p.rssBytes) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}

        {isAdmin && (
          <div className="border-t pt-3 space-y-2">
            {issued ? (
              <div className="space-y-2 rounded-md bg-muted p-3">
                <p className="text-xs font-medium">New key. Copy it now, it will not be shown again.</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate text-xs">{issued}</code>
                  <Button variant="ghost" size="sm" onClick={() => copy(issued, 'key')} title="Copy key">
                    {copied === 'key' ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">On the machine, from the repo&apos;s <code>agent/</code> folder:</p>
                <div className="flex items-start gap-2">
                  <code className="flex-1 break-all text-[11px]">{installCmd}</code>
                  <Button variant="ghost" size="sm" onClick={() => copy(installCmd!, 'cmd')} title="Copy command">
                    {copied === 'cmd' ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {machine.telemetryKeyPrefix ? (
                  <>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <KeyRound className="h-3.5 w-3.5" />
                      Key <code>{machine.telemetryKeyPrefix}…</code>
                    </span>
                    <Button variant="outline" size="sm" onClick={() => setConfirmRotate(true)} disabled={issuing}>
                      <RefreshCw className="h-3.5 w-3.5" />
                      Rotate
                    </Button>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setConfirmRevoke(true)}>
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" onClick={issue} disabled={issuing}>
                    {issuing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                    Issue telemetry key
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>

      <AlertDialog.Root open={confirmRotate} onOpenChange={setConfirmRotate}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">Rotate telemetry key?</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
              The current key stops working immediately. The agent on <strong>{machine.name}</strong> must be reconfigured with the new one.
            </AlertDialog.Description>
            <div className="flex justify-end gap-3 mt-6">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">Cancel</Button>
              </AlertDialog.Cancel>
              <Button onClick={issue} disabled={issuing}>
                {issuing && <Loader2 className="h-4 w-4 animate-spin" />}
                Rotate
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      <AlertDialog.Root open={confirmRevoke} onOpenChange={setConfirmRevoke}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">Revoke telemetry key?</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
              <strong>{machine.name}</strong> will no longer be able to report in. Past telemetry and events are kept.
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
    </Card>
  )
}
