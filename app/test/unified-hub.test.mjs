import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { freePort, hubHandler, unifiedRootOf } from '../src/unified-hub.mjs'
import { createTray } from '../src/tray.mjs'

test('unified hub serves the three visible panels and proxies 66AI Chat', async () => {
  const root = unifiedRootOf({})
  const chat = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<h1>mock chat</h1>') })
  await new Promise(done => chat.listen(0, '127.0.0.1', done))
  const chatPort = chat.address().port
  const server = createServer(hubHandler({ chatPort: () => chatPort, unifiedRoot: root, authState: () => ({}) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`

  try {
    const home = await (await fetch(base + '/')).text()
    assert.match(home, /66AI 三合一/)
    assert.match(home, /66AI Chat 对话/)
    assert.match(home, /Seedance 生视频/)
    assert.match(home, /电脑操作助手/)

    for (const [path, title] of [['/seedance', 'Seedance 生视频'], ['/computer', '电脑操作助手']]) {
      const page = await (await fetch(base + path)).text()
      assert.match(page, new RegExp(title))
      assert.match(page, /\/api\/(seedance|ocu)/)
    }

    const proxied = await (await fetch(base + '/chat/')).text()
    assert.match(proxied, /mock chat/)
    assert.equal((await fetch(base + '/missing')).status, 404)
  } finally {
    await new Promise(done => server.close(done))
    await new Promise(done => chat.close(done))
  }
})

test('hub API bridges report errors cleanly without credentials', async () => {
  const server = createServer(hubHandler({ chatPort: () => 1, unifiedRoot: unifiedRootOf({}), authState: () => ({}) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const seed = await (await fetch(base + '/api/seedance', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'submit', prompt: 'test' }),
    })).json()
    assert.equal(seed.ok, false)
    assert.match(seed.error, /API Key/)
    const ocu = await (await fetch(base + '/api/ocu', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'call', tool: 'list_apps' }),
    })).json()
    assert.equal(ocu.ok, false)
  } finally {
    await new Promise(done => server.close(done))
  }
})

test('tray menu includes the 66AI 三合一 submenu', () => {
  let template
  const mockTray = { setToolTip() {}, setContextMenu(value) { template = value }, on() {}, destroy() {} }
  createTray({
    Tray: function () { return mockTray },
    Menu: { buildFromTemplate: value => value },
    platform: 'win32', image: {}, tooltip: '66AI Bot',
    open: { label: '打开', run() {} }, quit: { label: '退出', run() {} },
    extra: () => [{ label: '66AI 三合一', submenu: [{ label: 'Seedance 生视频' }] }],
  })
  const hub = template.find(item => item.label === '66AI 三合一')
  assert.ok(hub)
  assert.equal(hub.submenu[0].label, 'Seedance 生视频')
})

test('freePort returns a usable loopback port', async () => {
  const port = await freePort()
  assert.ok(port > 0 && port < 65536)
})
