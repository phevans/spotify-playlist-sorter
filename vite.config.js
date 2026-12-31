import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** Serves TrackTagger's page at /tagger, as the redirect in netlify.toml does in production. */
const taggerPath = () => {
  const rewrite = (server) => {
    server.middlewares.use((req, _res, next) => {
      req.url = req.url.replace(/^\/tagger\/?(?=\?|$)/, '/tagger.html')
      next()
    })
  }
  return { name: 'tagger-path', configureServer: rewrite, configurePreviewServer: rewrite }
}

const page = (name) => fileURLToPath(new URL(name, import.meta.url))

export default defineConfig({
  plugins: [taggerPath(), react()],
  build: {
    rollupOptions: { input: { main: page('index.html'), tagger: page('tagger.html') } },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
})
