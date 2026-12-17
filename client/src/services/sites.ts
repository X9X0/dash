import api from './api'
import type { Machine, Site } from '@/types'

export interface SiteInput {
  name: string
  address?: string | null
  timezone?: string | null
  notes?: string | null
}

export const siteService = {
  async getAll(): Promise<Site[]> {
    const { data } = await api.get<Site[]>('/sites')
    return data
  },

  async getPublic(): Promise<Pick<Site, 'id' | 'name'>[]> {
    const { data } = await api.get<Pick<Site, 'id' | 'name'>[]>('/sites/public')
    return data
  },

  async create(input: SiteInput): Promise<Site> {
    const { data } = await api.post<Site>('/sites', input)
    return data
  },

  async update(id: string, input: Partial<SiteInput>): Promise<Site> {
    const { data } = await api.patch<Site>(`/sites/${id}`, input)
    return data
  },

  async delete(id: string): Promise<void> {
    await api.delete(`/sites/${id}`)
  },

  /** Move a machine to a site (or to none with null). Operators and admins. */
  async moveMachine(machineId: string, siteId: string | null, note?: string): Promise<Machine> {
    const { data } = await api.patch<Machine>(`/machines/${machineId}/site`, { siteId, note })
    return data
  },
}
