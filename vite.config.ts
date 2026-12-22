import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import shareIndexHandler from './api/share/index'
import shareManageHandler from './api/share/manage'
import oneDriveCallbackHandler from './api/share/onedrive-callback'

const SERVER_ENV_KEYS = [
  'TEAMS_WEBHOOK_URL',
  'ONEDRIVE_FOLDER_PATH',
  'ONEDRIVE_VIEW_URL',
  'PUBLIC_APP_URL',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
] as const

function localShareApiPlugin(): Plugin {
  return {
    name: 'local-share-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]
        if (pathname === '/api/share/onedrive-callback') {
          await oneDriveCallbackHandler(req, res)
          return
        }
        if (pathname === '/api/share/manage') {
          await shareManageHandler(req, res)
          return
        }
        if (pathname === '/api/share') {
          await shareIndexHandler(req, res)
          return
        }
        next()
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const loaded = loadEnv(mode, process.cwd(), '')
  for (const key of SERVER_ENV_KEYS) {
    if (!process.env[key] && loaded[key]) {
      process.env[key] = loaded[key]
    }
  }

  return {
    plugins: [vue(), tailwindcss(), localShareApiPlugin()],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, '/')
            if (norm.includes('/node_modules/xlsx')) {
              return 'xlsx'
            }
            if (norm.includes('/node_modules/chart.js') || norm.includes('/node_modules/vue-chartjs')) {
              return 'charts'
            }
            if (
              norm.includes('/node_modules/vue') ||
              norm.includes('/node_modules/@headlessui') ||
              norm.includes('/node_modules/lucide-vue-next')
            ) {
              return 'vendor'
            }
            return undefined
          },
        },
      },
    },
  }
})
