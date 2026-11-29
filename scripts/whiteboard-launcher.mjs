import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { get } from 'node:http'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
let port = 4173
let statusOnly = false
let openBrowser = true

// Bound the local probe; never follow redirects to another origin.
function probe(url) {
  return new Promise(resolve => {
    let deadline
    const finish = value => { clearTimeout(deadline); resolve(value) }
    const request = get(url, { headers: { 'X-Whiteboard-Local': '1' } }, response => {
      let body = ''; let size = 0
      response.setEncoding('utf8')
      response.on('data', chunk => {
        size += Buffer.byteLength(chunk)
        if (size > 1024 * 1024) request.destroy(new Error('response-too-large'))
        else body += chunk
      })
      response.on('error', () => finish({ occupied: true }))
      response.on('end', () => finish({ occupied: true, body: response.statusCode === 200 ? body : undefined }))
    })
    deadline = setTimeout(() => request.destroy(new Error('timeout')), 2000)
    request.on('error', error => finish({ occupied: error.code !== 'ECONNREFUSED' }))
  })
}

function open(url) {
  if (!openBrowser) return
  if (process.platform !== 'win32') { console.log(`請在瀏覽器開啟：${url}`); return }
  // No shell interpolation; URL contains only our fixed loopback host and validated port.
  const browser = spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true })
  browser.on('error', error => console.error(`瀏覽器未能自動開啟，請手動開啟 ${url} (${error.message})`))
  browser.unref()
}

async function main() {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--status') statusOnly = true
    else if (args[i] === '--no-browser') openBrowser = false
    else if (args[i] === '--port' && /^\d+$/.test(args[i + 1] ?? '')) port = Number(args[++i])
    else throw new Error('INVALID_OPTIONS：只接受 --status、--no-browser、--port 數字。')
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('INVALID_OPTIONS：連接埠必須介於 1–65535。')
  const url = `http://127.0.0.1:${port}/`
  let index
  try { index = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8') }
  catch { throw new Error('BUILD_MISSING：找不到 dist/index.html。請先完成正式版建置，再重新開啟；不會自動安裝或編譯。') }
  const existing = await probe(url)
  if (existing.occupied) {
    if (existing.body?.trim() !== index.trim()) throw new Error(`PORT_CONFLICT：${port} 已被占用，或不是目前建置的白板。未停止或替換任何程序。請先查看原服務視窗。`)
    const storage = await probe(`${url}api/local-whiteboards/health`)
    if (storage.body !== '{"format":1}') throw new Error('SERVICE_OUTDATED：現有服務沒有共用儲存。請停止舊服務後再啟動；未替換任何程序。')
    console.log(`RUNNING：白板已運作，沒有重複啟動。${url}`)
    if (!statusOnly) open(url)
    return
  }
  if (statusOnly) { console.log(`STOPPED：白板尚未啟動。${url}`); return }
  let preview
  try { ({ preview } = await import('vite')) }
  catch { throw new Error('DEPENDENCY_MISSING：找不到可用的既有 Vite。請檢查專案環境；沒有安裝任何套件。') }
  let sharedStoragePlugin
  try { ({ sharedStoragePlugin } = await import('../.runtime/shared-build/sharedHttp.mjs')) }
  catch { throw new Error('BUILD_MISSING：缺少共用儲存服務建置，請先完成正式版建置。') }
  const server = await preview({ root, configFile: false, logLevel: 'error',
    plugins: [sharedStoragePlugin(fileURLToPath(new URL('../.runtime/shared-whiteboards/', import.meta.url)))],
    build: { outDir: 'dist' }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } })
  const ready = await probe(url)
  if (ready.body?.trim() !== index.trim()) {
    await new Promise(resolve => server.httpServer.close(resolve))
    throw new Error('START_FAILED：服務已啟動但首頁驗證失敗，已關閉本次服務。')
  }
  console.log(`STARTED：白板服務已啟動。${url}\n保留此視窗；按 Ctrl+C 停止本次服務。關閉瀏覽器不會停止服務。\n一般編輯不需 Codex；AI 協作需另行連接並授權。`)
  let closing = false
  const stop = () => {
    if (closing) return
    closing = true
    server.httpServer.close(() => { console.log('STOPPED：本次白板服務已停止。'); process.exit(0) })
    server.httpServer.closeAllConnections()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  open(url)
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
