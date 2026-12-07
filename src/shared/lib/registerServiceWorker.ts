export function registerServiceWorker() {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  if (!import.meta.env.PROD || isTauri || !('serviceWorker' in navigator)) {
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
