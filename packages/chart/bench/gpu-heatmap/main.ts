import { ARMS, type Arm } from './arms'
import { APPEND_MS, PanelData, STAGE, layout } from './workload'

// GPU 技术验证的跑法：每种画法 × 每种面板数，先预热再连续量，记每帧画图的 CPU 时间（所有面板加起来）与实际帧间隔。
// 用法见图表包 docs/architecture/gpu-spike.md。

const WARMUP_MS = 1000
const MEASURE_MS = 5000
const PANEL_COUNTS = [1, 4, 12]

type Result = {
  arm: string
  label: string
  panels: number
  backend: string
  frames: number
  fps: number
  cpuP50: number
  cpuP95: number
  frameP50: number
  frameP95: number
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
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: Record<string, string> } | null> } }).gpu
  const adapter = gpu ? await gpu.requestAdapter().catch(() => null) : null
  const info = adapter?.info ? `${adapter.info.vendor ?? ''} ${adapter.info.architecture ?? ''} ${adapter.info.description ?? ''}`.trim() : ''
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

async function measure(arm: Arm, count: number): Promise<Result> {
  for (;;) {
    await untilVisible()
    status.textContent = `在量：${arm.label} × ${count} 个面板…`
    const result = await measureOnce(arm, count)
    if (result) return result
  }
}

/** 中途被打断（页面到了后台、或卡了一下）就返回 null，由上面重来。 */
async function measureOnce(arm: Arm, count: number): Promise<Result | null> {
  const panels = Array.from({ length: count }, (_, index) => new PanelData(0x5eed + index))
  const rects = layout(count)
  const base = { arm: arm.id, label: arm.label, panels: count }
  let run
  try {
    run = await arm.setup(stage, panels, rects)
  } catch (error) {
    return { ...base, backend: '—', frames: 0, fps: NaN, cpuP50: NaN, cpuP95: NaN, frameP50: NaN, frameP95: NaN, note: `出错：${error instanceof Error ? error.message : String(error)}` }
  }
  if (typeof run === 'string') return { ...base, backend: '—', frames: 0, fps: NaN, cpuP50: NaN, cpuP95: NaN, frameP50: NaN, frameP95: NaN, note: run }

  const cpu: number[] = []
  const frames: number[] = []
  let start = await nextFrame()
  let last = start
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
      }
      const begin = performance.now()
      while (now - appendedAt >= APPEND_MS) {
        appendedAt += APPEND_MS
        panels.forEach((panel, index) => {
          const { slot, moved } = panel.append()
          run.appended(index, slot, moved)
        })
      }
      run.render(now)
      const spent = performance.now() - begin
      if (measuring) {
        cpu.push(spent)
        frames.push(now - last)
      }
      last = now
      if (measuring && now - start >= MEASURE_MS) break
    }
  } finally {
    run.dispose()
  }
  const elapsed = (last - start) / 1000
  return {
    ...base,
    backend: run.backend,
    frames: cpu.length,
    fps: cpu.length / elapsed,
    cpuP50: quantile(cpu, 0.5),
    cpuP95: quantile(cpu, 0.95),
    frameP50: quantile(frames, 0.5),
    frameP95: quantile(frames, 0.95),
  }
}

function show(result: Result) {
  const row = document.createElement('tr')
  const cells = [result.label, String(result.panels), result.backend, ms(result.cpuP50), ms(result.cpuP95), ms(result.frameP50), ms(result.frameP95), Number.isFinite(result.fps) ? result.fps.toFixed(1) : '—', result.note ?? '']
  for (const text of cells) {
    const cell = document.createElement('td')
    cell.textContent = text
    row.append(cell)
  }
  table.append(row)
}

async function runAll(arms: readonly Arm[], counts: readonly number[]) {
  const env = await environment()
  results.length = 0
  table.replaceChildren()
  for (const arm of arms) {
    for (const count of counts) {
      const result = await measure(arm, count)
      results.push(result)
      show(result)
    }
  }
  output.textContent = JSON.stringify({ environment: env, warmupMs: WARMUP_MS, measureMs: MEASURE_MS, results }, null, 2)
  status.textContent = '量完了。'
}

/** 只画一帧、不追加、不收起：用来对比几种画法画出来的是不是同一张图（?still&arms=…&panels=…）。 */
async function still(arm: Arm, count: number) {
  stage.replaceChildren()
  const panels = Array.from({ length: count }, (_, index) => new PanelData(0x5eed + index))
  const run = await arm.setup(stage, panels, layout(count))
  if (typeof run === 'string') {
    status.textContent = run
    return
  }
  run.render(750)
  status.textContent = `画了一帧：${arm.label}（${run.backend}）`
}

$<HTMLButtonElement>('#run').addEventListener('click', async (event) => {
  const button = event.currentTarget as HTMLButtonElement
  button.disabled = true
  try {
    // 开发时可以用 ?arms=canvas2d,webgl-shared&panels=1,4 只量一部分。
    const params = new URLSearchParams(location.search)
    const armIds = params.get('arms')?.split(',')
    const counts = params.get('panels')?.split(',').map(Number) ?? PANEL_COUNTS
    const arms = armIds ? ARMS.filter((arm) => armIds.includes(arm.id)) : ARMS
    if (params.has('still')) await still(arms[0], counts[0])
    else await runAll(arms, counts)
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
  $<HTMLParagraphElement>('#env').textContent = `WebGPU：${env.webgpu} · 设备像素比 ${env.devicePixelRatio} · 舞台 ${env.stage}`
})
