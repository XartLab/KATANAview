// SPDX-License-Identifier: AGPL-3.0-only
// 起基准页的开发服务器，用 Chromium 跑一遍，打印对照表并把原始结果写到 results/。
// 用法：pnpm bench:candles [--series=candles,footprint,tpo,heatmap] [--sizes=10000,100000] [--scenarios=zoom,live,pan] [--dprs=1,2]
//                          [--rounds=3] [--label=名字]
// 消融（#1930）再加：
//   --arms=canvas2d,canvas2d-nodense,chartgpu,chartgpu-ohlc,fp:500x20:cache:text,heat-webgl,heat-webgpu,heat-chartgpu
//   --browser=playwright | gpu | sw-gl | sw-webgpu     （见下）  --heat-size=1600x900  --frames=300  --cap=秒（每个组合的上限）
// 每个组合（画法 × 根数 × 设备像素比）每轮一个全新的浏览器进程，表里取各轮的中位数。端口用 CHART_BENCH_PORT 改（默认 5330）。
// 每个场景先预热 60 帧不记数，再量三样：JS 时间（页面里量，动作同步部分加 rAF 回调）、帧间隔（相邻两次 rAF 的 timestamp 差）、
// CDP Performance.getMetrics 的 TaskDuration（主线程忙的总时间 ÷ 帧数；JS 时间漏掉的提交与合成里属于主线程的部分在这里）。
// GPU 画法（ChartGPU）另有「完成」：从动作开始到 queue.onSubmittedWorkDone，是 GPU 真画完的时间，rAF 看不到它。
// 机器负载（loadavg 的 1 分钟值；Windows 上 Node 恒为 0，仅在 Linux/macOS 有意义）每个组合前后各记一次。
//
// --browser：
//   playwright   Playwright 自带的 headless shell，软件渲染（2026-10-28 基准的跑法）
//   gpu          本机装的 Chrome（channel chrome），真显卡，WebGPU 与 WebGL 都走它
//   sw-gl        Chrome，--disable-gpu：WebGL 与 Canvas2D 光栅都走 SwiftShader，没有 WebGPU
//   sw-webgpu    Chrome，--use-webgpu-adapter=swiftshader：WebGPU 走软件，WebGL 与 Canvas2D 仍是真显卡
//                （实测 2026-11-14：WebGL 与 WebGPU 的软件后端在 Chrome 157 里不能同时开，一开 WebGPU 适配器就是 null）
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
const SERIES_ARMS = { candles: 'canvas2d', footprint: 'engine-footprint', tpo: 'engine-tpo', heatmap: 'heat-webgl' }
const armNames = args.arms
  ? args.arms.split(',')
  : (args.series ?? 'candles').split(',').map((name) => SERIES_ARMS[name] ?? name)
const sizes = (args.sizes ?? '10000,100000,1000000').split(',').map(Number)
const scenarios = (args.scenarios ?? 'pan,zoom,live').split(',')
const dprs = (args.dprs ?? '1').split(',').map(Number)
const rounds = Number(args.rounds ?? 3)
const interleave = args.interleave !== 'false'
const label = args.label ?? 'run'
const browserName = args.browser ?? 'playwright'
const capMs = Number(args.cap ?? 900) * 1000
const port = Number(process.env.CHART_BENCH_PORT ?? 5330)
const here = import.meta.dirname
const [heatWidth, heatHeight] = (args['heat-size'] ?? '800x450').split('x').map(Number)

/**
 * 一个画法 = 页面里的 kind + 消融开关 opts。only：只量这几个场景（消融某个因素时别的场景看不出差别）；
 * fixedSize：足迹这类「根数就是配置」的画法自带，不随 --sizes 变；frames：每场景帧数。
 */
function armOf(name) {
  const fp = /^fp:(\d+)x(\d+):(cache|nocache):(text|notext)$/.exec(name)
  if (fp)
    return {
      kind: 'fp-draw',
      fixedSize: Number(fp[1]),
      opts: { rows: Number(fp[2]), cache: fp[3] === 'cache', text: fp[4] === 'text' },
    }
  const heat = { width: heatWidth, height: heatHeight, ...(args.frames ? { frames: Number(args.frames) } : {}) }
  const table = {
    canvas2d: { kind: 'candles', opts: { dense: true } },
    'canvas2d-nodense': { kind: 'candles', opts: { dense: false }, only: ['zoom'] },
    chartgpu: { kind: 'chartgpu-candles', opts: { sampling: 'none' } },
    'chartgpu-ohlc': { kind: 'chartgpu-candles', opts: { sampling: 'ohlc' } },
    'engine-footprint': { kind: 'footprint', opts: {} },
    'engine-tpo': { kind: 'tpo', opts: {} },
    'heat-webgl': { kind: 'heatmap', opts: { backend: 'webgl', ...heat } },
    'heat-webgpu': { kind: 'heatmap', opts: { backend: 'webgpu', ...heat } },
    'heat-chartgpu': { kind: 'chartgpu-heatmap', opts: heat },
  }
  if (!table[name]) throw new Error(`没有这个画法：${name}`)
  return table[name]
}
const arms = armNames.map((name) => {
  const arm = armOf(name)
  // --frames：所有画法每个场景的帧数（软件渲染的 ChartGPU 一步几百毫秒到几秒，300 帧跑不完）。
  return { name, ...arm, opts: { ...arm.opts, ...(args.frames ? { frames: Number(args.frames) } : {}) } }
})

const LAUNCH = {
  playwright: () => chromium.launch(),
  gpu: () => chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] }),
  'sw-gl': () => chromium.launch({ channel: 'chrome', args: ['--disable-gpu', '--enable-unsafe-swiftshader'] }),
  'sw-webgpu': () =>
    chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] }),
}
if (!LAUNCH[browserName]) throw new Error(`没有这个 --browser：${browserName}`)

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
  const get = (name) => metrics.find((metric) => metric.name === name)?.value ?? 0
  return { task: get('TaskDuration'), script: get('ScriptDuration') }
}
const withCap = (promise, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`超过上限 ${capMs / 1000} s：${what}`)), capMs)),
  ])

/** 一个组合一轮：全新浏览器进程、新页面。出错（含超时）记下来，不中断别的组合。 */
async function runCell(arm, dpr, size, round) {
  const browser = await LAUNCH[browserName]()
  const record = { round, arm: arm.name, dpr, size, loadBefore: loadavg()[0], rows: [] }
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dpr })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('页面错误', String(error).slice(0, 300)))
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    await page.goto(`http://127.0.0.1:${port}/`)
    const began = Date.now()
    await withCap(
      page.evaluate(([size, kind, opts]) => window.candlesBench.setup(size, kind, opts), [size, arm.kind, arm.opts]),
      `setup ${arm.name} ${size}`,
    )
    record.setupMs = Date.now() - began
    record.env = await page.evaluate(() => window.candlesBench.env())
    for (const scenario of scenarios.filter((name) => !arm.only || arm.only.includes(name))) {
      await withCap(
        page.evaluate((scenario) => window.candlesBench.phase(scenario, 'warm'), scenario),
        `warm ${scenario}`,
      )
      const interval = await withCap(
        page.evaluate((scenario) => window.candlesBench.phase(scenario, 'interval'), scenario),
        `interval ${scenario}`,
      )
      const before = await taskMetrics(cdp)
      const js = await withCap(
        page.evaluate((scenario) => window.candlesBench.phase(scenario, 'js'), scenario),
        `js ${scenario}`,
      )
      const after = await taskMetrics(cdp)
      record.rows.push({
        scenario,
        js,
        interval,
        task: ((after.task - before.task) * 1000) / js.frames,
        script: ((after.script - before.script) * 1000) / js.frames,
      })
    }
  } catch (error) {
    record.error = String(error.message ?? error).slice(0, 400)
    console.error(`[${arm.name} dpr${dpr} ${size} 轮${round}]`, record.error)
  } finally {
    record.loadAfter = loadavg()[0]
    await browser.close().catch(() => {})
  }
  return record
}

try {
  await waitServer()
  const results = []
  for (let round = 0; round < rounds; round++) {
    // 遵循 benchmark-checklist Q5：奇数轮反转臂顺序，消除冷热机顺序漂移。
    const roundArms = interleave && round % 2 === 1 ? [...arms].reverse() : arms
    for (const arm of roundArms) {
      for (const dpr of dprs) {
        for (const size of arm.fixedSize ? [arm.fixedSize] : sizes) {
          const record = await runCell(arm, dpr, size, round)
          results.push(record)
          const first = record.rows[0]
          console.log(
            `轮${round} ${arm.name} dpr${dpr} ${size}`,
            record.error ? `出错：${record.error}` : `${first?.scenario} JS p50 ${first?.js.p50.toFixed(2)} ms`,
          )
        }
      }
    }
  }

  const table = []
  for (const arm of arms) {
    for (const dpr of dprs) {
      for (const scenario of scenarios) {
        for (const size of arm.fixedSize ? [arm.fixedSize] : sizes) {
          const runs = results.filter((r) => r.arm === arm.name && r.dpr === dpr && r.size === size)
          const rows = runs.flatMap((r) => r.rows.filter((row) => row.scenario === scenario))
          if (rows.length === 0) continue
          const gpu = rows.every((r) => r.js.done)
          table.push({
            画法: arm.name,
            DPR: dpr,
            场景: scenario,
            根数: size,
            有效轮数: rows.length,
            'JS p50 (ms)': +median(rows.map((r) => r.js.p50)).toFixed(2),
            'JS p95 (ms)': +median(rows.map((r) => r.js.p95)).toFixed(2),
            'JS max (ms)': +Math.max(...rows.map((r) => r.js.max)).toFixed(2),
            '掉帧(>16.7ms JS)': median(rows.map((r) => r.js.drops)),
            ...(gpu
              ? {
                  '完成 p50 (ms)': +median(rows.map((r) => r.js.done.p50)).toFixed(2),
                  '完成 p95 (ms)': +median(rows.map((r) => r.js.done.p95)).toFixed(2),
                  '完成>16.7ms': median(rows.map((r) => r.js.done.drops)),
                }
              : {}),
            '帧间隔 p50 (ms)': +median(rows.map((r) => r.interval.p50)).toFixed(1),
            '帧间隔 p95 (ms)': +median(rows.map((r) => r.interval.p95)).toFixed(1),
            '>20ms 帧数': median(rows.map((r) => r.interval.over20)),
            'Task/帧 (ms)': +median(rows.map((r) => r.task)).toFixed(2),
            ...(rows[0].js.update === undefined
              ? {}
              : { 'update/帧 (ms)': +median(rows.map((r) => r.js.update)).toFixed(3) }),
          })
        }
      }
    }
  }
  console.table(table)
  // 同样的可见根数、数据从最小涨到最大：每帧耗时涨了几倍（JS p50 与 Task/帧）。
  const growth = []
  for (const arm of arms)
    if (!arm.fixedSize)
      for (const dpr of dprs)
        for (const scenario of scenarios) {
          const at = (size) =>
            table.find((row) => row.画法 === arm.name && row.DPR === dpr && row.场景 === scenario && row.根数 === size)
          const small = at(sizes[0])
          const large = at(sizes[sizes.length - 1])
          if (small && large && small !== large)
            growth.push({
              画法: arm.name,
              DPR: dpr,
              场景: scenario,
              [`${sizes[0]}→${sizes[sizes.length - 1]} JS p50`]: +(large['JS p50 (ms)'] / small['JS p50 (ms)']).toFixed(
                2,
              ),
              'Task/帧': +(large['Task/帧 (ms)'] / small['Task/帧 (ms)']).toFixed(2),
            })
        }
  if (growth.length) console.table(growth)
  mkdirSync(join(here, 'results'), { recursive: true })
  const file = join(here, 'results', `${new Date().toISOString().slice(0, 10)}-${label}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      { browser: browserName, rounds, arms: armNames, dprs, sizes, scenarios, table, growth, results },
      null,
      2,
    ),
  )
  console.log('原始结果：', file)
} finally {
  stop()
  // 开发服务器的子进程可能还挂着事件循环，量完就退出。
  setTimeout(() => process.exit(process.exitCode ?? 0), 1000)
}
