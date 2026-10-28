// SPDX-License-Identifier: AGPL-3.0-only
// 起基准页的开发服务器，用 Chromium 跑一遍，打印对照表并把原始结果写到 results/。
// 用法：pnpm bench:candles [--sizes=10000,100000] [--scenarios=zoom,live] [--rounds=3] [--label=名字]
// 每个组合跑 rounds 轮（默认 3），表里取各轮 p50 的中位数。端口用 CHART_BENCH_PORT 改（默认 5330）。
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => arg.slice(2).split('=')),
)
const sizes = (args.sizes ?? '10000,100000,1000000').split(',').map(Number)
const scenarios = (args.scenarios ?? 'pan,zoom,live').split(',')
const rounds = Number(args.rounds ?? 3)
const label = args.label ?? 'run'
const port = Number(process.env.CHART_BENCH_PORT ?? 5330)
const here = import.meta.dirname

const server = spawn('pnpm', ['exec', 'vp', 'dev', '--config', join(here, 'vite.config.ts')], {
  cwd: join(here, '../..'),
  env: { ...process.env, CHART_BENCH_PORT: String(port) },
  stdio: 'ignore',
})
const stop = () => server.kill()
process.on('exit', stop)

async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return
    } catch {
      // 还没起来
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('基准页的服务起不来')
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

try {
  await waitServer()
  const browser = await chromium.launch()
  const results = []
  for (let round = 0; round < rounds; round++) {
    for (const size of sizes) {
      // 每个组合一个新页面：别让上一轮的内存和缓存留着
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
      page.on('pageerror', (error) => console.error('页面错误', error))
      await page.goto(`http://127.0.0.1:${port}/`)
      const [run] = await page.evaluate(
        ([size, scenarios]) => window.candlesBench.run({ sizes: [size], scenarios }),
        [size, scenarios],
      )
      results.push({ round, ...run })
      await page.close()
    }
  }
  await browser.close()

  const table = []
  for (const size of sizes) {
    for (const scenario of scenarios) {
      const rows = results.flatMap((r) => r.rows.filter((row) => row.size === size && row.scenario === scenario))
      if (rows.length === 0) continue
      table.push({
        场景: scenario,
        根数: size,
        'JS p50 (ms)': +median(rows.map((r) => r.js.p50)).toFixed(2),
        'JS p95 (ms)': +median(rows.map((r) => r.js.p95)).toFixed(2),
        '掉帧(>16.7ms JS)': median(rows.map((r) => r.js.drops)),
        '帧间隔 p50 (ms)': +median(rows.map((r) => r.interval.p50)).toFixed(1),
        '帧间隔 p95 (ms)': +median(rows.map((r) => r.interval.p95)).toFixed(1),
        '>20ms 帧数': median(rows.map((r) => r.interval.over20)),
      })
    }
  }
  console.table(table)
  mkdirSync(join(here, 'results'), { recursive: true })
  const file = join(here, 'results', `${new Date().toISOString().slice(0, 10)}-${label}.json`)
  writeFileSync(file, JSON.stringify({ rounds, sizes, scenarios, table, results }, null, 2))
  console.log('原始结果：', file)
} finally {
  stop()
}
