// SPDX-License-Identifier: AGPL-3.0-only
// 起基准页的开发服务器，用本机装的 Chrome（真显卡）跑一遍，打印对照表并把原始结果写到 results/。
// 用法：pnpm bench:footprint-gpu [--arms=canvas2d,gl,webgpu] [--cases=500x20,2000x40] [--scenarios=pan,zoom,live] [--dprs=1,1.75]
//                               [--rounds=5] [--frames=300] [--frames-canvas2d=60] [--label=名字] [--cap=秒]
//                               [--from=上次的结果.json --start-round=3]   补跑：并入上次没出错的轮
//       pnpm bench:footprint-gpu --legibility [--dprs=1.75]      字清不清：三种画法画同一帧，写并排图与边缘锐度（只用来审，不进基线）
// 每个组合（画法 × 场景规模 × 设备像素比）每轮一个全新的浏览器进程，每个场景先预热再量，表里取各轮的中位数。
// 量三样：JS 时间（页面里量，动作同步部分加 rAF 回调）、帧间隔（相邻两次 rAF 的 timestamp 差）、
// CDP Performance.getMetrics 的 TaskDuration（主线程忙的总时间 ÷ 帧数）；GPU 画法另有「完成」= 动作开始到 GPU 命令执行完。
// 端口用 CHART_BENCH_PORT 改（默认 5331）。顺序固定（轮 > 画法 > dpr > 规模），不随机。
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => {
      const [key, value] = arg.slice(2).split('=')
      return [key, value ?? 'true']
    }),
)
const armNames = (args.arms ?? 'canvas2d,gl,webgpu').split(',')
const cases = (args.cases ?? '500x20,2000x40').split(',').map((name) => {
  const [bars, rows] = name.split('x').map(Number)
  return { name, bars, rows }
})
const scenarios = (args.scenarios ?? 'pan,zoom,live').split(',')
const dprs = (args.dprs ?? '1,1.75').split(',').map(Number)
const rounds = Number(args.rounds ?? 5)
const interleave = args.interleave !== 'false'
const label = args.label ?? 'run'
const capMs = Number(args.cap ?? 900) * 1000
const port = Number(process.env.CHART_BENCH_PORT ?? 5331)
const here = import.meta.dirname
const framesFor = (arm) =>
  Number(arm === 'canvas2d' && args['frames-canvas2d'] ? args['frames-canvas2d'] : (args.frames ?? 300))

const server = spawn('pnpm', ['exec', 'vp', 'dev', '--config', join(here, 'vite.config.ts')], {
  cwd: join(here, '../..'),
  env: { ...process.env, CHART_BENCH_PORT: String(port) },
  stdio: 'ignore',
  shell: process.platform === 'win32',
})
const stop = () => {
  if (process.platform === 'win32' && server.pid)
    spawn('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' })
  else server.kill()
}
process.on('exit', stop)

async function waitServer() {
  for (let i = 0; i < 150; i++) {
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
  return metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? 0
}
const withCap = (promise, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`超过上限 ${capMs / 1000} s：${what}`)), capMs)),
  ])
// 真显卡：本机装的 Chrome，WebGPU 与 WebGL 都走它（同 #1930 的 --browser=gpu）。
const launch = () => chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })

async function runCell(arm, dpr, kase, round) {
  const browser = await launch()
  const record = { round, arm, dpr, case: kase.name, rows: [] }
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dpr })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('页面错误', String(error).slice(0, 300)))
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    await page.goto(`http://127.0.0.1:${port}/`)
    const frames = framesFor(arm)
    await withCap(
      page.evaluate(
        ([name, options]) => window.fpBench.setup(name, options),
        [arm, { bars: kase.bars, rows: kase.rows, frames }],
      ),
      `setup ${arm} ${kase.name}`,
    )
    record.env = await page.evaluate(() => window.fpBench.env())
    for (const scenario of scenarios) {
      await withCap(
        page.evaluate((s) => window.fpBench.phase(s, 'warm'), scenario),
        `warm ${scenario}`,
      )
      const interval = await withCap(
        page.evaluate((s) => window.fpBench.phase(s, 'interval'), scenario),
        `interval ${scenario}`,
      )
      const before = await taskMetrics(cdp)
      const js = await withCap(
        page.evaluate((s) => window.fpBench.phase(s, 'js'), scenario),
        `js ${scenario}`,
      )
      const after = await taskMetrics(cdp)
      record.rows.push({ scenario, js, interval, task: ((after - before) * 1000) / js.frames })
    }
  } catch (error) {
    record.error = String(error.message ?? error).slice(0, 400)
    console.error(`[${arm} dpr${dpr} ${kase.name} 轮${round}]`, record.error)
  } finally {
    await browser.close().catch(() => {})
  }
  return record
}

async function legibility() {
  mkdirSync(join(here, 'results'), { recursive: true })
  const out = []
  for (const dpr of dprs) {
    const browser = await launch()
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dpr })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('页面错误', String(error).slice(0, 300)))
    await page.goto(`http://127.0.0.1:${port}/`)
    // 间距 80、30 行：取靠右的两根柱、十几行（CSS 像素），数字都在里面。
    const result = await page.evaluate((rect) => window.fpBench.legibility(rect), { x: 1360, y: 300, w: 160, h: 90 })
    const png = join(here, 'results', `${new Date().toISOString().slice(0, 10)}-${label}-dpr${dpr}.png`)
    writeFileSync(png, Buffer.from(result.png.split(',')[1], 'base64'))
    console.log(`dpr ${dpr}`, JSON.stringify(result.metrics), png)
    out.push({ dpr, region: result.region, metrics: result.metrics, png })
    await browser.close()
  }
  const file = join(here, 'results', `${new Date().toISOString().slice(0, 10)}-${label}-legibility.json`)
  writeFileSync(file, JSON.stringify(out, null, 2))
}

try {
  await waitServer()
  if (args.legibility) {
    await legibility()
  } else {
    // --from=某次的结果.json：把它里面没出错的轮并进来（中途服务被杀、补跑几轮时用），新跑的轮从 --start-round 起编号。
    const results = args.from ? JSON.parse(readFileSync(args.from, 'utf8')).results.filter((r) => !r.error) : []
    const startRound = Number(args['start-round'] ?? 0)
    for (let round = startRound; round < startRound + rounds; round++) {
      // 遵循 benchmark-checklist Q5：奇数轮反转臂顺序，对冲热节流与后台抖动偏差。
      const roundArms = interleave && round % 2 === 1 ? [...armNames].reverse() : armNames
      for (const arm of roundArms)
        for (const dpr of dprs)
          for (const kase of cases) {
            const record = await runCell(arm, dpr, kase, round)
            results.push(record)
            const first = record.rows[0]
            console.log(
              `轮${round} ${arm} dpr${dpr} ${kase.name}`,
              record.error
                ? `出错：${record.error}`
                : `${first?.scenario} JS p50 ${first?.js.p50.toFixed(2)} ms (max ${first?.js.max.toFixed(2)} ms)`,
            )
          }
    }
    const table = []
    for (const scenario of scenarios)
      for (const dpr of dprs)
        for (const kase of cases)
          for (const arm of armNames) {
            const rows = results
              .filter((r) => r.arm === arm && r.dpr === dpr && r.case === kase.name)
              .flatMap((r) => r.rows.filter((row) => row.scenario === scenario))
            if (rows.length === 0) continue
            const gpu = rows.every((r) => r.js.done)
            table.push({
              场景: scenario,
              DPR: dpr,
              规模: kase.name,
              画法: arm,
              有效轮数: rows.length,
              'JS p50': +median(rows.map((r) => r.js.p50)).toFixed(2),
              'JS p95': +median(rows.map((r) => r.js.p95)).toFixed(2),
              'JS max': +Math.max(...rows.map((r) => r.js.max)).toFixed(2),
              'JS>16.7': median(rows.map((r) => r.js.drops)),
              ...(gpu
                ? {
                    '完成 p50': +median(rows.map((r) => r.js.done.p50)).toFixed(2),
                    '完成 p95': +median(rows.map((r) => r.js.done.p95)).toFixed(2),
                    '完成>16.7': median(rows.map((r) => r.js.done.drops)),
                  }
                : {}),
              '帧间隔 p50': +median(rows.map((r) => r.interval.p50)).toFixed(1),
              '帧间隔 p95': +median(rows.map((r) => r.interval.p95)).toFixed(1),
              '帧间隔>20': median(rows.map((r) => r.interval.over20)),
              '帧数/轮': rows[0].js.frames,
              'Task/帧': +median(rows.map((r) => r.task)).toFixed(2),
            })
          }
    console.table(table)
    mkdirSync(join(here, 'results'), { recursive: true })
    const file = join(here, 'results', `${new Date().toISOString().slice(0, 10)}-${label}.json`)
    writeFileSync(file, JSON.stringify({ rounds, arms: armNames, dprs, cases, scenarios, table, results }, null, 2))
    console.log('原始结果：', file)
  }
} finally {
  stop()
  setTimeout(() => process.exit(process.exitCode ?? 0), 1000)
}
