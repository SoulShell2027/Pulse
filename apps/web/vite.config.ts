import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:9611', changeOrigin: true } },
  },
  build: { outDir: '../monitor/ui', emptyOutDir: true, sourcemap: false },
})
