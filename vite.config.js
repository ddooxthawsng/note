var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
function collectFiles(dir, baseDir) {
    if (baseDir === void 0) { baseDir = dir; }
    if (!fs.existsSync(dir))
        return [];
    var result = [];
    for (var _i = 0, _a = fs.readdirSync(dir, { withFileTypes: true }); _i < _a.length; _i++) {
        var entry = _a[_i];
        var full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            result.push.apply(result, collectFiles(full, baseDir));
        }
        else if (entry.isFile()) {
            var rel = path.relative(baseDir, full).replace(/\\/g, '/');
            if (rel === 'sw.js' || rel === 'offline-manifest.json' || rel.endsWith('.map'))
                continue;
            result.push(rel);
        }
    }
    return result;
}
function offlinePrecachePlugin() {
    var config;
    return {
        name: 'offline-precache-manifest',
        apply: 'build',
        configResolved: function (resolved) {
            config = resolved;
        },
        closeBundle: function () {
            var outDir = path.resolve(config.root, config.build.outDir);
            var files = collectFiles(outDir).sort();
            var assets = Array.from(new Set(__spreadArray(['/'], files.map(function (f) { return "/".concat(f); }), true)));
            var version = crypto.createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 10);
            fs.writeFileSync(path.join(outDir, 'offline-manifest.json'), JSON.stringify({ version: version, assets: assets }, null, 2), 'utf-8');
            var swPath = path.join(outDir, 'sw.js');
            if (fs.existsSync(swPath)) {
                var swContent = fs.readFileSync(swPath, 'utf-8').replace(/__SW_VERSION__/g, version);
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
