// SPDX-License-Identifier: AGPL-3.0-only
// 多面板工作区基准（#1409）：整个应用连本机服务的模拟行情，工作区里开 1、4、12 个图表面板同时刷新实时行情，量主线程。
// 用法：pnpm bench:workspace [--panels=1,4,12,12fp] [--dprs=1,2] [--seconds=60] [--warmup=6] [--rounds=1] [--label=名字] [--profile]
//   --panels   面板数；`12fp` 是 12 个面板里 4 个是足迹图。
//   --profile-only 只录 profile，不跑指标轮次。
//   --shot=目录 量完以后给每档截一张图，核对布局与可见根数。
//   --profile  每档另跑一轮录 CPU profile（CDP Profiler，1 ms 采样），按函数自耗时排序；profile 的轮次不进指标表（采样本身有开销）。
//   --calls    每档另跑一轮数函数被调了几次（CDP 精确覆盖率 callCount，每秒几次）；覆盖率会拖慢执行，只看次数，不看这一轮的耗时。
//   --trace    每档另跑一轮录 Chrome 时间线（devtools.timeline），按事件类型算主线程每秒花几毫秒（样式重算、布局、绘制、GC，以及脚本里同步触发的布局）；
//              CPU profile 里的 (program) 就是这些没有 JS 的原生时间。
//   --profile-only 同时跳过指标轮次，--profile、--calls 可以一起开（各自一轮）。
//   BENCH_NODE_ENV=production 让开发服务器用 React 的生产版（作数的数字都要开）；不开就是开发版，只能拿来对照。
// 端口：BENCH_PORT 起连续三个——本机服务 +1、应用开发服务器 +2（+0 留着不用，跟 e2e 的 E2E_PORT 约定对齐）。被占就换一组。
// 起的进程各占一个进程组，结束时只杀自己起的。结果写到 scripts/bench/results/<日期>-<名字>.json。
// 量法（照 #1411、#1412、#1414）：
//   帧间隔：页面里一个常驻 rAF 循环，相邻两次回调的 timestamp 差（常驻循环保证每个垂直同步都有一帧，量的是主线程被占后帧被拖多晚）；
//   long-animation-frame：PerformanceObserver，超过 50 ms 的条数；
//   TaskDuration / ScriptDuration：CDP Performance.getMetrics 的差 ÷ 秒数，主线程忙的秒数 / 秒；
//   取结果不用 waitForFunction 的 rAF 轮询（会被 #1412 说的 rAF 包装计成挂起的帧），只在开头、结尾各 evaluate 一次。
// 只量主线程：画图 Worker（盘口、磁带这类面板）与服务进程各有自己的线程，不在 TaskDuration 里；图表面板画在主线程。
// 负载：每次跑之前等 uptime 的 1 分钟值 ≤ BENCH_MAX_LOAD（默认 2），前后各记一次；高于 2 时数字不要跟别的比。
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from 'node:net'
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
const scenarios = (args.panels ?? '1,4,12,12fp').split(',').map((token) => {
  const fp = token.endsWith('fp')
  return { token, count: Number(token.replace('fp', '')), footprint: fp ? 4 : 0 }
})
const dprs = (args.dprs ?? '1,2').split(',').map(Number)
const seconds = Number(args.seconds ?? 60)
const warmup = Number(args.warmup ?? 6)
const rounds = Number(args.rounds ?? 1)
const label = args.label ?? 'run'
const profile = args.profile === 'true'
const calls = args.calls === 'true'
const trace = args.trace === 'true'
const base = Number(process.env.BENCH_PORT ?? 5440)
const servicePort = base + 1
const appPort = base + 2
const maxLoad = Number(process.env.BENCH_MAX_LOAD ?? 2)
const root = join(import.meta.dirname, '../..')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 24 小时都开的模拟品种只有四个（SIM1 到 SIM4）；模拟 A 股只在交易时段里有实时柱，基准不能依赖几点钟跑，所以 12 个面板循环用这四个。
const SYMBOLS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
// showRange 摆的分钟数：1 分钟周期一分钟一根，摆 145 分钟时画面里数得出约 200 根（摆 200 分钟实测会多出约三成，两头留边）。
const RANGE_MINUTES = 145
const VISIBLE_BARS = 200

const portBusy = (port) =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })
for (const port of [servicePort, appPort])
  if (await portBusy(port)) throw new Error(`端口 ${port} 被占了，换一个 BENCH_PORT（要连续三个空闲）`)

const scratch = mkdtempSync(join(tmpdir(), 'katana-bench-ws-'))
const handoff = join(scratch, 'service.json')
const children = []
const serviceLog = join(scratch, 'service.log')
const start = (command, argv, env, out = 'ignore') => {
  const child = spawn(command, argv, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', out, out],
    detached: true,
  })
  children.push(child)
  return child
}
const stop = () => {
  for (const child of children) {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      // 已经退出了
    }
  }
}
process.on('exit', stop)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))

start(
  'pnpm',
  ['dev:service'],
  {
    KATANA_SERVICE_PORT: String(servicePort),
    KATANA_SERVICE_ORIGINS: `http://127.0.0.1:${appPort}`,
    KATANA_SERVICE_HANDOFF: handoff,
    KATANA_BINANCE: 'off',
    KATANA_ASHARE: 'off',
    KATANA_ALPACA: 'off',
    KATANA_MACRO: 'off',
  },
  openSync(serviceLog, 'a'),
)
// BENCH_NODE_ENV=production：开发服务器用 React 的生产版与生产的 JSX（开发版每个元素都带校验与组件栈，profile 里会盖过真正的开销）。
// 源码仍是未打包、未压缩的模块，所以仍不等于打包产物；打包产物连不上本机服务（见 testing.md），量不了。
start('pnpm', ['exec', 'vp', 'dev', '--host', '127.0.0.1', '--port', String(appPort), '--strictPort'], {
  KATANA_SERVICE_HANDOFF: handoff,
  ...(process.env.BENCH_NODE_ENV ? { NODE_ENV: process.env.BENCH_NODE_ENV } : {}),
})
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${appPort}/__katana/service`)).ok) break
  } catch {
    // 还没起来
  }
  if (i > 150) throw new Error('应用与本机服务起不来')
  await sleep(400)
}

/** 面板铺成 cols 列的网格，每个分割按剩下几份定比例，格子等大。 */
function grid(ids, cols) {
  const cells = ids.map((spec) => ({ panels: [spec] }))
  const split = (items, kind) =>
    items.length === 1
      ? items[0]
      : { split: kind, ratio: 1 / items.length, children: [items[0], split(items.slice(1), kind)] }
  const rows = []
  for (let i = 0; i < cells.length; i += cols) rows.push(split(cells.slice(i, i + cols), 'row'))
  return split(rows, 'column')
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** 页面里的采集器：常驻 rAF 循环 + long-animation-frame。 */
function installCollector() {
  const state = { frames: [], loaf: [], running: false, last: 0 }
  const tick = (now) => {
    if (!state.running) return
    if (state.last) state.frames.push(now - state.last)
    state.last = now
    requestAnimationFrame(tick)
  }
  try {
    new PerformanceObserver((list) => {
      if (state.running) for (const entry of list.getEntries()) state.loaf.push(entry.duration)
    }).observe({ type: 'long-animation-frame', buffered: false })
  } catch {
    // 浏览器不支持：loaf 留空，结果里标出来
    state.noLoaf = true
  }
  // 链路断开时服务给的关闭码与原因（服务慢消费者的背压、心跳都会关连接，码不同）。
  const closes = []
  const NativeWebSocket = window.WebSocket
  window.WebSocket = class extends NativeWebSocket {
    constructor(...args) {
      super(...args)
      this.addEventListener('close', (event) =>
        closes.push({ code: event.code, reason: event.reason, at: performance.now() }),
      )
    }
  }
  window.__bench = {
    closes,
    begin() {
      Object.assign(state, { frames: [], loaf: [], running: true, last: 0 })
      requestAnimationFrame(tick)
    },
    end() {
      state.running = false
      return { frames: state.frames, loaf: state.loaf, noLoaf: Boolean(state.noLoaf) }
    },
  }
}

const cdpMetrics = async (cdp) => {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const get = (name) => metrics.find((metric) => metric.name === name)?.value ?? 0
  return { task: get('TaskDuration'), script: get('ScriptDuration'), heap: get('JSHeapUsedSize') }
}

async function waitLoad() {
  for (let i = 0; i < 90 && loadavg()[0] > maxLoad; i++) await sleep(5000)
  if (loadavg()[0] > maxLoad) console.warn(`负载 ${loadavg()[0].toFixed(2)} 一直高于 ${maxLoad}，数字不能比`)
}

/** 总耗时（含子调用）按函数合并，同一个函数在调用链上重复出现只算最外层那次（递归不重复计）。 */
function totalTimes(cpu) {
  const byId = new Map(cpu.nodes.map((node) => [node.id, node]))
  const self = new Map()
  cpu.samples.forEach((id, index) => self.set(id, (self.get(id) ?? 0) + (cpu.timeDeltas[index] ?? 0)))
  const keyOf = ({ callFrame }) =>
    `${callFrame.functionName || '(anonymous)'}\t${callFrame.url.replace(/^https?:\/\/[^/]+/, '')}\t${callFrame.lineNumber + 1}`
  const out = new Map()
  const walk = (node, active) => {
    const key = keyOf(node)
    const outer = !active.has(key)
    if (outer) active.add(key)
    let total = (self.get(node.id) ?? 0) / 1000
    for (const child of node.children ?? []) total += walk(byId.get(child), active)
    if (outer) {
      active.delete(key)
      out.set(key, (out.get(key) ?? 0) + total)
    }
    return total
  }
  walk(cpu.nodes[0], new Set())
  return out
}

/** 精确覆盖率的次数换成跟 profile 同样的 key（函数名 + 文件 + 转换后行号）。 */
async function callCounts(cdp, coverage) {
  await cdp.send('Debugger.enable')
  const out = new Map()
  const snippets = new Map()
  for (const script of coverage) {
    const url = script.url.replace(/^https?:\/\/[^/]+/, '')
    if (!url) continue
    const wanted = script.functions.filter((fn) => fn.ranges[0].count >= 20)
    if (!wanted.length) continue
    const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId: script.scriptId })
    for (const fn of wanted) {
      const line = scriptSource.slice(0, fn.ranges[0].startOffset).split('\n').length
      const key = `${fn.functionName || '(anonymous)'}\t${url}\t${line}`
      out.set(key, (out.get(key) ?? 0) + fn.ranges[0].count)
      // 转换后的行号跟源码行号对不上（类型、导入被剥掉），留一段转换后的源码好认。
      if (/^\/(src|packages)\//.test(url))
        snippets.set(key, scriptSource.slice(fn.ranges[0].startOffset).split('\n')[0].trim().slice(0, 100))
    }
  }
  return { counts: out, snippets }
}

/**
 * 时间线事件按名字算主线程自耗时（扣掉子事件）；样式重算与布局若落在脚本调用里面（祖先里有 FunctionCall / EvaluateScript / 定时器 / 回调），
 * 另记为「同步触发」：脚本读了 offsetWidth 之类，浏览器被迫立刻算。
 */
function traceSummary(buffer, seconds) {
  const { traceEvents } = JSON.parse(buffer.toString())
  const mainThreads = new Set(
    traceEvents
      .filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
      .map((e) => `${e.pid}:${e.tid}`),
  )
  const events = traceEvents
    .filter((e) => e.ph === 'X' && mainThreads.has(`${e.pid}:${e.tid}`))
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur)
  const self = new Map()
  const forced = new Map()
  const SCRIPT = new Set([
    'FunctionCall',
    'EvaluateScript',
    'v8.callFunction',
    'TimerFire',
    'FireAnimationFrame',
    'V8.Execute',
  ])
  const stack = []
  const add = (map, name, us) => map.set(name, (map.get(name) ?? 0) + us)
  for (const event of events) {
    while (stack.length && stack[stack.length - 1].end <= event.ts) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.child += event.dur
    const node = {
      name: event.name,
      end: event.ts + event.dur,
      child: 0,
      inScript: Boolean(parent?.inScript) || SCRIPT.has(event.name),
    }
    stack.push(node)
    event.node = node
  }
  for (const event of events) {
    const own = event.dur - event.node.child
    add(self, event.name, own)
    if (event.node.inScript && (event.name === 'Layout' || event.name === 'UpdateLayoutTree'))
      add(forced, event.name, own)
  }
  const perSecond = (map) =>
    Object.fromEntries(
      [...map]
        .filter(([, us]) => us / 1000 / seconds >= 0.5)
        .sort((a, b) => b[1] - a[1])
        .map(([name, us]) => [name, +(us / 1000 / seconds).toFixed(1)]),
    )
  return { selfMsPerSecond: perSecond(self), forcedMsPerSecond: perSecond(forced) }
}

/** 自耗时按函数合并：key 是 函数名 + 文件 + 行号（开发服务器里的转换后行号）。 */
function selfTimes(cpu) {
  const byId = new Map(cpu.nodes.map((node) => [node.id, node]))
  const micros = new Map()
  cpu.samples.forEach((id, index) => micros.set(id, (micros.get(id) ?? 0) + (cpu.timeDeltas[index] ?? 0)))
  const out = new Map()
  for (const [id, us] of micros) {
    const { callFrame } = byId.get(id)
    const key = `${callFrame.functionName || '(anonymous)'}\t${callFrame.url.replace(/^https?:\/\/[^/]+/, '')}\t${callFrame.lineNumber + 1}`
    out.set(key, (out.get(key) ?? 0) + us / 1000)
  }
  return out
}

async function run(browser, scenario, dpr, withProfile, withCalls = false, withTrace = false) {
  await waitLoad()
  const loadBefore = loadavg()[0]
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dpr })
  await context.addInitScript(installCollector)
  await context.addInitScript(() => {
    localStorage.setItem(
      'katana.console.prefs.v1',
      JSON.stringify({
        agentPermissions: {
          version: 1,
          agents: {
            'script:bench': {
              name: 'bench',
              kind: 'script',
              levels: { panels: 'allow', watch: 'allow' },
              scope: 'all',
              createdAt: 1,
            },
          },
        },
      }),
    )
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  await page.goto(`http://127.0.0.1:${appPort}/`)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await page.getByText('已连接本机服务').waitFor()

  // 面板一律经 window.katana（和界面共用 controller.panelAction），不另开旁路。
  const specs = Array.from({ length: scenario.count }, (_, index) => ({
    kind: 'chart',
    symbol: SYMBOLS[index % SYMBOLS.length],
  }))
  const cols = scenario.count === 1 ? 1 : scenario.count === 4 ? 2 : 4
  const opened = await page.evaluate(
    async ({ specs, layout, footprint, visible }) => {
      const katana = window.katana.connect({ kind: 'script', name: 'bench' })
      const made = katana.setWorkspace({ layout })
      if (!made.ok) return { error: made }
      const failures = []
      const check = (result, what) =>
        result.ok === true && result.status === undefined ? 0 : failures.push([what, result])
      made.ids.forEach((id, index) => {
        check(katana.exec(id, { type: 'set', key: 'barType', value: 'time' }), 'barType')
        check(katana.exec(id, { type: 'set', key: 'timeframe', value: 'M1' }), 'timeframe')
        if (index < footprint)
          check(katana.exec(id, { type: 'set', key: 'chartType', value: 'footprint' }), 'footprint')
      })
      // 等数据到，再把每张图摆到最近 visible 分钟（1 分钟周期 = visible 根）。
      await new Promise((resolve) => setTimeout(resolve, 4000))
      const now = Date.now()
      made.ids.forEach((id, index) =>
        check(
          katana.exec(id, { type: 'showRange', symbol: specs[index].symbol, from: now - visible * 60_000, to: now }),
          'showRange',
        ),
      )
      return { ids: made.ids, failures }
    },
    {
      specs,
      layout: grid(specs, cols),
      footprint: scenario.footprint,
      visible: RANGE_MINUTES,
    },
  )
  if (opened.error || opened.failures.length) throw new Error(`开面板失败：${JSON.stringify(opened)}`)
  await sleep(warmup * 1000)

  const panelText = () =>
    page.evaluate(() => [...document.querySelectorAll('.kc-panel')].map((panel) => panel.textContent ?? ''))
  const textBefore = await panelText()
  // 页面结构：节点数、画布数、各自带合成层提示（will-change / transform 非默认）的元素数，解释合成层级的原生开销随面板数怎么长。
  const dom = await page.evaluate(() => {
    const all = [...document.querySelectorAll('*')]
    const style = (el) => getComputedStyle(el)
    return {
      nodes: all.length,
      canvases: document.querySelectorAll('canvas').length,
      willChange: all.filter((el) => style(el).willChange !== 'auto').length,
      transformed: all.filter((el) => style(el).transform !== 'none').length,
    }
  })
  if (withProfile) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
    await cdp.send('Profiler.start')
  }
  if (withCalls) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
  }
  if (withTrace) await browser.startTracing(page, { categories: ['devtools.timeline'] })
  const before = await cdpMetrics(cdp)
  await page.evaluate(() => window.__bench.begin())
  const t0 = Date.now()
  let heapPeak = before.heap
  // 行情链路断了（页面主线程被占满，心跳超时）就不是在量「实时刷新」：每 5 秒看一次顶栏的连接状态，记下断开的时刻。
  const linkUp = () =>
    page
      .getByText('已连接本机服务')
      .isVisible({ timeout: 20_000 })
      .catch(() => false)
  let droppedAt = null
  let linkText = ''
  while (Date.now() - t0 < seconds * 1000) {
    await sleep(Math.min(5000, seconds * 1000 - (Date.now() - t0)))
    heapPeak = Math.max(heapPeak, (await cdpMetrics(cdp)).heap)
    if (droppedAt === null && !(await linkUp())) {
      droppedAt = (Date.now() - t0) / 1000
      linkText = await page.evaluate(() => /本机服务[^\n]*/.exec(document.body.innerText)?.[0] ?? '')
    }
  }
  const elapsed = (Date.now() - t0) / 1000
  const collected = await page.evaluate(() => window.__bench.end())
  const after = await cdpMetrics(cdp)
  const linkUpAtEnd = await linkUp()
  const textAfter = await panelText()
  const wsCloses = await page.evaluate(() => window.__bench.closes)
  const cpu = withProfile ? (await cdp.send('Profiler.stop')).profile : null
  const traced = withTrace ? traceSummary(await browser.stopTracing(), elapsed) : null
  const coverage = withCalls ? (await cdp.send('Profiler.takePreciseCoverage')).result : null
  const callTable = coverage ? await callCounts(cdp, coverage) : null
  const panelsText = textBefore.length
  const changed = textAfter.filter((text, index) => text !== textBefore[index]).length
  const loadAfter = loadavg()[0]
  if (args.shot) await page.screenshot({ path: join(args.shot, `${scenario.token}-dpr${dpr}.png`), timeout: 180_000 })
  await context.close()

  const frames = [...collected.frames].sort((a, b) => a - b)
  return {
    scenario: scenario.token,
    dpr,
    seconds: elapsed,
    loadBefore,
    loadAfter,
    errors: errors.slice(0, 5),
    dom,
    frames: frames.length,
    p50: percentile(frames, 0.5),
    p95: percentile(frames, 0.95),
    max: frames[frames.length - 1],
    over20: frames.filter((value) => value > 20).length,
    loaf50: collected.loaf.filter((value) => value > 50).length,
    loafMax: Math.max(0, ...collected.loaf),
    loafSupported: !collected.noLoaf,
    taskPerSecond: (after.task - before.task) / elapsed,
    scriptPerSecond: (after.script - before.script) / elapsed,
    heapStartMB: before.heap / 2 ** 20,
    heapEndMB: after.heap / 2 ** 20,
    heapPeakMB: heapPeak / 2 ** 20,
    panelsText,
    panelsChanged: changed,
    linkDroppedAt: droppedAt,
    linkText,
    linkUpAtEnd,
    wsCloses,
    ...(cpu
      ? {
          profile: Object.fromEntries(selfTimes(cpu)),
          profileTotal: Object.fromEntries(totalTimes(cpu)),
          profileMs: (cpu.endTime - cpu.startTime) / 1000,
        }
      : {}),
    ...(traced ? { trace: traced } : {}),
    ...(callTable
      ? { calls: Object.fromEntries(callTable.counts), snippets: Object.fromEntries(callTable.snippets) }
      : {}),
  }
}

const results = []
const profiles = []
const callRuns = []
const traceRuns = []
try {
  const browser = await chromium.launch()
  for (let round = 0; round < (args['profile-only'] ? 0 : rounds); round++)
    for (const dpr of dprs)
      for (const scenario of scenarios) {
        const result = await run(browser, scenario, dpr, false)
        results.push({ round, ...result })
        console.log(
          `${scenario.token} 面板 dpr${dpr} 第${round + 1}轮：p50 ${result.p50.toFixed(1)} p95 ${result.p95.toFixed(1)} >20ms ${result.over20}/${result.frames} loaf>50 ${result.loaf50} task ${result.taskPerSecond.toFixed(2)}/s 变化的面板 ${result.panelsChanged}/${result.panelsText} 链路断开于 ${result.linkDroppedAt ?? '没断'}（结束时${result.linkUpAtEnd ? '已重连' : '仍断着'}） 负载 ${result.loadBefore.toFixed(2)}→${result.loadAfter.toFixed(2)}${result.errors.length ? ' 错误 ' + result.errors.join('|') : ''}`,
        )
      }
  if (profile)
    for (const dpr of dprs)
      for (const scenario of scenarios) {
        const result = await run(browser, scenario, dpr, true)
        profiles.push(result)
        console.log(
          `profile ${scenario.token} dpr${dpr}：${result.profileMs.toFixed(0)} ms，负载 ${result.loadBefore.toFixed(2)}→${result.loadAfter.toFixed(2)}`,
        )
      }
  if (calls)
    for (const dpr of dprs)
      for (const scenario of scenarios) {
        const result = await run(browser, scenario, dpr, false, true)
        callRuns.push(result)
        console.log(
          `calls ${scenario.token} dpr${dpr}：负载 ${result.loadBefore.toFixed(2)}→${result.loadAfter.toFixed(2)}`,
        )
      }
  if (trace)
    for (const dpr of dprs)
      for (const scenario of scenarios) {
        const result = await run(browser, scenario, dpr, false, false, true)
        traceRuns.push(result)
        console.log(
          `trace ${scenario.token} dpr${dpr}：${JSON.stringify(result.trace.selfMsPerSecond)} 同步触发 ${JSON.stringify(result.trace.forcedMsPerSecond)}`,
        )
      }
  await browser.close()

  const table = []
  for (const dpr of dprs)
    for (const scenario of scenarios) {
      const runs = results.filter((r) => r.scenario === scenario.token && r.dpr === dpr)
      if (!runs.length) continue
      const at = (key) => median(runs.map((r) => r[key]))
      table.push({
        面板: scenario.token,
        DPR: dpr,
        '帧 p50': +at('p50').toFixed(1),
        '帧 p95': +at('p95').toFixed(1),
        '>20ms 帧': at('over20'),
        帧数: at('frames'),
        'LoAF>50': at('loaf50'),
        'Task s/s': +at('taskPerSecond').toFixed(2),
        'Script s/s': +at('scriptPerSecond').toFixed(2),
        '堆 末/峰 MB': `${at('heapEndMB').toFixed(0)}/${at('heapPeakMB').toFixed(0)}`,
        变化面板: `${at('panelsChanged')}/${at('panelsText')}`,
        断链: runs.filter((r) => r.linkDroppedAt !== null).length + '/' + runs.length,
        负载: +median(runs.flatMap((r) => [r.loadBefore, r.loadAfter])).toFixed(2),
      })
    }
  console.table(table)

  // profile：每档按自耗时（ms/秒）排序，再对照 1、4、12 面板下同一个函数各是多少。
  if (profiles.length) {
    for (const dpr of dprs) {
      const at = (token) => profiles.find((p) => p.scenario === token && p.dpr === dpr)
      const keys = new Set()
      for (const p of profiles.filter((p) => p.dpr === dpr)) for (const key of Object.keys(p.profile)) keys.add(key)
      const rows = [...keys].map((key) => {
        const row = { 函数: key }
        for (const s of scenarios) {
          const p = at(s.token)
          row[`${s.token} ms/s`] = p ? +((p.profile[key] ?? 0) / p.seconds).toFixed(1) : 0
        }
        return row
      })
      const big = scenarios[scenarios.length - 1].token
      const growth = (row) => row[`${big} ms/s`] - (row[`${scenarios[0].token} ms/s`] ?? 0)
      console.log(`\nprofile DPR ${dpr}：自耗时（ms/秒）涨得最快的函数`)
      console.table(
        rows
          .filter((row) => !row.函数.startsWith('('))
          .sort((a, b) => growth(b) - growth(a))
          .slice(0, 25),
      )
    }
  }

  const dir = join(import.meta.dirname, 'results')
  mkdirSync(dir, { recursive: true })
  const slim = (p) => {
    if (!p.profile) return p
    const top = Object.entries(p.profile)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300)
    const topTotal = Object.entries(p.profileTotal)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 400)
    return { ...p, profile: Object.fromEntries(top), profileTotal: Object.fromEntries(topTotal) }
  }
  const slimCalls = (r) => ({
    ...r,
    calls: Object.fromEntries(
      Object.entries(r.calls)
        .sort((a, b) => b[1] - a[1])
        .filter(([key], index) => index < 600 || key in r.snippets),
    ),
  })
  const file = join(dir, `${new Date().toISOString().slice(0, 10)}-${label}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      {
        args,
        visibleBars: VISIBLE_BARS,
        symbols: SYMBOLS,
        results,
        profiles: profiles.map(slim),
        callRuns: callRuns.map(slimCalls),
        traceRuns,
        table,
      },
      null,
      1,
    ),
  )
  console.log(`结果写到 ${file}\n本机服务的日志：${serviceLog}`)
} finally {
  stop()
}
