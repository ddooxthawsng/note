import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import App from './app/App'
import './index.css'
import { registerServiceWorker } from './shared/lib/registerServiceWorker'

const PRELOAD_RELOAD_KEY = 'faro_vite_preload_reload_at'
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || 0)
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()))
      event.preventDefault()
      window.location.reload()
    }
  } catch {
    // ignore storage errors
  }
})

registerServiceWorker()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <App />
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 3000,
          style: {
            background: 'var(--surface-panel)',
            color: 'var(--ink-primary)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '8px',
            boxShadow: 'var(--shadow-popover)',
            fontSize: '13px',
            fontWeight: 500,
            padding: '10px 14px',
          },
        }}
      />
    </BrowserRouter>
  </React.StrictMode>,
)
