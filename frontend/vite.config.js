import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Writes /sw.js with the list of built files, so the app works offline.
function serviceWorker() {
  return {
    name: 'attendance-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = ['/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png',
        ...Object.keys(bundle).filter(f => f !== 'index.html').map(f => `/${f}`)]
      const template = readFileSync(new URL('./src/sw.template.js', import.meta.url), 'utf8')
      const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
      const version = createHash('sha256').update(files.join() + template + html).digest('hex').slice(0, 10)
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(files)),
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // Local testing: the page, the API and Socket.io share one address, so a
  // single https tunnel (ngrok) is enough for a phone.
  const target = env.VITE_PROXY_TARGET || 'http://localhost:5000'
  const forward = (extra = {}) => ({
    target,
    changeOrigin: true,
    ...extra,
    configure: (proxy) => {
      // The browser talks to the Vite server; the backend need not know that
      // address, so its CORS list does not have to change for each tunnel.
      proxy.on('proxyReq', (req) => req.removeHeader('origin'))
      proxy.on('proxyReqWs', (req) => req.removeHeader('origin'))
    },
  })
  const proxy = { '/api': forward(), '/socket.io': forward({ ws: true }) }

  return {
    plugins: [react(), serviceWorker()],
    server: { port: 5173, host: '0.0.0.0', allowedHosts: true, proxy },
    preview: { port: 4173, host: '0.0.0.0', allowedHosts: true, proxy },
    build: {
      outDir: 'dist',
      sourcemap: false,
      // Chunk splitting for better caching
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
            charts: ['chart.js', 'react-chartjs-2'],
            socket: ['socket.io-client'],
          }
        }
      }
    }
  }
})
