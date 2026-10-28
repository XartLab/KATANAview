// SPDX-License-Identifier: AGPL-3.0-only
// 起基准页的开发服务器，用 Chromium 跑一遍，打印对照表并把原始结果写到 results/。
// 用法：pnpm bench:candles [--series=candles,footprint,tpo] [--sizes=10000,100000] [--scenarios=zoom,live,pan] [--dprs=1,2]
//                          [--rounds=3] [--label=名字]
// 每个组合（图型 × 根数 × 设备像素比）每轮一个新页面，表里取各轮的中位数。端口用 CHART_BENCH_PORT 改（默认 5330）。
// 每个场景量三样：JS 时间（页面里量，动作同步部分加 rAF 回调）、帧间隔（相邻两次 rAF 的 timestamp 差）、
// CDP Performance.getMetrics 的 TaskDuration（主线程忙的总时间 ÷ 帧数；JS 时间漏掉的提交与合成里属于主线程的部分在这里）。
// 机器负载（uptime 的 1 分钟值）每个组合前后各记一次；负载高时数字不能比。
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => arg.slice(2).split('=')),
)
const kinds = (args.series ?? 'candles').split(',')
const sizes = (args.sizes ?? '10000,100000,1000000').split(',').map(Number)
const scenarios = (args.scenarios ?? 'pan,zoom,live').split(',')
const dprs = (args.dprs ?? '1').split(',').map(Number)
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
const taskMetrics = async (cdp) => {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const get = (name) => metrics.find((metric) => metric.name === name)?.value ?? 0
  return { task: get('TaskDuration'), script: get('ScriptDuration') }
}

try {
  await waitServer()
  const browser = await chromium.launch()
  const results = []
  for (let round = 0; round < rounds; round++) {
    for (const kind of kinds) {
      for (const dpr of dprs) {
        for (const size of sizes) {
          // 每个组合一个新页面：别让上一轮的内存和缓存留着
          const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dpr })
          const page = await context.newPage()
          page.on('pageerror', (error) => console.error('页面错误', error))
          const cdp = await context.newCDPSession(page)
          await cdp.send('Performance.enable')
          await page.goto(`http://127.0.0.1:${port}/`)
          const loadBefore = loadavg()[0]
          await page.evaluate(([size, kind]) => window.candlesBench.setup(size, kind), [size, kind])
          const rows = []
          for (const scenario of scenarios) {
            const interval = await page.evaluate(
              (scenario) => window.candlesBench.phase(scenario, 'interval'),
              scenario,
            )
            const before = await taskMetrics(cdp)
            const js = await page.evaluate((scenario) => window.candlesBench.phase(scenario, 'js'), scenario)
            const after = await taskMetrics(cdp)
            rows.push({
              size,
              scenario,
              js,
              interval,
              task: ((after.task - before.task) * 1000) / js.frames,
              script: ((after.script - before.script) * 1000) / js.frames,
            })
          }
          results.push({ round, kind, dpr, size, loadBefore, loadAfter: loadavg()[0], rows })
          await context.close()
        }
      }
    }
  }
  await browser.close()

  const table = []
  for (const kind of kinds) {
    for (const dpr of dprs) {
      for (const scenario of scenarios) {
        for (const size of sizes) {
          const runs = results.filter((r) => r.kind === kind && r.dpr === dpr && r.size === size)
          const rows = runs.flatMap((r) => r.rows.filter((row) => row.scenario === scenario))
          if (rows.length === 0) continue
          table.push({
            图型: kind,
            DPR: dpr,
            场景: scenario,
            根数: size,
            'JS p50 (ms)': +median(rows.map((r) => r.js.p50)).toFixed(2),
            'JS p95 (ms)': +median(rows.map((r) => r.js.p95)).toFixed(2),
            '掉帧(>16.7ms JS)': median(rows.map((r) => r.js.drops)),
            '帧间隔 p50 (ms)': +median(rows.map((r) => r.interval.p50)).toFixed(1),
            '帧间隔 p95 (ms)': +median(rows.map((r) => r.interval.p95)).toFixed(1),
            '>20ms 帧数': median(rows.map((r) => r.interval.over20)),
            'Task/帧 (ms)': +median(rows.map((r) => r.task)).toFixed(2),
            ...(rows[0].js.update === undefined
              ? {}
              : { 'update/帧 (ms)': +median(rows.map((r) => r.js.update)).toFixed(3) }),
            负载: +median(runs.flatMap((r) => [r.loadBefore, r.loadAfter])).toFixed(1),
          })
        }
      }
    }
  }
  console.table(table)
  // 同样的可见根数、数据从最小涨到最大：每帧耗时涨了几倍（JS p50 与 Task/帧）。
  const growth = []
  for (const kind of kinds)
    for (const dpr of dprs)
      for (const scenario of scenarios) {
        const at = (size) =>
          table.find((row) => row.图型 === kind && row.DPR === dpr && row.场景 === scenario && row.根数 === size)
        const small = at(sizes[0])
        const large = at(sizes[sizes.length - 1])
        if (small && large && small !== large)
          growth.push({
            图型: kind,
            DPR: dpr,
            场景: scenario,
            [`${sizes[0]}→${sizes[sizes.length - 1]} JS p50`]: +(large['JS p50 (ms)'] / small['JS p50 (ms)']).toFixed(
              2,
            ),
            'Task/帧': +(large['Task/帧 (ms)'] / small['Task/帧 (ms)']).toFixed(2),
            ...(small['update/帧 (ms)'] === undefined
              ? {}
              : { 'update/帧': +(large['update/帧 (ms)'] / small['update/帧 (ms)']).toFixed(2) }),
          })
      }
  if (growth.length) console.table(growth)
  mkdirSync(join(here, 'results'), { recursive: true })
  const file = join(here, 'results', `${new Date().toISOString().slice(0, 10)}-${label}.json`)
  writeFileSync(file, JSON.stringify({ rounds, kinds, dprs, sizes, scenarios, table, growth, results }, null, 2))
  console.log('原始结果：', file)
} finally {
  stop()
}
