import { create } from 'zustand'
import type { AppUser } from '@/shared/types/user'
import { subscribeToAuth, ensureUserProfile, consumeRedirectResult } from '@/shared/services/authService'
import { doc, onSnapshot } from 'firebase/firestore'
import { db } from '@/shared/lib/firebase'

interface CachedProfile {
  role?: 'admin' | 'user'
  status?: 'pending' | 'approved' | 'rejected'
  displayName?: string | null
  geminiApiKey?: string | null
}

function profileCacheKey(uid: string) {
  return `cached_user_profile:${uid}`
}

function readCachedProfile(uid: string): CachedProfile | null {
  try {
    const raw = localStorage.getItem(profileCacheKey(uid))
    if (!raw) return null
    return JSON.parse(raw) as CachedProfile
  } catch {
    return null
  }
}

function writeCachedProfile(uid: string, profile: CachedProfile) {
  try {
    localStorage.setItem(profileCacheKey(uid), JSON.stringify(profile))
  } catch {
    // Ignore storage quota errors
  }
}

function clearCachedProfile(uid: string) {
  try {
    localStorage.removeItem(profileCacheKey(uid))
  } catch {
    // Ignore storage errors
  }
}

interface AuthState {
  user: AppUser | null
  loading: boolean
  initialized: boolean
  setUser: (user: AppUser | null) => void
  init: () => () => void
}

export const useAuthStore = create<AuthState>((set, get) => {
  let docUnsub: (() => void) | null = null
  let lastUid: string | null = null

  return {
    user: null,
    loading: true,
    initialized: false,
    setUser: (user) => set({ user }),
    init: () => {
      set({ initialized: true })
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void consumeRedirectResult()
      }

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
        if (docUnsub) {
          docUnsub()
          docUnsub = null
        }

        if (!authUser) {
          if (lastUid) clearCachedProfile(lastUid)
          lastUid = null
          localStorage.removeItem('gemini_api_key')
          set({ user: null, loading: false })
          return
        }

        lastUid = authUser.uid
        const cached = readCachedProfile(authUser.uid)
        if (cached) {
          if (cached.geminiApiKey) localStorage.setItem('gemini_api_key', cached.geminiApiKey)
          set({
            user: {
              ...authUser,
              role: cached.role || 'user',
              status: cached.status || 'pending',
              displayName: cached.displayName || authUser.displayName,
              geminiApiKey: cached.geminiApiKey ?? null,
            },
            loading: false,
          })
        }

        if (typeof navigator === 'undefined' || navigator.onLine) {
          void ensureUserProfile(authUser.uid, authUser.email, authUser.displayName).catch(() => undefined)
        }

        if (!db) {
          if (!cached) set({ user: authUser, loading: false })
          return
        }

        docUnsub = onSnapshot(
          doc(db, 'users', authUser.uid),
          (docSnap) => {
            if (docSnap.exists()) {
              const profile = docSnap.data()
              if (profile.geminiApiKey) {
                localStorage.setItem('gemini_api_key', profile.geminiApiKey)
              } else {
                localStorage.removeItem('gemini_api_key')
              }
              const nextCached: CachedProfile = {
                role: profile.role || 'user',
                status: profile.status || 'pending',
                displayName: profile.displayName || authUser.displayName,
                geminiApiKey: profile.geminiApiKey || null,
              }
              writeCachedProfile(authUser.uid, nextCached)
              set({
                user: {
                  ...authUser,
                  ...nextCached,
                },
                loading: false,
              })
            } else if (docSnap.metadata.fromCache && readCachedProfile(authUser.uid)) {
              const localCached = readCachedProfile(authUser.uid)!
              set({
                user: {
                  ...authUser,
                  role: localCached.role || 'user',
                  status: localCached.status || 'pending',
                  displayName: localCached.displayName || authUser.displayName,
                  geminiApiKey: localCached.geminiApiKey ?? null,
                },
                loading: false,
              })
            } else {
              set({
                user: {
                  ...authUser,
                  role: 'user',
                  status: 'pending',
                },
                loading: false,
              })
            }
          },
          (error) => {
            console.error('Error listening to user profile:', error)
            const fallback = readCachedProfile(authUser.uid)
            set({
              user: fallback
                ? {
                    ...authUser,
                    role: fallback.role || 'user',
                    status: fallback.status || 'pending',
                    displayName: fallback.displayName || authUser.displayName,
                    geminiApiKey: fallback.geminiApiKey ?? null,
                  }
                : authUser,
              loading: false,
            })
          },
        )
      })

      return () => {
        authUnsub()
        if (docUnsub) {
          docUnsub()
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('online', handleOnline)
        }
      }
    },
  }
})
