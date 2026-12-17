import api from './api'
import type {
  FeedbackDestinationMode,
  FeedbackDestinationSettings,
  FleetInstance,
  FleetInstanceDetail,
  FleetInstanceWithToken,
  FleetReport,
  FleetSendResult,
  FleetSharingSettings,
} from '@/types'

export const settingsService = {
  async getFeedbackDestination(): Promise<FeedbackDestinationSettings> {
    const { data } = await api.get<FeedbackDestinationSettings>('/settings/feedback')
    return data
  },

  async setFeedbackDestination(input: { mode: FeedbackDestinationMode; repo?: string }): Promise<FeedbackDestinationSettings> {
    const { data } = await api.put<FeedbackDestinationSettings>('/settings/feedback', input)
    return data
  },
}

export const fleetService = {
  async getSettings(): Promise<FleetSharingSettings> {
    const { data } = await api.get<FleetSharingSettings>('/fleet/settings')
    return data
  },

  async updateSettings(input: Partial<{ enabled: boolean; hubUrl: string; token: string; instanceName: string; includeMachines: boolean; intervalMinutes: number }>): Promise<FleetSharingSettings> {
    const { data } = await api.put<FleetSharingSettings>('/fleet/settings', input)
    return data
  },

  async preview(): Promise<FleetReport> {
    const { data } = await api.get<FleetReport>('/fleet/preview')
    return data
  },

  async sendNow(): Promise<FleetSendResult> {
    try {
      const { data } = await api.post<FleetSendResult>('/fleet/send')
      return data
    } catch (err) {
      // A 502 carries the result body with the hub's answer.
      const e = err as { response?: { status?: number; data?: FleetSendResult } }
      if (e.response?.status === 502 && e.response.data && 'ok' in e.response.data) return e.response.data
      throw err
    }
  },
}

export const hubService = {
  async listInstances(): Promise<FleetInstance[]> {
    const { data } = await api.get<FleetInstance[]>('/hub/instances')
    return data
  },

  async getInstance(id: string): Promise<FleetInstanceDetail> {
    const { data } = await api.get<FleetInstanceDetail>(`/hub/instances/${id}`)
    return data
  },

  async register(input: { name: string; notes?: string | null }): Promise<FleetInstanceWithToken> {
    const { data } = await api.post<FleetInstanceWithToken>('/hub/instances', input)
    return data
  },

  async update(id: string, input: Partial<{ name: string; notes: string | null; enabled: boolean }>): Promise<FleetInstance> {
    const { data } = await api.patch<FleetInstance>(`/hub/instances/${id}`, input)
    return data
  },

  async rotateToken(id: string): Promise<FleetInstanceWithToken> {
    const { data } = await api.post<FleetInstanceWithToken>(`/hub/instances/${id}/rotate-token`)
    return data
  },

  async remove(id: string): Promise<void> {
    await api.delete(`/hub/instances/${id}`)
  },
}
