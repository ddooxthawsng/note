import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
function collectFiles(dir, baseDir = dir) {
    if (!fs.existsSync(dir))
        return [];
    const result = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            result.push(...collectFiles(full, baseDir));
        }
        else if (entry.isFile()) {
            const rel = path.relative(baseDir, full).replace(/\\/g, '/');
            if (rel === 'sw.js' ||
                rel === 'offline-manifest.json' ||
                rel.startsWith('extensions/') ||
                rel.startsWith('skills/') ||
                rel.endsWith('.map'))
                continue;
            result.push(rel);
        }
    }
    return result;
}
function offlinePrecachePlugin() {
    let config;
    return {
        name: 'offline-precache-manifest',
        apply: 'build',
        configResolved(resolved) {
            config = resolved;
        },
        closeBundle() {
            const outDir = path.resolve(config.root, config.build.outDir);
            const files = collectFiles(outDir).sort();
            const assets = Array.from(new Set(['/', ...files.map((f) => `/${f}`)]));
            const version = crypto.createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 10);
            fs.writeFileSync(path.join(outDir, 'offline-manifest.json'), JSON.stringify({ version, assets }, null, 2), 'utf-8');
            const swPath = path.join(outDir, 'sw.js');
            if (fs.existsSync(swPath)) {
                const swContent = fs.readFileSync(swPath, 'utf-8').replace(/__SW_VERSION__/g, version);
                fs.writeFileSync(swPath, swContent, 'utf-8');
            }
        },
    };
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
                    tiptap: ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/extension-placeholder'],
                    three: ['three'],
                },
            },
        },
    },
});
