import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: '127.0.0.1', strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true } },
  },
})
