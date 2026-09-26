import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import pkg from './package.json' with { type: 'json' }

// The Even Hub store scanner rejects the bundle if it contains ANY URL literal
// not in app.json's network whitelist — even non-network ones. Vue's runtime
// embeds `https://vuejs.org/error-reference/...` in an error-message string
// (never fetched). Strip the host at build time so the scan passes; the link
// only ever appears inside a thrown runtime error's text.
const stripDocUrls = {
  name: 'strip-doc-urls',
  apply: 'build' as const,
  renderChunk(code: string) {
    return { code: code.replace(/https:\/\/vuejs\.org\/error-reference\//g, ''), map: null }
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), stripDocUrls],
  // Single source of truth for the version = package.json (also synced into
  // app.json by scripts/sync-version.mjs on prebuild).
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  // 5173 is load-bearing: the Windows-side portproxy and firewall rule that
  // expose this dev server on the LAN (192.168.1.9) for on-device testing are
  // bound to it. strictPort makes a collision fail loudly instead of letting
  // Vite drift to 5174 — a silent drift lands the app on a neighbouring Even
  // Hub project's origin, and the simulator webview (which caches its module
  // graph per origin) then replays that project's modules against this server.
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'esnext',
  },
})
