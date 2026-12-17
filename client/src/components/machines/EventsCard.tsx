import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import * as Dialog from '@radix-ui/react-dialog'
import { format, parseISO } from 'date-fns'
import { AlertOctagon, AlertTriangle, Info, Loader2, Plus, X, Zap } from 'lucide-react'
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/common'
import { machineService } from '@/services/machines'
import type { EventLevel, MachineEvent } from '@/types'

export const LEVEL_META: Record<EventLevel, { label: string; variant: 'secondary' | 'warning' | 'destructive'; icon: React.ReactNode }> = {
  info: { label: 'Info', variant: 'secondary', icon: <Info className="h-4 w-4 text-muted-foreground" /> },
  warning: { label: 'Warning', variant: 'warning', icon: <AlertTriangle className="h-4 w-4 text-yellow-500" /> },
  error: { label: 'Error', variant: 'destructive', icon: <Zap className="h-4 w-4 text-red-500" /> },
  critical: { label: 'Critical', variant: 'destructive', icon: <AlertOctagon className="h-4 w-4 text-red-600" /> },
}

interface EventsCardProps {
  machineId: string
  isOperator: boolean
  /** Bumped by the parent when something else (socket, telemetry) changed events. */
  refreshKey?: number
}

/** Recent faults and notices for one machine, with a "Log event" dialog for operators. */
export function EventsCard({ machineId, isOperator, refreshKey = 0 }: EventsCardProps) {
  const [events, setEvents] = useState<MachineEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [logging, setLogging] = useState(false)

  useEffect(() => {
    let cancelled = false
    machineService
      .getEvents(machineId, { limit: 50 })
      .then((data) => {
        if (!cancelled) setEvents(data)
      })
      .catch((err) => console.error('Failed to load events:', err))
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [machineId, refreshKey])

  const visible = showAll ? events : events.slice(0, 5)

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between p-4 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Zap className="h-4 w-4" />
          Events
        </CardTitle>
        {isOperator && (
          <Button variant="ghost" size="sm" onClick={() => setLogging(true)} title="Log an event">
            <Plus className="h-4 w-4" />
          </Button>
        )}
      </CardHeader>
      <CardContent className="px-4 pb-4">
        {loading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">No events recorded. Faults reported by telemetry and notes logged by operators appear here.</p>
        ) : (
          <ul className="space-y-2">
            {visible.map((e) => (
              <li key={e.id} className="flex items-start gap-2 text-sm">
                <div className="mt-0.5 shrink-0">{LEVEL_META[e.level].icon}</div>
                <div className="min-w-0 flex-1">
                  <p className="break-words">
                    {e.code && <code className="mr-1 rounded bg-muted px-1 text-xs">{e.code}</code>}
                    {e.message}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {format(parseISO(e.createdAt), 'MMM d, h:mm a')} · {e.source === 'manual' && e.user ? e.user.name : e.source}
                    {e.maintenanceRequest && (
                      <>
                        {' '}
                        ·{' '}
                        <Link to={`/maintenance/${e.maintenanceRequest.id}`} className="text-primary hover:underline">
                          ticket {e.maintenanceRequest.status.replace('_', ' ')}
                        </Link>
                      </>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {events.length > 5 && (
          <Button variant="link" size="sm" className="px-0 mt-2" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all ${events.length}`}
          </Button>
        )}
      </CardContent>

      {logging && (
        <LogEventDialog
          machineId={machineId}
          onClose={() => setLogging(false)}
          onLogged={(event) => {
            setEvents((prev) => [event, ...prev])
            setLogging(false)
          }}
        />
      )}
    </Card>
  )
}

function LogEventDialog({ machineId, onClose, onLogged }: { machineId: string; onClose: () => void; onLogged: (e: MachineEvent) => void }) {
  const [level, setLevel] = useState<EventLevel>('warning')
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      onLogged(await machineService.addEvent(machineId, { level, code: code.trim() || undefined, message: message.trim() }))
    } catch (err) {
      const ex = err as { response?: { data?: { error?: string } } }
      setError(ex.response?.data?.error || 'Failed to log event')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">Log event</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            Record something that happened to this machine. Error and critical events notify admins and open a failure ticket.
          </Dialog.Description>
          <form onSubmit={submit} className="mt-4 space-y-4">
            {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Level</Label>
                <Select value={level} onValueChange={(v) => setLevel(v as EventLevel)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(LEVEL_META) as EventLevel[]).map((l) => (
                      <SelectItem key={l} value={l}>
                        {LEVEL_META[l].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ev-code">Code (optional)</Label>
                <Input id="ev-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="E42, FELL, …" maxLength={64} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ev-message">What happened</Label>
              <textarea
                id="ev-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                maxLength={2000}
                className="flex min-h-[90px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                placeholder="Fell over at the entrance after the left knee locked up."
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !message.trim()}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Log event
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
