// SPDX-License-Identifier: AGPL-3.0-only
// 测试用的夹具运行器（#2059）：一个最小的 MCP 服务端（官方 SDK），经 stdio 说话。只给 runners/ 的测试用。
// 用法：node runner-fixture.mjs <pid 文件> [标签]：标签接在三个数据集编号与 tool 名后面（同一个扩展里装两个夹具运行器时编号不能重）；每个进程起来先把自己的 pid 追加一行进文件（测试靠它数起了几个进程、杀指定的进程）。
// 数据集：
//   test.quotes  参数 symbol（可选）、delayMs（可选）；返回两行。
//   test.slow    参数 steps、stepMs；每一步发一条进度通知，最后返回 steps 行。
//   test.env     返回这个进程的全部环境变量名（只给名字）。
import { appendFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

const [pidFile, tag = ''] = process.argv.slice(2)
if (pidFile) appendFileSync(pidFile, `${process.pid}\n`)

const AS_OF = 1_700_000_000_000
// serveStdio 每个连接从工厂取一个实例：现代客户端先 server/discover 探针、成功后正式连接是另一个实例，
// 老（2025-11-25）客户端直接 initialize；这里每次都新造一台、注册同一批工具，两个时代都答得上。
function makeServer() {
  const server = new McpServer({ name: 'runner-fixture', version: '1' }, { capabilities: { tools: {} } })

  const table = (fields, rows) => ({
    structuredContent: { asOf: AS_OF, availableAt: AS_OF + 1000, fields, rows },
    content: [{ type: 'text', text: 'table' }],
  })
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  const quoteFields = [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'price', label: 'Price', type: 'number', unit: 'CNY', role: 'value' },
  ]
  server.registerTool(
    `quotes${tag}`,
    {
      description: 'two quotes',
      inputSchema: { symbol: z.string().optional(), delayMs: z.number().optional() },
      _meta: { 'katana/dataset': { id: `test.quotes${tag}`, name: 'Test quotes', fields: quoteFields } },
    },
    async ({ symbol, delayMs }) => {
      if (delayMs) await sleep(delayMs)
      return table(quoteFields, [
        { symbol: symbol ?? 'AAA', price: 1.5 },
        { symbol: 'BBB', price: 2.5 },
      ])
    },
  )

  const slowFields = [{ name: 'step', label: 'Step', type: 'number', role: 'value' }]
  server.registerTool(
    `slow${tag}`,
    {
      description: 'a long job with progress',
      inputSchema: { steps: z.number(), stepMs: z.number() },
      _meta: { 'katana/dataset': { id: `test.slow${tag}`, name: 'Test slow', fields: slowFields } },
    },
    async ({ steps, stepMs }, ctx) => {
      const token = ctx.mcpReq._meta?.progressToken
      for (let step = 1; step <= steps; step += 1) {
        await sleep(stepMs)
        if (token !== undefined)
          await ctx.mcpReq.notify({
            method: 'notifications/progress',
            params: { progressToken: token, progress: step, total: steps, message: `step ${step}` },
          })
      }
      return table(
        slowFields,
        Array.from({ length: steps }, (_, index) => ({ step: index + 1 })),
      )
    },
  )

  const envFields = [{ name: 'name', label: 'Name', type: 'text', role: 'key' }]
  server.registerTool(
    `env${tag}`,
    {
      description: 'names of the environment variables of this process',
      inputSchema: {},
      _meta: { 'katana/dataset': { id: `test.env${tag}`, name: 'Test env', fields: envFields } },
    },
    async () =>
      table(
        envFields,
        Object.keys(process.env)
          .sort()
          .map((name) => ({ name })),
      ),
  )

  return server
}

serveStdio(makeServer)
