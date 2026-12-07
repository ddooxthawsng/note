import { create } from 'zustand'
import type { AppUser } from '@/shared/types/user'
import { subscribeToAuth, ensureUserProfile } from '@/shared/services/authService'

interface AuthState {
  user: AppUser | null
  loading: boolean
  initialized: boolean
  setUser: (user: AppUser | null) => void
  init: () => () => void
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  loading: true,
  initialized: false,
  setUser: (user) => set({ user }),
  init: () => {
    set({ initialized: true })

    const handleOnline = () => {
      const current = get().user
      if (current) {
        void ensureUserProfile(current.uid, current.email, current.displayName).catch(() => undefined)
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline)
    }

    const authUnsub = subscribeToAuth((authUser) => {
      if (!authUser) {
        localStorage.removeItem('gemini_api_key')
        set({ user: null, loading: false })
        return
      }
      if (authUser.geminiApiKey) {
        localStorage.setItem('gemini_api_key', authUser.geminiApiKey)
      }
      set({ user: authUser, loading: false })
    })

    return () => {
      authUnsub()
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
      }
    }
  },
}))
