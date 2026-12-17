import { useCallback, useEffect, useRef, useState } from 'react'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { format, parseISO } from 'date-fns'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  GitCommitHorizontal,
  Loader2,
  RefreshCw,
  RotateCw,
  Server,
  XCircle,
} from 'lucide-react'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/common'
import { systemService } from '@/services/system'
import type { UpdateCheck, UpdateStatusResponse } from '@/types'

const POLL_MS = 3000

function fmt(iso: string | null | undefined, pattern = 'MMM d, yyyy h:mm a'): string {
  if (!iso) return '—'
  try {
    return format(parseISO(iso), pattern)
  } catch {
    return iso
  }
}

/**
 * Settings → System (admins). Shows what is running, whether origin has newer
 * commits, and lets the admin install them. While an update runs the tab
 * polls /system/update/status and shows the script's log; when the service
 * restarts, polling fails for a few seconds and the UI says so instead of
 * erroring. The page needs a reload afterwards to pick up the new bundle.
 */
export function SystemUpdates() {
  const [status, setStatus] = useState<UpdateStatusResponse | null>(null)
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [starting, setStarting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')
  const [unreachable, setUnreachable] = useState(false)
  // Commit that was running when the tab first loaded: differs after a
  // successful restart, which is when the page needs a reload.
  const [initialCommit, setInitialCommit] = useState<string | null | undefined>(undefined)
  const logRef = useRef<HTMLPreElement>(null)

  const runCheck = useCallback(async (refresh: boolean) => {
    setChecking(true)
    try {
      setCheck(await systemService.checkForUpdates(refresh))
    } catch {
      setError('Could not check for updates')
    } finally {
      setChecking(false)
    }
  }, [])

  // Whether the previous poll saw an update in flight (read inside loadStatus,
  // written by the effect below, so it never affects rendering).
  const activeRef = useRef(false)

  const loadStatus = useCallback(async () => {
    try {
      const data = await systemService.getUpdateStatus()
      setStatus(data)
      setUnreachable(false)
      setInitialCommit((prev) => (prev === undefined ? data.version.commit : prev))
      // An update just finished: refresh the comparison with origin too.
      if (activeRef.current && data.state?.status === 'success') void runCheck(true)
    } catch (err) {
      const e = err as { response?: unknown }
      // No response at all: the server is restarting. Anything else is a real error.
      if (!e.response) setUnreachable(true)
      else setError('Could not load update status')
    }
  }, [runCheck])

  useEffect(() => {
    let cancelled = false
    Promise.all([loadStatus(), runCheck(false)]).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [loadStatus, runCheck])

  const active = status?.state?.status === 'running' || status?.state?.status === 'restarting' || unreachable

  useEffect(() => {
    activeRef.current = active
  }, [active])

  // Poll while an update is in flight (and while the server is unreachable).
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void loadStatus(), POLL_MS)
    return () => clearInterval(timer)
  }, [active, loadStatus])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [status?.log])

  const handleStart = async () => {
    setConfirmOpen(false)
    setError('')
    setStarting(true)
    try {
      await systemService.startUpdate()
      await loadStatus()
    } catch (err) {
      const e = err as { response?: { data?: { error?: string } } }
      setError(e.response?.data?.error || 'Failed to start update')
    } finally {
      setStarting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const version = status?.version
  const capability = status?.capability
  const state = status?.state
  const updatedSinceMount = initialCommit !== undefined && !!version?.commit && initialCommit !== version.commit

  return (
    <div className="space-y-6">
      {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

      {/* Running version */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Server className="h-5 w-5" />
            Installed version
          </CardTitle>
        </CardHeader>
        <CardContent>
          {version ? (
            <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Version</dt>
                <dd className="font-medium">
                  {version.version}
                  {version.shortCommit && <span className="font-mono text-muted-foreground ml-2">{version.shortCommit}</span>}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Branch</dt>
                <dd className="font-medium">{version.branch ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Commit date</dt>
                <dd className="font-medium">{fmt(version.commitDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Server started</dt>
                <dd className="font-medium">{fmt(version.startedAt)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Runtime</dt>
                <dd className="font-medium">
                  Node {version.nodeVersion} · {version.platform}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Version information unavailable.</p>
          )}
        </CardContent>
      </Card>

      {/* Update availability */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Download className="h-5 w-5" />
              Updates
            </CardTitle>
            {check && (
              <p className="text-xs text-muted-foreground mt-1">
                Last checked {fmt(check.checkedAt)}
                {check.branch && <> · comparing with origin/{check.branch}</>}
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => runCheck(true)} disabled={checking || active}>
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Check now
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {check?.error && !check.supported && (
            <p className="text-sm text-muted-foreground">{check.error}</p>
          )}
          {check?.error && check.supported && (
            <div className="rounded-md bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400 flex gap-2">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>Could not reach origin: {check.error}</span>
            </div>
          )}

          {check && !check.error && check.behind === 0 && (
            <p className="text-sm flex items-center gap-2 text-green-600 dark:text-green-500">
              <CheckCircle2 className="h-4 w-4" />
              You are running the latest version.
            </p>
          )}

          {check && check.behind > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Badge variant="warning">
                  {check.behind} new {check.behind === 1 ? 'commit' : 'commits'}
                </Badge>
                {check.latestCommit && (
                  <span className="text-xs font-mono text-muted-foreground">→ {check.latestCommit.slice(0, 7)}</span>
                )}
              </div>
              <ul className="divide-y rounded-md border text-sm">
                {check.commits.map((c) => (
                  <li key={c.hash} className="flex items-start gap-3 px-3 py-2">
                    <GitCommitHorizontal className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{c.subject}</p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{c.hash.slice(0, 7)}</span> · {fmt(c.date, 'MMM d, yyyy')}
                      </p>
                    </div>
                  </li>
                ))}
                {check.behind > check.commits.length && (
                  <li className="px-3 py-2 text-xs text-muted-foreground">
                    …and {check.behind - check.commits.length} more
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* Install controls */}
          {capability && (
            <div className="space-y-3 border-t pt-4">
              {capability.available ? (
                <>
                  {capability.warnings.map((w) => (
                    <div
                      key={w}
                      className="rounded-md bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400 flex gap-2"
                    >
                      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-3">
                    <Button onClick={() => setConfirmOpen(true)} disabled={active || starting}>
                      {starting || active ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                      {check && check.behind > 0 ? 'Update now' : 'Rebuild & restart'}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Backs up the database, pulls origin/{check?.branch ?? 'branch'}, rebuilds and restarts the service.
                      Takes a few minutes.
                    </p>
                  </div>
                </>
              ) : (
                <div className="space-y-2 text-sm">
                  <p className="font-medium">Updates are installed from the server shell on this install:</p>
                  <ul className="list-disc pl-5 text-muted-foreground space-y-1">
                    {capability.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                  <pre className="rounded-md bg-muted p-3 text-xs overflow-x-auto">./scripts/update.sh --reset</pre>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Progress / last result */}
      {(state || unreachable) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {unreachable || state?.status === 'restarting' ? (
                <RotateCw className="h-5 w-5 animate-spin" />
              ) : state?.status === 'running' ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : state?.status === 'success' ? (
                <CheckCircle2 className="h-5 w-5 text-green-500" />
              ) : (
                <XCircle className="h-5 w-5 text-destructive" />
              )}
              {unreachable
                ? 'Restarting server…'
                : state?.status === 'running'
                  ? state.step
                  : state?.status === 'restarting'
                    ? 'Restarting service…'
                    : state?.status === 'success'
                      ? 'Last update succeeded'
                      : 'Last update failed'}
            </CardTitle>
            {state && (
              <p className="text-xs text-muted-foreground">
                Started {fmt(state.startedAt)} by {state.triggeredBy}
                {state.finishedAt && <> · finished {fmt(state.finishedAt)}</>}
                {state.fromCommit && state.toCommit && (
                  <>
                    {' '}
                    · <span className="font-mono">{state.fromCommit.slice(0, 7)}</span> →{' '}
                    <span className="font-mono">{state.toCommit.slice(0, 7)}</span>
                  </>
                )}
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {unreachable && (
              <p className="text-sm text-muted-foreground">
                The server is not answering, which is expected while it restarts. This page will reconnect on its own.
              </p>
            )}
            {state?.status === 'failed' && state.error && (
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{state.error}</div>
            )}
            {state?.status === 'success' && !state.restarted && (
              <div className="rounded-md bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
                The new version is built but the server has not been restarted. Run <code>sudo systemctl restart dash</code>{' '}
                on the server to finish.
              </div>
            )}
            {state?.backupFile && (
              <p className="text-xs text-muted-foreground">
                Backup before update: <span className="font-mono">{state.backupFile}</span>
              </p>
            )}
            {updatedSinceMount && (
              <div className="flex items-center gap-3 rounded-md bg-green-500/10 p-3 text-sm text-green-700 dark:text-green-400">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span className="flex-1">The server is now running the new version. Reload to load the updated interface.</span>
                <Button size="sm" onClick={() => window.location.reload()}>
                  Reload
                </Button>
              </div>
            )}
            {status?.log && (
              <details open={active || state?.status === 'failed'}>
                <summary className="cursor-pointer text-sm text-muted-foreground select-none">Update log</summary>
                <pre
                  ref={logRef}
                  className="mt-2 max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs font-mono whitespace-pre-wrap"
                >
                  {status.log}
                </pre>
              </details>
            )}
          </CardContent>
        </Card>
      )}

      {/* Confirmation */}
      <AlertDialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">Install update?</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground mt-2">
              This runs the update script on the server. It will:
            </AlertDialog.Description>
            <ul className="mt-3 list-disc pl-5 text-sm space-y-1">
              <li>Back up the database and uploads first</li>
              <li>
                Reset the checkout to origin/{check?.branch ?? 'branch'}, discarding any local edits to tracked files
              </li>
              <li>Install dependencies, apply schema changes and rebuild</li>
              <li>
                {capability?.canRestart
                  ? 'Restart the service; everyone is disconnected for a few seconds'
                  : 'Leave the running server as is until it is restarted by hand'}
              </li>
            </ul>
            <div className="flex justify-end gap-3 mt-6">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">Cancel</Button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <Button onClick={handleStart}>
                  <Download className="h-4 w-4" />
                  Update now
                </Button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  )
}
