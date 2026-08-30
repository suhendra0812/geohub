import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: {
      '/health': {
        target: 'http://backend:8080',
        changeOrigin: true
      },
      '/api': {
        target: 'http://backend:8080',
        changeOrigin: true
      },
      '/tiles': {
        target: 'http://backend:8080',
        changeOrigin: true
      }
    }
  }
})
