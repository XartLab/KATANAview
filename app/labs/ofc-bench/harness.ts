// Benchmark harness — drives a real @katana/ofc engine against a real Canvas 2D
// context in a real browser. Deliberately NOT the recording-double harness in
// engine.render.test.ts (that counts draw *commands*; this measures what they cost).
//
// Two timing signals are collected per frame, on purpose:
//   - frameTimeMs: wall-clock delta between our own requestAnimationFrame callbacks.
//     This is "what the user feels" — it includes our mutation JS, the browser's
//     internal scheduling, and the engine's paint, so it's the number fps/jank claims
//     should be based on.
//   - paintMs: OrderflowChartEngine.getDebugStats().lastDrawMs, which the engine
//     itself measures internally (performance.now() wrapped tightly around its
//     private draw()). This isolates pure canvas-paint cost from everything else
//     (our mutation calls, rAF scheduling jitter, GC pauses that land outside draw()).
// Layer-isolation experiments diff paintMs between two steady-state configurations
// that differ in exactly one thing (book samples fed or not, prints fed or not,
// bar width above/below the footprint text-fit gate, level count per bar).

import { OrderflowChartEngine, type OfcOptions } from '@katana/ofc'

export type Stats = { p50: number; p95: number; max: number; mean: number; n: number }

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}

export function stats(samples: number[]): Stats {
  if (samples.length === 0) return { p50: 0, p95: 0, max: 0, mean: 0, n: 0 }
  const sorted = [...samples].sort((a, b) => a - b)
  const sum = sorted.reduce((a, b) => a + b, 0)
  return {
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: sorted[sorted.length - 1],
    mean: sum / sorted.length,
    n: sorted.length,
  }
}

export function fpsFromMs(ms: number): number {
  return ms > 0 ? 1000 / ms : 0
}

export function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame((t) => resolve(t)))
}

export function nowMs(): number {
  return performance.now()
}

type MemoryInfo = { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number }

export function memoryAvailable(): boolean {
  return typeof performance !== 'undefined' && !!(performance as unknown as { memory?: MemoryInfo }).memory
}

export function readHeapMB(): number | null {
  const mem = (performance as unknown as { memory?: MemoryInfo }).memory
  if (!mem) return null
  return mem.usedJSHeapSize / (1024 * 1024)
}

export type ScenarioResult = {
  scenario: string
  label: string
  frames: number
  skipped: boolean
  skipReason?: string
  elapsedMs: number
  frameTimeMs: Stats
  fpsP50: number
  fpsP95: number
  paintMs?: Stats
  apiMs?: Stats
  apiLabel?: string
  notes?: string
}

const DEADLINE_MS = 30_000

/** Runs `perFrame` for `warmupFrames` + `measureFrames` animation frames, sampling
 *  wall-clock frame time and (if the engine ref is live) getDebugStats().lastDrawMs
 *  after each measured frame. Bails out early — returns skipped:true with whatever
 *  was collected so far — if the 30s-per-scenario budget from the task is exceeded. */
export async function runFrameScenario(opts: {
  scenario: string
  label: string
  engine: OrderflowChartEngine
  warmupFrames: number
  measureFrames: number
  perFrame: (i: number, phase: 'warmup' | 'measure') => void
  apiTimer?: { label: string; samples: number[] }
}): Promise<ScenarioResult> {
  const { scenario, label, engine, warmupFrames, measureFrames, perFrame, apiTimer } = opts
  const start = nowMs()
  const frameTimes: number[] = []
  const paintTimes: number[] = []
  let skipped = false
  let skipReason: string | undefined
  let framesRun = 0

  for (let i = 0; i < warmupFrames; i++) {
    if (nowMs() - start > DEADLINE_MS) {
      skipped = true
      skipReason = `exceeded ${DEADLINE_MS}ms budget during warmup (frame ${i}/${warmupFrames})`
      break
    }
    perFrame(i, 'warmup')
    await nextFrame()
  }

  if (!skipped) {
    let prev = nowMs()
    for (let i = 0; i < measureFrames; i++) {
      if (nowMs() - start > DEADLINE_MS) {
        skipped = true
        skipReason = `exceeded ${DEADLINE_MS}ms budget during measurement (frame ${i}/${measureFrames})`
        break
      }
      perFrame(i, 'measure')
      await nextFrame()
      const now = nowMs()
      frameTimes.push(now - prev)
      prev = now
      framesRun++
      const debug = engine.getDebugStats()
      paintTimes.push(debug.lastDrawMs)
    }
  }

  return {
    scenario,
    label,
    frames: framesRun,
    skipped,
    skipReason,
    elapsedMs: nowMs() - start,
    frameTimeMs: stats(frameTimes),
    fpsP50: fpsFromMs(percentile([...frameTimes].sort((a, b) => a - b), 0.5)),
    fpsP95: fpsFromMs(percentile([...frameTimes].sort((a, b) => a - b), 0.95)),
    paintMs: paintTimes.length ? stats(paintTimes) : undefined,
    apiMs: apiTimer && apiTimer.samples.length ? stats(apiTimer.samples) : undefined,
    apiLabel: apiTimer?.label,
  }
}

/** Cold-first-frame: fresh engine, fresh canvas state each rep. Measures wall-clock
 *  time from the data-set call to the first frame where getDebugStats().lastDrawMs
 *  reflects a real paint (i.e. the first post-dirty draw), repeated `reps` times to
 *  get a small distribution (this is inherently a one-shot event per engine, so
 *  each rep constructs + attaches + detaches its own engine instance). */
export async function runColdFirstFrame(opts: {
  canvas: HTMLCanvasElement
  reps: number
  makeOptions: () => Partial<OfcOptions>
  setup: (engine: OrderflowChartEngine) => void
}): Promise<ScenarioResult> {
  const { canvas, reps, makeOptions, setup } = opts
  const start = nowMs()
  const wallTimes: number[] = []
  const paintTimes: number[] = []
  let skipped = false
  let skipReason: string | undefined

  for (let r = 0; r < reps; r++) {
    if (nowMs() - start > DEADLINE_MS) {
      skipped = true
      skipReason = `exceeded ${DEADLINE_MS}ms budget (rep ${r}/${reps})`
      break
    }
    const engine = new OrderflowChartEngine(makeOptions())
    engine.attach(canvas)
    const t0 = nowMs()
    setup(engine) // calls setBars() etc — triggers invalidate()
    // Wait for the first frame where the engine actually drew (lastDrawMs > 0 OR
    // a fresh non-zero timestamp appears). We poll getDebugStats() once per rAF.
    let drew = false
    for (let i = 0; i < 120 && !drew; i++) {
      await nextFrame()
      const debug = engine.getDebugStats()
      if (debug.lastDrawMs > 0 || debug.objectCount > 0) {
        wallTimes.push(nowMs() - t0)
        paintTimes.push(debug.lastDrawMs)
        drew = true
      }
    }
    if (!drew) {
      wallTimes.push(nowMs() - t0)
      paintTimes.push(0)
    }
    engine.detach()
  }

  return {
    scenario: 'cold_first_frame',
    label: 'Cold first frame',
    frames: wallTimes.length,
    skipped,
    skipReason,
    elapsedMs: nowMs() - start,
    frameTimeMs: stats(wallTimes),
    fpsP50: fpsFromMs(percentile([...wallTimes].sort((a, b) => a - b), 0.5)),
    fpsP95: fpsFromMs(percentile([...wallTimes].sort((a, b) => a - b), 0.95)),
    paintMs: stats(paintTimes),
  }
}

/** Simulates a horizontal drag ("pan") purely through the engine's public DOM event
 *  surface — dispatches real MouseEvents at the canvas, same as a user dragging.
 *  We never touch engine internals directly; onWheel/onMove/onDown/onUp are private
 *  methods, but they're wired as real event listeners in attach(), so driving them
 *  through dispatchEvent is a legitimate public interaction. */
export function startPan(canvas: HTMLCanvasElement): { step: (dx: number) => void; end: () => void } {
  const rect = canvas.getBoundingClientRect()
  const startX = rect.left + rect.width / 2
  let x = startX
  canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: rect.top + rect.height / 2, bubbles: true }))
  return {
    step: (dx: number) => {
      x += dx
      canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: rect.top + rect.height / 2, bubbles: true }))
    },
    end: () => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: rect.top + rect.height / 2, bubbles: true }))
    },
  }
}
