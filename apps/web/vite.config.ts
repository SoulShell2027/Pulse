import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Keep the browser's Host so Pulse can verify same-origin device changes.
    proxy: { '/api': { target: 'http://127.0.0.1:9611' } },
  },
  build: {
    outDir: '../monitor/ui',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        // Keep geometry and math separate from the lazy WebGL renderer.
        manualChunks(id) {
          if (id.includes('/lucide-react/')) return 'icons'
          if (id.endsWith('/three/build/three.core.js')) return 'three-core'
        },
      },
    },
  },
})
