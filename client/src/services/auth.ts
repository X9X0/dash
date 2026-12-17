import api from './api'
import type { User, LoginCredentials, RegisterData, ApiToken, ApiTokenCreated } from '@/types'

interface AuthResponse {
  user: User
  token: string
}

export const authService = {
  async login(credentials: LoginCredentials): Promise<AuthResponse> {
    const { data } = await api.post<AuthResponse>('/auth/login', credentials)
    return data
  },

  async register(userData: RegisterData): Promise<AuthResponse> {
    const { data } = await api.post<AuthResponse>('/auth/register', userData)
    return data
  },

  async me(): Promise<User> {
    const { data } = await api.get<User>('/users/me')
    return data
  },

  // --- Personal access tokens (for scripts and AI assistants) ---
  async listTokens(): Promise<ApiToken[]> {
    const { data } = await api.get<ApiToken[]>('/auth/tokens')
    return data
  },

  async createToken(input: { name: string; readOnly?: boolean; expiresInDays?: number | null }): Promise<ApiTokenCreated> {
    const { data } = await api.post<ApiTokenCreated>('/auth/tokens', input)
    return data
  },

  async revokeToken(id: string): Promise<void> {
    await api.delete(`/auth/tokens/${id}`)
  },
}
