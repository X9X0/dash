import api from './api'
import type { Feedback, FeedbackContext, FeedbackStatus, FeedbackType, ForwardPreview, ForwardResult } from '@/types'

export interface CreateFeedbackData {
  type: FeedbackType
  title: string
  description: string
  context?: FeedbackContext
}

export interface UpdateFeedbackData {
  title?: string
  description?: string
  status?: FeedbackStatus
  adminNote?: string | null
  upstreamUrl?: string | null
}

export const feedbackService = {
  async getAll(params?: { status?: string; type?: string }): Promise<Feedback[]> {
    const { data } = await api.get<Feedback[]>('/feedback', { params })
    return data
  },

  async create(input: CreateFeedbackData): Promise<Feedback> {
    const { data } = await api.post<Feedback>('/feedback', input)
    return data
  },

  async update(id: string, updates: UpdateFeedbackData): Promise<Feedback> {
    const { data } = await api.patch<Feedback>(`/feedback/${id}`, updates)
    return data
  },

  async delete(id: string): Promise<void> {
    await api.delete(`/feedback/${id}`)
  },

  async forwardPreview(id: string): Promise<ForwardPreview> {
    const { data } = await api.get<ForwardPreview>(`/feedback/${id}/forward-preview`)
    return data
  },

  async forward(id: string, overrides?: { title?: string; body?: string }): Promise<ForwardResult> {
    const { data } = await api.post<ForwardResult>(`/feedback/${id}/forward`, overrides ?? {})
    return data
  },
}
