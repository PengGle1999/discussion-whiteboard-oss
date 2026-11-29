import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { sharedStoragePlugin } from './services/shared/sharedHttp.mjs'

export default defineConfig({
  plugins: [react(), sharedStoragePlugin(new URL('./.runtime/shared-whiteboards/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))],
  server: {
    host: 'localhost',
    port: 4173,
    strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.runtime/**'] },
    // Windows watchers can lock fresh checkpoint directories during atomic rename.
    watch: { ignored: ['**/.runtime/**'] },
  },
  preview: { host: 'localhost', port: 4173, strictPort: true },
  test: {
    // Node-only service/rebuild tests use node:test and run separately.
    include: ['src/**/*.test.{ts,tsx}', 'services/**/*.test.ts', '*.test.ts'],
    // Native-canvas integration tests have short asynchronous UI deadlines.
    // Keep local/CI memory pressure bounded; callers can override explicitly.
    maxWorkers: 1,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    server: {
      deps: { inline: [/@excalidraw\/excalidraw/, /roughjs/] },
    },
  },
})
