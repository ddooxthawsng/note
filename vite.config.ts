import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'

function collectFiles(dir: string, baseDir = dir): string[] {
  if (!fs.existsSync(dir)) return []
  const result: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      result.push(...collectFiles(full, baseDir))
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/')
      if (
        rel === 'sw.js' ||
        rel === 'offline-manifest.json' ||
        rel === '_headers' ||
        rel === '_redirects' ||
        rel === 'install.ps1' ||
        rel === 'install.sh' ||
        rel === 'tool-build-agent.mjs' ||
        rel.startsWith('extensions/') ||
        rel.startsWith('skills/') ||
        rel.endsWith('.map')
      ) continue
      result.push(rel)
    }
  }
  return result
}

function offlinePrecachePlugin(): Plugin {
  let config: ResolvedConfig
  return {
    name: 'offline-precache-manifest',
    apply: 'build',
    configResolved(resolved) {
      config = resolved
    },
    closeBundle() {
      const outDir = path.resolve(config.root, config.build.outDir)
      const files = collectFiles(outDir).sort()
      const allAssets = Array.from(new Set(['/', ...files.map((f) => `/${f}`)]))
      const shellAssets = allAssets.filter((url) => {
        if (url === '/' || url === '/index.html' || url === '/faro.svg' || url === '/tool.svg' || url === '/manifest.webmanifest') return true
        if (/^\/assets\/(index|react-vendor|radix-vendor|icons-vendor|motion-vendor)-[^/]+\.(js|css)$/.test(url)) return true
        return false
      })
      const version = crypto.createHash('sha256').update(shellAssets.join('\n')).digest('hex').slice(0, 10)

      fs.writeFileSync(
        path.join(outDir, 'offline-manifest.json'),
        JSON.stringify({ version, shellAssets, allAssets }, null, 2),
        'utf-8',
      )

      const swPath = path.join(outDir, 'sw.js')
      if (fs.existsSync(swPath)) {
        const swContent = fs.readFileSync(swPath, 'utf-8').replace(/__SW_VERSION__/g, version)
        fs.writeFileSync(swPath, swContent, 'utf-8')
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), offlinePrecachePlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    open: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom', 'zustand'],
          'radix-vendor': ['radix-ui', 'class-variance-authority'],
          'icons-vendor': ['lucide-react'],
          tiptap: ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/extension-placeholder'],
          'motion-vendor': ['motion'],
        },
      },
    },
  },
})
