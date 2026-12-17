import api from './api'
import type { Machine, MachineType, MachineStatus, MachineCondition, HourEntry, ServiceRecord, MaintenanceRequest, MachineStatusLog, MachineAttachment, UptimeData, MachineEvent, EventLevel, TelemetryKeyIssued } from '@/types'

export interface MachineTimeline {
  serviceRecords: ServiceRecord[]
  maintenanceRequests: MaintenanceRequest[]
  statusLogs: MachineStatusLog[]
}

export const machineService = {
  async getAll(): Promise<Machine[]> {
    const { data } = await api.get<Machine[]>('/machines')
    return data
  },

  async getById(id: string): Promise<Machine> {
    const { data } = await api.get<Machine>(`/machines/${id}`)
    return data
  },

  async create(machine: Partial<Machine>): Promise<Machine> {
    const { data } = await api.post<Machine>('/machines', machine)
    return data
  },

  async update(id: string, updates: Partial<Machine>): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${id}`, updates)
    return data
  },

  async updateStatus(id: string, status: MachineStatus, condition?: MachineCondition): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${id}/status`, { status, condition })
    return data
  },

  async updateCondition(id: string, condition: MachineCondition, conditionNote?: string | null): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${id}/condition`, { condition, conditionNote })
    return data
  },

  async addHours(id: string, entry: Partial<HourEntry>): Promise<HourEntry> {
    const { data } = await api.post<HourEntry>(`/machines/${id}/hours`, entry)
    return data
  },

  async delete(id: string): Promise<void> {
    await api.delete(`/machines/${id}`)
  },

  async getTypes(): Promise<MachineType[]> {
    const { data } = await api.get<MachineType[]>('/machine-types')
    return data
  },

  async updateStatusNote(id: string, statusNote: string | null): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${id}/status-note`, { statusNote })
    return data
  },

  async getTimeline(id: string): Promise<MachineTimeline> {
    const { data } = await api.get<MachineTimeline>(`/machines/${id}/timeline`)
    return data
  },

  async getUptime(id: string, days?: number): Promise<UptimeData> {
    const { data } = await api.get<UptimeData>(`/machines/${id}/uptime`, {
      params: days ? { days } : undefined,
    })
    return data
  },

  async claimMachine(id: string, duration?: number, userId?: string): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${id}/claim`, { duration, userId })
    return data
  },

  async releaseMachine(id: string): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${id}/release`, {})
    return data
  },

  async getAttachments(id: string): Promise<MachineAttachment[]> {
    const { data } = await api.get<MachineAttachment[]>(`/machines/${id}/attachments`)
    return data
  },

  async uploadAttachment(id: string, file: File, description?: string): Promise<MachineAttachment> {
    const formData = new FormData()
    formData.append('file', file)
    if (description) formData.append('description', description)
    const { data } = await api.post<MachineAttachment>(`/machines/${id}/attachments`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    return data
  },

  async deleteAttachment(machineId: string, attachmentId: string): Promise<void> {
    await api.delete(`/machines/${machineId}/attachments/${attachmentId}`)
  },

  // --- Telemetry & events ---------------------------------------------------

  /** Issue (or rotate) the machine's telemetry key. The plaintext is returned once. */
  async issueTelemetryKey(id: string): Promise<TelemetryKeyIssued> {
    const { data } = await api.post<TelemetryKeyIssued>(`/machines/${id}/telemetry-key`)
    return data
  },

  async revokeTelemetryKey(id: string): Promise<void> {
    await api.delete(`/machines/${id}/telemetry-key`)
  },

  async getEvents(id: string, params?: { level?: EventLevel; limit?: number }): Promise<MachineEvent[]> {
    const { data } = await api.get<MachineEvent[]>(`/machines/${id}/events`, { params })
    return data
  },

  async addEvent(id: string, event: { level: EventLevel; code?: string; message: string }): Promise<MachineEvent> {
    const { data } = await api.post<MachineEvent>(`/machines/${id}/events`, event)
    return data
  },
}

export const eventService = {
  /** Recent events across all machines, newest first. */
  async getRecent(params?: { level?: EventLevel; siteId?: string; limit?: number }): Promise<MachineEvent[]> {
    const { data } = await api.get<MachineEvent[]>('/events', { params })
    return data
  },
}
