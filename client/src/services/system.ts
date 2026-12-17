import api from './api'
import type { UpdateCheck, UpdateState, UpdateStatusResponse, VersionInfo } from '@/types'

export const systemService = {
  async getVersion(): Promise<VersionInfo> {
    const { data } = await api.get<VersionInfo>('/system/version')
    return data
  },

  async checkForUpdates(refresh = false): Promise<UpdateCheck> {
    const { data } = await api.get<UpdateCheck>('/system/update-check', { params: refresh ? { refresh: 'true' } : undefined })
    return data
  },

  async getUpdateStatus(): Promise<UpdateStatusResponse> {
    const { data } = await api.get<UpdateStatusResponse>('/system/update/status')
    return data
  },

  async startUpdate(): Promise<UpdateState> {
    const { data } = await api.post<UpdateState>('/system/update')
    return data
  },
}
