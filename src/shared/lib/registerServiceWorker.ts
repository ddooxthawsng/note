import { Capacitor } from '@capacitor/core'

export function registerServiceWorker() {
  if (!import.meta.env.PROD || Capacitor.isNativePlatform() || !('serviceWorker' in navigator)) {
    return
  }

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js')
      window.addEventListener('online', () => {
        void registration.update()
      })
    } catch (err) {
      console.warn('Service worker registration failed:', err)
    }
  }

  if (document.readyState === 'complete') {
    void register()
  } else {
    window.addEventListener(
      'load',
      () => {
        void register()
      },
      { once: true },
    )
  }
}
