// SPDX-License-Identifier: AGPL-3.0-only
import { ARMS, DEFAULT_ARMS, type Arm } from './arms'
import { wallClock, type Samples } from './protocol'
import { APPEND_MS, PanelData, STAGE, layout } from './workload'

// 渲染基准的跑法：每种画法 × 每种面板数 × 主线程忙不忙，先预热再连续量。记三样：
// - 每帧画图的 CPU 时间（所有面板加起来，在画图的那个线程上量）；
// - 帧间隔：相邻两帧实际画完的间隔（位图贴回的算贴上去的间隔）。不用 rAF 给的时间戳：主线程忙时帧晚了，时间戳照样均匀；
// - 输入延迟：每 4ms 来一个「输入」（模拟鼠标事件，随时到），从它该到的时刻到用上它的那一帧画完（贴回的算到贴上去）。
//   输入总要经过主线程：主线程忙时它也得等，跟真的鼠标事件一样；Worker 画法里主线程一拿到就转给 Worker。
// 用法见图表包 docs/architecture/gpu-spike.md。

const WARMUP_MS = 1000
const MEASURE_MS = 5000
const PANEL_COUNTS = [1, 4, 12]
/** 「主线程忙」：每 100ms 空转 30ms，模拟 React 重渲染、解析历史这类卡顿。 */
const JANK_EVERY_MS = 100
const JANK_MS = 30
/** 模拟输入多久来一个。 */
const INPUT_EVERY_MS = 4

function busy() {
  const end = performance.now() + JANK_MS
  while (performance.now() < end) {
    // 空转，占着主线程。
  }
}

type Result = {
  arm: string
  label: string
  panels: number
  jank: boolean
  thread: string
  backend: string
  frames: number
  fps: number
  cpuP50: number
  cpuP95: number
  frameP50: number
  frameP95: number
  latencyP50: number
  latencyP95: number
  note?: string
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const stage = $<HTMLDivElement>('#stage')
const status = $<HTMLParagraphElement>('#status')
const table = $<HTMLTableSectionElement>('#results tbody')
const output = $<HTMLPreElement>('#json')
const results: Result[] = []

const quantile = (values: number[], q: number) => {
  if (!values.length) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}
const ms = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : '—')
const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))

async function environment() {
  const gpu = (
    navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: Record<string, string> } | null> } }
  ).gpu
  const adapter = gpu ? await gpu.requestAdapter().catch(() => null) : null
  const info = adapter?.info
    ? `${adapter.info.vendor ?? ''} ${adapter.info.architecture ?? ''} ${adapter.info.description ?? ''}`.trim()
    : ''
  return {
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    stage: `${STAGE.width}×${STAGE.height}`,
    webgpu: gpu ? (adapter ? `可用 ${info}` : '有接口、没有适配器') : '没有',
  }
}

/** 窗口被挡住或最小化时浏览器停掉 requestAnimationFrame（au-5090 上实测停了 20 秒），这时量的不算。 */
const visible = () => document.visibilityState === 'visible'
/** 两帧之间隔这么久，就当中途被打断了，这一格重量。 */
const STALL_MS = 500

async function untilVisible() {
  while (!visible()) {
    status.textContent = '页面在后台（窗口被挡住或最小化），浏览器停了动画；切回来就接着量。'
    await new Promise((resolve) => document.addEventListener('visibilitychange', resolve, { once: true }))
  }
}

async function measure(arm: Arm, count: number, jank: boolean): Promise<Result> {
  for (;;) {
    await untilVisible()
    status.textContent = `在量：${arm.label} × ${count} 个面板${jank ? '，主线程忙' : ''}…`
    const result = await measureOnce(arm, count, jank)
    if (result) return result
  }
}

/** 中途被打断（页面到了后台、或卡了一下）就返回 null，由上面重来。 */
const failed = (
  base: Omit<
    Result,
    | 'backend'
    | 'thread'
    | 'frames'
    | 'fps'
    | 'cpuP50'
    | 'cpuP95'
    | 'frameP50'
    | 'frameP95'
    | 'latencyP50'
    | 'latencyP95'
  >,
  note: string,
): Result => ({
  ...base,
  thread: '—',
  backend: '—',
  frames: 0,
  fps: NaN,
  cpuP50: NaN,
  cpuP95: NaN,
  frameP50: NaN,
  frameP95: NaN,
  latencyP50: NaN,
  latencyP95: NaN,
  note,
})

async function measureOnce(arm: Arm, count: number, jank: boolean): Promise<Result | null> {
  const panels = Array.from({ length: count }, (_, index) => new PanelData(0x5eed + index))
  const rects = layout(count)
  const base = { arm: arm.id, label: arm.label, panels: count, jank }
  let run
  try {
    run = await arm.setup(stage, panels, rects, false)
  } catch (error) {
    return failed(base, `出错：${error instanceof Error ? error.message : String(error)}`)
  }
  if (typeof run === 'string') return failed(base, run)

  const local: Samples = { cpu: [], frames: [], latency: [] }
  let samples = local
  const jankTimer = jank ? setInterval(busy, JANK_EVERY_MS) : 0
  /** 主线程画法：到了、还没画进帧里的输入的时间。 */
  let pending: number[] = []
  // 输入按「该到的时刻」记，不按定时器真正跑起来的时刻：主线程卡住时，真的鼠标事件也带着原来的时间戳排队等着。
  let due = wallClock()
  const inputTimer = setInterval(() => {
    const now = wallClock()
    for (; due <= now; due += INPUT_EVERY_MS) {
      if (run.input) run.input(due)
      else pending.push(due)
    }
  }, INPUT_EVERY_MS)
  let start = await nextFrame()
  let last = start
  let lastEnd = performance.now()
  let appendedAt = start
  let measuring = false
  try {
    for (;;) {
      const now = await nextFrame()
      // 预热里第一帧要编译着色器，会很慢，不算打断；量的时候才查。
      if (!visible() || (measuring && now - last > STALL_MS)) return null
      if (!measuring && now - start >= WARMUP_MS) {
        measuring = true
        start = now
        run.measure?.()
      }
      const begin = performance.now()
      // Worker 画法的数据在 Worker 里追加，主线程这边只发输入。
      if (run.thread === 'main') {
        while (now - appendedAt >= APPEND_MS) {
          appendedAt += APPEND_MS
          panels.forEach((panel, index) => {
            const { slot, moved } = panel.append()
            run.appended(index, slot, moved)
          })
        }
      }
      const used = pending
      pending = []
      run.render(now)
      const end = performance.now()
      if (measuring && run.thread === 'main') {
        local.cpu.push(end - begin)
        local.frames.push(end - lastEnd)
        const done = wallClock()
        for (const at of used) local.latency.push(done - at)
      }
      last = now
      lastEnd = end
      if (measuring && now - start >= MEASURE_MS) break
    }
    if (run.collect) samples = await run.collect()
  } finally {
    clearInterval(jankTimer)
    clearInterval(inputTimer)
    await run.dispose()
  }
  const elapsed = (last - start) / 1000
  return {
    ...base,
    thread: run.thread === 'main' ? '主线程' : 'Worker',
    backend: run.backend,
    frames: samples.frames.length,
    fps: samples.frames.length / elapsed,
    cpuP50: quantile(samples.cpu, 0.5),
    cpuP95: quantile(samples.cpu, 0.95),
    frameP50: quantile(samples.frames, 0.5),
    frameP95: quantile(samples.frames, 0.95),
    latencyP50: quantile(samples.latency, 0.5),
    latencyP95: quantile(samples.latency, 0.95),
  }
}

function show(result: Result) {
  const row = document.createElement('tr')
  const cells = [
    result.label,
    String(result.panels),
    result.jank ? '忙' : '—',
    result.thread,
    result.backend,
    ms(result.cpuP50),
    ms(result.cpuP95),
    ms(result.frameP50),
    ms(result.frameP95),
    ms(result.latencyP50),
    ms(result.latencyP95),
    Number.isFinite(result.fps) ? result.fps.toFixed(1) : '—',
    result.note ?? '',
  ]
  for (const text of cells) {
    const cell = document.createElement('td')
    cell.textContent = text
    row.append(cell)
  }
  table.append(row)
}

async function runAll(arms: readonly Arm[], counts: readonly number[], janks: readonly boolean[]) {
  const env = await environment()
  results.length = 0
  table.replaceChildren()
  for (const arm of arms) {
    for (const count of counts) {
      for (const jank of janks) {
        const result = await measure(arm, count, jank)
        results.push(result)
        show(result)
      }
    }
  }
  output.textContent = JSON.stringify(
    {
      environment: env,
      warmupMs: WARMUP_MS,
      measureMs: MEASURE_MS,
      jank: { everyMs: JANK_EVERY_MS, busyMs: JANK_MS },
      results,
    },
    null,
    2,
  )
  status.textContent = '量完了。'
}

/** 只画一帧、不追加、不收起：用来对比几种画法画出来的是不是同一张图（?still&arms=…&panels=…）。 */
async function still(arm: Arm, count: number) {
  stage.replaceChildren()
  const panels = Array.from({ length: count }, (_, index) => new PanelData(0x5eed + index))
  const run = await arm.setup(stage, panels, layout(count), true)
  if (typeof run === 'string') {
    status.textContent = run
    return
  }
  // Worker 画法在搭好时已经画了那一帧（time = 750）；主线程画法在这里画。
  run.render(750)
  status.textContent = `画了一帧：${arm.label}（${run.backend}）`
}

$<HTMLButtonElement>('#run').addEventListener('click', async (event) => {
  const button = event.currentTarget as HTMLButtonElement
  button.disabled = true
  try {
    // 开发时可以用 ?arms=canvas2d,webgl-shared&panels=1,4&jank=1 只量一部分（jank=0 只量不忙，jank=1 只量忙）。
    const params = new URLSearchParams(location.search)
    const armIds = params.get('arms')?.split(',') ?? DEFAULT_ARMS
    const counts = params.get('panels')?.split(',').map(Number) ?? PANEL_COUNTS
    const janks = params.has('jank') ? [params.get('jank') === '1'] : [false, true]
    const arms = ARMS.filter((arm) => armIds.includes(arm.id))
    if (params.has('still')) await still(arms[0], counts[0])
    else await runAll(arms, counts, janks)
  } finally {
    button.disabled = false
  }
})

$<HTMLButtonElement>('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output.textContent ?? '')
    status.textContent = '结果已复制。'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(output)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
    status.textContent = '复制不了，已选中结果，按 Ctrl+C。'
  }
})

void environment().then((env) => {
  $<HTMLParagraphElement>('#env').textContent =
    `WebGPU：${env.webgpu} · 设备像素比 ${env.devicePixelRatio} · 舞台 ${env.stage}`
})
