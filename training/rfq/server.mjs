// SPDX-License-Identifier: AGPL-3.0-only
// Development exercise only. No service credentials, private account configuration or exchange adapters.
import { createServer } from 'node:http'
import { register } from 'node:module'
import { mkdtemp, readFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
register('../../packages/service/src/dev/ts-resolve.mjs', import.meta.url)
const { openRfqDesk } = await import('../../packages/service/src/dev/rfq/store.ts')
const data = process.env.RFQ_DATA || (await mkdtemp(join(tmpdir(), 'katana-rfq-')))
const assets = process.env.RFQ_BUILD || fileURLToPath(new URL('dist/local', import.meta.url))
await mkdir(data, { recursive: true })
const desk = openRfqDesk(data, {
  checkpoint(point) {
    if (process.send && process.env.RFQ_CRASH_AT === point) {
      process.send({ point })
      // Parent terminates this process without a graceful close.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
    }
  },
})
const types = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  woff: 'font/woff',
  woff2: 'font/woff2',
}
let host
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  if (!host || req.headers.host !== host) return send(403, { error: 'Local training only' })
  if (req.method === 'GET') {
    const path = req.url === '/' ? 'index.html' : req.url.slice(1)
    if (path !== 'index.html' && !/^assets\/[\w.-]+\.(js|css|woff2?|svg)$/.test(path)) return send(404, {})
    try {
      const file = await readFile(join(assets, path))
      res.writeHead(200, { 'Content-Type': types[path.split('.').at(-1)] })
      res.end(file)
    } catch {
      send(404, {})
    }
    return
  }
  if (
    req.method !== 'POST' ||
    req.url !== '/__training/rfq' ||
    req.headers.origin !== 'http://' + host ||
    req.headers['content-type'] !== 'application/json'
  )
    return send(403, {})
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 8192) return send(413, {})
    }
    const action = JSON.parse(body)
    if (
      !action ||
      !['read', 'request', 'select', 'execute', 'refresh', 'cancel', 'reconcile', 'lock'].includes(action.type)
    )
      return send(400, { error: 'Unsupported training action' })
    send(200, await desk.dispatch(action))
  } catch (error) {
    send(409, { error: error.message })
  }
})
server.listen(0, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port
  if (process.send) process.send({ origin: 'http://' + host })
  else console.log('KatanaView RFQ · 本机隔离训练 http://' + host + '/\n模拟数据目录 ' + data)
})
function stop() {
  server.close(() => {
    desk.close()
    process.exit(0)
  })
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
process.once('disconnect', stop)
