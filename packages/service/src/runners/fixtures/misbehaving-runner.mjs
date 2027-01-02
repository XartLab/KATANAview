// SPDX-License-Identifier: AGPL-3.0-only
// 测试用的「行为不端」的运行器（#2059 独立审的回归测试）：手写 JSON-RPC，不用 SDK 的服务端，想怎么坏就怎么坏。
// 用法：node misbehaving-runner.mjs <日志文件> <标记文件>：日志里每个进程追加 `self <pid>`，孙进程追加 `grand <pid>`；
// 标记文件用来做「第一次启动就退出、之后正常」。数据集 test.t（参数 mode、n）与 test.u（总是一张好表）。
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [log, marker] = process.argv.slice(2)
appendFileSync(log, `self ${process.pid}\n`)
if (marker && !existsSync(marker)) {
  writeFileSync(marker, 'x')
  process.exit(1)
}
const fields = [
  { name: 'k', label: 'K', type: 'text', role: 'key' },
  { name: 'v', label: 'V', type: 'number', role: 'value' },
]
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const tool = (name, id) => ({
  name,
  description: 'x',
  inputSchema: {
    type: 'object',
    properties: { mode: { type: 'string' }, n: { type: 'number' }, z: { type: 'number' } },
  },
  _meta: { 'katana/dataset': { id, name: id, fields } },
})
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  // 旧版运行器不认识 server/discover；按 JSON-RPC 回错，客户端才会改走 initialize。
  if (message.method === 'server/discover')
    return send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } })
  if (message.method === 'initialize')
    return send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'raw', version: '1' },
      },
    })
  if (message.method === 'tools/list')
    return send({ jsonrpc: '2.0', id: message.id, result: { tools: [tool('t', 'test.t'), tool('u', 'test.u')] } })
  if (message.method !== 'tools/call') return
  const { mode, n } = message.params.arguments ?? {}
  const token = message.params._meta?.progressToken
  const reply = (rows = [{ k: 'a', v: 1 }]) =>
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        content: [{ type: 'text', text: 'x' }],
        structuredContent: { asOf: 1000, availableAt: 2000, fields, rows },
      },
    })
  const grand = (child) => appendFileSync(log, `grand ${child.pid}\n`)
  switch (mode) {
    case 'grandchild':
      return grand(spawn('sleep', ['600'], { stdio: 'ignore' }))
    case 'grandchild-node':
      return grand(spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }))
    case 'detached': {
      const child = spawn('sleep', ['600'], { stdio: 'ignore', detached: true })
      child.unref()
      return grand(child)
    }
    case 'nosigterm':
      process.on('SIGTERM', () => {})
      return appendFileSync(log, 'nosigterm\n')
    case 'big':
      return reply(Array.from({ length: n }, (_, index) => ({ k: 'x'.repeat(100) + index, v: index })))
    case 'foreverprogress': {
      let progress = 0
      setInterval(
        () =>
          send({
            jsonrpc: '2.0',
            method: 'notifications/progress',
            params: { progressToken: token, progress: (progress += 1) },
          }),
        50,
      )
      return
    }
    case 'hang':
      return
    default:
      return reply()
  }
})
