import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const backendUrl = env.VITE_BACKEND_URL || 'http://localhost:8080'
  const martinUrl = env.MARTIN_URL || 'http://localhost:3000'

  return {
    plugins: [react()],
    server: {
      port: 5173,
      host: '0.0.0.0',
      allowedHosts: ['.suhendev.cloud', 'localhost'],
      proxy: {
        '/health': { target: backendUrl, changeOrigin: true },
        '/api': { target: backendUrl, changeOrigin: true },
        '/tiles': {
          target: martinUrl,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/tiles/, '')
        }
      }
    }
  }
})
