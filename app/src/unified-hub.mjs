// The visible "66AI 三合一" hub: one window with three working panels — 66AI Chat,
// Seedance media generation and Open Computer Use — backed by `resources/unified`.
// The chat front end runs on a loopback port; this module serves the hub, the two
// lightweight control panels and the API bridges to the bundled Seedance / ocu clients.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const ASSETS = join(here, '..', 'assets', 'unified-hub')

export function unifiedRootOf(env = process.env) {
  if (env.AIBOT_UNIFIED_DIR && existsSync(env.AIBOT_UNIFIED_DIR)) return env.AIBOT_UNIFIED_DIR
  if (env.AIBOT_RUNTIME_DIR) {
    const packaged = join(env.AIBOT_RUNTIME_DIR, 'unified')
    if (existsSync(packaged)) return packaged
  }
  return join(here, '..', '..', 'unified')
}

export async function freePort() {
  const server = createTcpServer()
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done) })
  const { port } = server.address()
  await new Promise(done => server.close(done))
  return port
}

async function waitForHttp(url, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (res.status < 500) return true
    } catch { /* the child is still booting */ }
    await new Promise(done => setTimeout(done, 300))
  }
  return false
}

function send(res, status, body, contentType = 'application/json;charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req) {
  return new Promise((done, reject) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
      raw += chunk
      if (raw.length > 2 * 1024 * 1024) reject(new Error('请求体过大'))
    })
    req.on('end', () => {
      try { done(raw ? JSON.parse(raw) : {}) } catch { reject(new Error('请求不是合法 JSON')) }
    })
    req.on('error', reject)
  })
}

function taskIdOf(data = {}) {
  return String(data.task_id ?? data.taskId ?? data.id ?? data.data?.task_id ?? data.data?.taskId ?? data.data?.id ?? '')
}

function proxyChat(req, res, chatPort) {
  const path = req.url.replace(/^\/chat(?=\/|$)/, '') || '/'
  const upstream = httpRequest({
    hostname: '127.0.0.1', port: chatPort, path, method: req.method,
    headers: { ...req.headers, host: `127.0.0.1:${chatPort}`, 'accept-encoding': 'identity' },
  }, (upstreamRes) => {
    const headers = { ...upstreamRes.headers }
    if (typeof headers.location === 'string') headers.location = '/chat' + headers.location
    res.writeHead(upstreamRes.statusCode || 502, headers)
    upstreamRes.pipe(res)
  })
  upstream.on('error', () => send(res, 502, JSON.stringify({ ok: false, error: '66AI Chat 服务未就绪' })))
  req.pipe(upstream)
}

/**
 * Build the hub's HTTP handler. Exposed for tests; the server itself binds loopback only.
 * @param {{ chatPort: () => number, unifiedRoot: string, authState: () => any }} ctx
 */
export function hubHandler({ chatPort, unifiedRoot, authState }) {
  const pages = {
    '/': ['hub.html', 'text/html;charset=utf-8'],
    '/seedance': ['seedance.html', 'text/html;charset=utf-8'],
    '/computer': ['computer.html', 'text/html;charset=utf-8'],
  }
  return async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (url.pathname.startsWith('/chat')) return proxyChat(req, res, chatPort())
    const page = pages[url.pathname]
    if (page && req.method === 'GET') {
      try { return send(res, 200, readFileSync(join(ASSETS, page[0]), 'utf8'), page[1]) }
      catch { return send(res, 500, JSON.stringify({ ok: false, error: '面板资源缺失' })) }
    }
    if (url.pathname === '/api/seedance' && req.method === 'POST') {
      try {
        const body = await readBody(req)
        const mod = await import(pathToFileURL(join(unifiedRoot, 'seedance', 'client.mjs')).href)
        const opts = { apiKey: String(body.apiKey || authState()?.relayKey || process.env.AI66_API_KEY || '') }
        let data
        if (body.action === 'usage') data = await mod.usage(opts)
        else if (body.action === 'wait') data = await mod.waitTask(body.kind || 'video', String(body.taskId || ''), opts)
        else if (body.action === 'get') {
          const getter = body.kind === 'animation' ? mod.getAnimation : body.kind === 'image' ? mod.getImageStatus : mod.getVideo
          data = await getter(String(body.taskId || ''), opts)
        } else {
          const kind = ['video', 'animation', 'image'].includes(body.kind) ? body.kind : 'video'
          const submit = kind === 'animation' ? mod.submitAnimation : kind === 'image' ? mod.submitImage : mod.submitVideo
          data = await submit({ prompt: String(body.prompt || ''), quality: body.quality, orientation: body.orientation, size: body.size, ...opts })
        }
        return send(res, 200, JSON.stringify({ ok: true, ...(data && typeof data === 'object' ? data : { data }), taskId: taskIdOf(data) || undefined }))
      } catch (error) {
        return send(res, 200, JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      }
    }
    if (url.pathname === '/api/ocu' && req.method === 'POST') {
      try {
        const body = await readBody(req)
        const mod = await import(pathToFileURL(join(unifiedRoot, 'computer-use', 'client.mjs')).href)
        let data
        if (body.action === 'detect') data = { cli: 'available', tools: mod.TOOLS, apps: await mod.listApps() }
        else if (body.action === 'listApps') data = await mod.listApps()
        else data = await mod.call(String(body.tool || ''), body.args && typeof body.args === 'object' ? body.args : {})
        return send(res, 200, JSON.stringify({ ok: true, data }))
      } catch (error) {
        return send(res, 200, JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      }
    }
    return send(res, 404, JSON.stringify({ ok: false, error: 'Not Found' }))
  }
}

/**
 * @param {{ BrowserWindow: any, iconFile?: string, unifiedRoot?: string, authState?: () => any, dataDir?: string }} options
 */
export function createUnifiedHub({ BrowserWindow, iconFile, unifiedRoot = unifiedRootOf(), authState = () => ({}), dataDir }) {
  let win
  let starting
  let chatChild
  let hubServer
  let chatPort = 0
  let hubPort = 0

  async function ensureStarted() {
    if (hubServer !== undefined) return hubPort
    if (starting !== undefined) return starting
    starting = (async () => {
      chatPort = await freePort()
      hubPort = await freePort()
      const chatServer = join(unifiedRoot, '66ai-chat', 'server.js')
      if (!existsSync(chatServer)) throw new Error('缺少 66AI Chat 服务：' + chatServer)
      chatChild = spawn(process.execPath, [chatServer], {
        env: {
          ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(chatPort), HOST: '127.0.0.1',
          ...(dataDir ? { DATA_DIR: dataDir } : {}),
        },
        stdio: 'ignore', windowsHide: true,
      })
      if (!(await waitForHttp(`http://127.0.0.1:${chatPort}/`))) throw new Error('66AI Chat 服务启动超时')
      hubServer = createHttpServer(hubHandler({ chatPort: () => chatPort, unifiedRoot, authState }))
      await new Promise((done, reject) => { hubServer.once('error', reject); hubServer.listen(hubPort, '127.0.0.1', done) })
      return hubPort
    })().catch(error => { starting = undefined; throw error })
    return starting
  }

  async function open(tab = 'chat') {
    const port = await ensureStarted()
    if (win !== undefined && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      if (tab) void win.webContents.executeJavaScript(`window.showTab && window.showTab(${JSON.stringify(tab)})`).catch(() => {})
      return win
    }
    win = new BrowserWindow({
      width: 1120, height: 780, minWidth: 820, minHeight: 560,
      title: '66AI 三合一', ...(iconFile ? { icon: iconFile } : {}),
      autoHideMenuBar: true, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false, webviewTag: false },
    })
    win.once('ready-to-show', () => win.show())
    win.on('closed', () => { win = undefined })
    await win.loadURL(`http://127.0.0.1:${port}/?tab=${encodeURIComponent(tab)}`)
    return win
  }

  function dispose() {
    if (win !== undefined && !win.isDestroyed()) win.destroy()
    win = undefined
    if (hubServer !== undefined) { try { hubServer.close() } catch { /* already closed */ } hubServer = undefined }
    if (chatChild !== undefined && chatChild.exitCode === null) { try { chatChild.kill() } catch { /* already gone */ } chatChild = undefined }
    starting = undefined
  }

  return { open, dispose, port: () => hubPort, chatPort: () => chatPort }
}
