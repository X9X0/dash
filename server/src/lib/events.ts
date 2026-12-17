import type { Server } from 'socket.io'
import { prisma } from './prisma.js'
import { notifyAdmins } from './notify.js'

/**
 * Machine events: faults and notices about a machine, from telemetry, from an
 * operator, or from the system. Error and critical events are what "failure
 * reporting" means in Dash: admins are notified and, unless the machine opts
 * out, a maintenance request is opened (one per fault code per day).
 */

export const EVENT_LEVELS = ['info', 'warning', 'error', 'critical'] as const
export type EventLevel = (typeof EVENT_LEVELS)[number]
export type EventSource = 'telemetry' | 'manual' | 'system'

export interface IncomingEvent {
  level: EventLevel
  code?: string | null
  message: string
  data?: unknown
}

export interface RecordEventsOptions {
  source: EventSource
  userId?: string | null
  io?: Server | null
}

const FAULT_LEVELS = new Set<EventLevel>(['error', 'critical'])
/** A second fault with the same code within this window attaches to the existing ticket. */
const TICKET_DEDUPE_MS = 24 * 60 * 60 * 1000

const eventInclude = {
  user: { select: { id: true, name: true } },
  maintenanceRequest: { select: { id: true, status: true, priority: true } },
} as const

export function serializeEvent<T extends { data: string | null }>(event: T) {
  let data: unknown = null
  if (event.data) {
    try {
      data = JSON.parse(event.data)
    } catch {
      data = event.data
    }
  }
  return { ...event, data }
}

/**
 * Persist events for a machine and apply the failure policy. Returns the
 * stored events (with any ticket they were attached to) in input order.
 */
export async function recordMachineEvents(
  machine: { id: string; name: string; autoTicketOnFailure: boolean },
  events: IncomingEvent[],
  { source, userId = null, io = null }: RecordEventsOptions
) {
  const stored = []

  for (const event of events) {
    const isFault = FAULT_LEVELS.has(event.level)
    let maintenanceRequestId: string | null = null

    if (isFault && machine.autoTicketOnFailure) {
      maintenanceRequestId = await ticketForFault(machine, event, source, userId)
    }

    const row = await prisma.machineEvent.create({
      data: {
        machineId: machine.id,
        level: event.level,
        code: event.code?.trim() || null,
        message: event.message.trim(),
        source,
        data: event.data === undefined || event.data === null ? null : JSON.stringify(event.data),
        userId: source === 'manual' ? userId : null,
        maintenanceRequestId,
      },
      include: eventInclude,
    })
    const serialized = serializeEvent(row)
    stored.push(serialized)
    io?.emit('machine:event', serialized)

    if (isFault) {
      await notifyAdmins({
        type: 'machine_failure',
        title: event.level === 'critical' ? `Critical failure: ${machine.name}` : `Failure reported: ${machine.name}`,
        message: `${event.code ? `[${event.code}] ` : ''}${event.message.slice(0, 140)}${maintenanceRequestId ? ' (maintenance request opened)' : ''}`,
      })
    }
  }

  return stored
}

/**
 * Find the open ticket already created for this fault code in the last 24h,
 * or open a new one. Telemetry tickets have no user; manual ones belong to
 * whoever logged the event.
 */
async function ticketForFault(
  machine: { id: string; name: string },
  event: IncomingEvent,
  source: EventSource,
  userId: string | null
): Promise<string> {
  const code = event.code?.trim() || null
  if (code) {
    const recent = await prisma.machineEvent.findFirst({
      where: {
        machineId: machine.id,
        code,
        maintenanceRequestId: { not: null },
        createdAt: { gte: new Date(Date.now() - TICKET_DEDUPE_MS) },
        maintenanceRequest: { status: { not: 'resolved' } },
      },
      orderBy: { createdAt: 'desc' },
      select: { maintenanceRequestId: true },
    })
    if (recent?.maintenanceRequestId) return recent.maintenanceRequestId
  }

  const ticket = await prisma.maintenanceRequest.create({
    data: {
      machineId: machine.id,
      userId: source === 'manual' ? userId : null,
      type: 'failure',
      priority: event.level === 'critical' ? 'critical' : 'high',
      description: `${code ? `[${code}] ` : ''}${event.message.trim()}${source === 'telemetry' ? `\n\nOpened automatically from ${machine.name}'s telemetry.` : ''}`,
      status: 'submitted',
    },
    select: { id: true },
  })

  // ActivityLog entries need a user; telemetry has none, and the event row
  // plus the ticket are the record in that case.
  if (userId) {
    await prisma.activityLog.create({
      data: {
        machineId: machine.id,
        userId,
        action: 'maintenance_requested',
        details: `failure request opened from ${source} event${code ? ` [${code}]` : ''}`,
      },
    })
  }

  return ticket.id
}

export { eventInclude }
