'use client'

// OFC visual-parity benchmark lab. Drives a real @katana/ofc engine against a real
// Canvas 2D context with synthetic (in-page, no network, no kd-feed) data, to answer:
// where does the pure-TS/Canvas2D orderflow engine hit its ceiling, and which layer
// is responsible. See docs/research/ofc-benchmark.md for the write-up this page feeds.
//
// Query string controls ONE combo per page load — a driver (script or human) sweeps
// scale by navigating with different params and reading window.__ofcBench after each
// load settles. This mirrors how the vendor figures we're comparing against were
// themselves reported (one config -> one set of numbers), and keeps each page load's
// runtime bounded instead of trying to run a giant matrix in one process.
//
// ?bars=10000        total footprint bars generated
// &levels=40         price levels per bar (footprint row density)
// &heatCols=600       -> OfcOptions.maxHeatmapColumns (ring buffer capacity / time-bucket columns)
// &heatRows=200       order-book depth levels fed per pushBookSample call (bid+ask combined)
// &mode=scenarios     'scenarios' (default, the 6 core scenarios) | 'isolation' (per-layer
//                      breakdown battery) | 'soak' (60s memory soak at this scale)
// &seed=0xc0ffee      PRNG seed, decimal or 0x-hex

import { useEffect, useRef, useState } from 'react'
import { OrderflowChartEngine, type OfcOptions } from '@katana/ofc'
import { DEFAULT_SEED, generateBars, generateOrderBook, generatePrints, mulberry32, mutateLastBar } from './gen'
import { memoryAvailable, nowMs, readHeapMB, runColdFirstFrame, runFrameScenario, startPan, stats, type ScenarioResult, type Stats } from './harness'

type Params = {
  bars: number
  levels: number
  heatCols: number
  heatRows: number
  mode: 'scenarios' | 'isolation' | 'soak'
  seed: number
}

function readParams(): Params {
  const sp = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '')
  const num = (key: string, dflt: number) => {
    const raw = sp.get(key)
    if (!raw) return dflt
    const v = raw.startsWith('0x') ? parseInt(raw, 16) : Number(raw)
    return Number.isFinite(v) && v > 0 ? v : dflt
  }
  const mode = sp.get('mode')
  return {
    bars: num('bars', 10_000),
    levels: num('levels', 40),
    heatCols: num('heatCols', 600),
    heatRows: num('heatRows', 200),
    mode: mode === 'isolation' || mode === 'soak' ? mode : 'scenarios',
    seed: num('seed', DEFAULT_SEED),
  }
}

const TICK = 0.01
const BAR_INTERVAL_SEC = 60
const CANVAS_W = 1200
const CANVAS_H = 700
const WARMUP_FRAMES = 30
const MEASURE_FRAMES = 90
const COLD_REPS = 5
const HEAT_COLUMN_MS = 200 // explicit (not auto-derived) so column-rollover cadence is deterministic

type BenchOutput = {
  meta: Record<string, unknown>
  params: Params
  results: ScenarioResult[]
  memory: Record<string, unknown>
  soak?: { samples: { tMs: number; heapMB: number | null }[]; verdict: string }
  status: 'running' | 'done'
}

declare global {
  interface Window {
    __ofcBench?: BenchOutput
  }
}

async function detachSafely(engine: OrderflowChartEngine | null) {
  if (engine) engine.detach()
}

/** Core 6-scenario battery for one (bars, levels, heatCols, heatRows) combo. */
async function runScenarios(canvas: HTMLCanvasElement, p: Params, log: (s: string) => void): Promise<{ results: ScenarioResult[]; memory: Record<string, unknown> }> {
  const results: ScenarioResult[] = []
  const rng = mulberry32(p.seed)

  log(`generating ${p.bars} bars x ${p.levels} levels…`)
  const memBeforeGen = readHeapMB()
  const genStart = nowMs()
  const bars = generateBars({ count: p.bars, levelsPerBar: p.levels, tick: TICK, barIntervalSec: BAR_INTERVAL_SEC, seed: p.seed })
  const genMs = nowMs() - genStart
  const memAfterGen = readHeapMB()
  const lastBar = bars[bars.length - 1]

  const baseOptions: Partial<OfcOptions> = {
    maxHeatmapColumns: p.heatCols,
    heatColumnIntervalMs: HEAT_COLUMN_MS,
    barWidthDefault: 22,
  }

  // ---- memory bracket: tight around engine ingest calls only (not our generator) ----
  const memEngine = new OrderflowChartEngine(baseOptions)
  memEngine.attach(canvas)
  const memBeforeSetBars = readHeapMB()
  memEngine.setBars(bars, TICK)
  const book0 = generateOrderBook(p.heatRows, lastBar.close, TICK, rng)
  memEngine.pushBookSample(book0, lastBar.time, Date.now())
  await new Promise((r) => requestAnimationFrame(r))
  const memAfterSetBars = readHeapMB()
  memEngine.detach()

  // ---- 1) cold first frame ----
  log('scenario: cold first frame…')
  results.push(
    await runColdFirstFrame({
      canvas,
      reps: COLD_REPS,
      makeOptions: () => baseOptions,
      setup: (engine) => engine.setBars(bars, TICK),
    }),
  )

  // ---- 2) sustained repaint (unchanged data, forced redraw every frame) ----
  log('scenario: sustained repaint…')
  {
    const engine = new OrderflowChartEngine(baseOptions)
    engine.attach(canvas)
    engine.setBars(bars, TICK)
    await new Promise((r) => requestAnimationFrame(r))
    const r = await runFrameScenario({
      scenario: 'sustained_repaint',
      label: 'Sustained repaint (unchanged data)',
      engine,
      warmupFrames: WARMUP_FRAMES,
      measureFrames: MEASURE_FRAMES,
      // setOptions({}) with no numeric fields is a pure invalidate() — no data or option
      // actually changes (see engine.ts setOptions: only `typeof === 'number'` fields are
      // applied). This is the only public-API way to force a redraw without editing engine.ts.
      perFrame: () => engine.setOptions({}),
    })
    results.push(r)
    engine.detach()
  }

  // ---- 3) tick update (mutate last bar every frame + setBars) ----
  log('scenario: tick update…')
  {
    const engine = new OrderflowChartEngine(baseOptions)
    engine.attach(canvas)
    const workingBars = bars.slice() // same level objects; only the last bar mutates in place
    engine.setBars(workingBars, TICK)
    await new Promise((r) => requestAnimationFrame(r))
    const apiTimer = { label: 'setBars() call', samples: [] as number[] }
    const tickRng = mulberry32(p.seed ^ 0x51)
    const r = await runFrameScenario({
      scenario: 'tick_update',
      label: 'Tick update (mutate last bar + setBars/frame)',
      engine,
      warmupFrames: WARMUP_FRAMES,
      measureFrames: MEASURE_FRAMES,
      perFrame: () => {
        mutateLastBar(workingBars[workingBars.length - 1], tickRng, TICK)
        const t0 = nowMs()
        engine.setBars(workingBars, TICK)
        apiTimer.samples.push(nowMs() - t0)
      },
      apiTimer,
    })
    results.push(r)
    engine.detach()
  }

  // ---- 4) heat update (pushBookSample every frame) ----
  log('scenario: heat update…')
  {
    const engine = new OrderflowChartEngine(baseOptions)
    engine.attach(canvas)
    engine.setBars(bars, TICK)
    await new Promise((r) => requestAnimationFrame(r))
    const heatRng = mulberry32(p.seed ^ 0x52)
    let simClock = Date.now()
    const apiTimer = { label: 'pushBookSample() call', samples: [] as number[] }
    const r = await runFrameScenario({
      scenario: 'heat_update',
      label: 'Heat update (pushBookSample/frame)',
      engine,
      warmupFrames: WARMUP_FRAMES,
      measureFrames: MEASURE_FRAMES,
      perFrame: () => {
        simClock += 33 // ~30 samples/sec simulated feed; with heatColumnIntervalMs=200 this rolls a new column roughly every 6 calls
        const book = generateOrderBook(p.heatRows, lastBar.close, TICK, heatRng)
        const t0 = nowMs()
        engine.pushBookSample(book, lastBar.time, simClock)
        apiTimer.samples.push(nowMs() - t0)
      },
      apiTimer,
    })
    results.push(r)
    engine.detach()
  }

  // ---- 5) pan (drag simulation via real MouseEvents) ----
  log('scenario: pan…')
  {
    const engine = new OrderflowChartEngine(baseOptions)
    engine.attach(canvas)
    engine.setBars(bars, TICK)
    await new Promise((r) => requestAnimationFrame(r))
    const pan = startPan(canvas)
    let dir = 1
    const r = await runFrameScenario({
      scenario: 'pan',
      label: 'Pan (drag simulation)',
      engine,
      warmupFrames: WARMUP_FRAMES,
      measureFrames: MEASURE_FRAMES,
      perFrame: (i) => {
        if (i % 40 === 0) dir *= -1
        pan.step(dir * 6)
      },
    })
    pan.end()
    results.push(r)
    engine.detach()
  }

  // ---- 6) combined (tick + heat + pan together) ----
  log('scenario: combined…')
  {
    const engine = new OrderflowChartEngine(baseOptions)
    engine.attach(canvas)
    const workingBars = bars.slice()
    engine.setBars(workingBars, TICK)
    await new Promise((r) => requestAnimationFrame(r))
    const combRng = mulberry32(p.seed ^ 0x53)
    let simClock = Date.now()
    const pan = startPan(canvas)
    let dir = 1
    const r = await runFrameScenario({
      scenario: 'combined',
      label: 'Combined (tick + heat + pan)',
      engine,
      warmupFrames: WARMUP_FRAMES,
      measureFrames: MEASURE_FRAMES,
      perFrame: (i) => {
        mutateLastBar(workingBars[workingBars.length - 1], combRng, TICK)
        engine.setBars(workingBars, TICK)
        simClock += 33
        const book = generateOrderBook(p.heatRows, lastBar.close, TICK, combRng)
        engine.pushBookSample(book, lastBar.time, simClock)
        if (i % 40 === 0) dir *= -1
        pan.step(dir * 6)
      },
    })
    pan.end()
    results.push(r)
    engine.detach()
  }

  return {
    results,
    memory: {
      memoryApiAvailable: memoryAvailable(),
      datasetGenMs: genMs,
      datasetGenHeapDeltaMB: memoryAvailable() ? (memAfterGen! - memBeforeGen!) : null,
      note: 'datasetGenHeapDeltaMB measures the harness generator only (see gen.ts), bracketed loosely; engineIngestHeapDeltaMB is the tight bracket around setBars()+one pushBookSample() on a fresh engine, which is the number comparable to the vendor\'s "~12MB at 50K candles" claim. Neither number is exact — JS engines do not expose forced GC to page code, so deltas include whatever GC did or did not run between snapshots.',
      engineIngestHeapDeltaMB: memoryAvailable() ? (memAfterSetBars! - memBeforeSetBars!) : null,
    },
  }
}

/** Layer-isolation battery — diffs steady-state paint cost between two configs that
 *  differ in exactly one thing. All isolation runs use the "sustained repaint" driver
 *  (setOptions({}) forced redraw every frame) so paintMs is the clean signal. */
async function runIsolation(canvas: HTMLCanvasElement, p: Params, log: (s: string) => void): Promise<ScenarioResult[]> {
  const results: ScenarioResult[] = []
  const rng = mulberry32(p.seed)

  async function sustainedWith(
    scenarioId: string,
    label: string,
    options: Partial<OfcOptions>,
    setup: (engine: OrderflowChartEngine, bars: ReturnType<typeof generateBars>) => void,
    levels = p.levels,
  ): Promise<ScenarioResult> {
    const bars = generateBars({ count: p.bars, levelsPerBar: levels, tick: TICK, barIntervalSec: BAR_INTERVAL_SEC, seed: p.seed })
    const engine = new OrderflowChartEngine({ maxHeatmapColumns: p.heatCols, heatColumnIntervalMs: HEAT_COLUMN_MS, barWidthDefault: 22, ...options })
    engine.attach(canvas)
    engine.setBars(bars, TICK)
    setup(engine, bars)
    await new Promise((r) => requestAnimationFrame(r))
    const r = await runFrameScenario({
      scenario: scenarioId,
      label,
      engine,
      warmupFrames: WARMUP_FRAMES,
      measureFrames: MEASURE_FRAMES,
      perFrame: () => engine.setOptions({}),
    })
    engine.detach()
    return r
  }

  log('isolation: heat off/on…')
  results.push(await sustainedWith('iso_heat_off', 'Heat OFF (no pushBookSample ever)', {}, () => {}))
  results.push(
    await sustainedWith('iso_heat_on', 'Heat ON (one pushBookSample before steady-state)', {}, (engine, bars) => {
      const last = bars[bars.length - 1]
      const book = generateOrderBook(p.heatRows, last.close, TICK, rng)
      engine.pushBookSample(book, last.time, Date.now())
    }),
  )

  log('isolation: bubbles off/on…')
  results.push(await sustainedWith('iso_bubbles_off', 'Bubbles OFF (no pushPrints ever)', {}, () => {}))
  results.push(
    await sustainedWith('iso_bubbles_on', 'Bubbles ON (one pushPrints before steady-state, >=300 lots)', {}, (engine, bars) => {
      const last = bars[bars.length - 1]
      engine.pushPrints(generatePrints(200, last.close, TICK, rng), last.time)
    }),
  )

  log('isolation: footprint text off/on…')
  // Same barWidthDefault (60, comfortably above the default 26px gate) in BOTH conditions —
  // only footprintTextMinBarWidth flips, from default(26) to an unreachable 999. This means
  // visible-bar-count and cellH are identical between the two runs; the only thing that
  // changes is whether textCandidate gates true and ctx.measureText()/fillText() actually run.
  results.push(await sustainedWith('iso_text_on', 'Footprint text ON (barW=60, minBarWidth=26 default)', { barWidthDefault: 60 }, () => {}))
  results.push(await sustainedWith('iso_text_off', 'Footprint text OFF (barW=60, minBarWidth=999 unreachable)', { barWidthDefault: 60, footprintTextMinBarWidth: 999 }, () => {}))

  log('isolation: footprint level-count sweep…')
  results.push(await sustainedWith('iso_levels_1', 'Footprint levels=1/bar', {}, () => {}, 1))
  results.push(await sustainedWith('iso_levels_default', `Footprint levels=${p.levels}/bar (default)`, {}, () => {}, p.levels))
  results.push(await sustainedWith('iso_levels_2x', `Footprint levels=${p.levels * 2}/bar`, {}, () => {}, p.levels * 2))

  return results
}

/** 60s memory soak at the given scale, running the combined scenario continuously
 *  and sampling performance.memory.usedJSHeapSize every 5s. */
async function runSoak(canvas: HTMLCanvasElement, p: Params, log: (s: string) => void): Promise<{ samples: { tMs: number; heapMB: number | null }[]; verdict: string }> {
  const rng = mulberry32(p.seed)
  const bars = generateBars({ count: p.bars, levelsPerBar: p.levels, tick: TICK, barIntervalSec: BAR_INTERVAL_SEC, seed: p.seed })
  const last = bars[bars.length - 1]
  const engine = new OrderflowChartEngine({ maxHeatmapColumns: p.heatCols, heatColumnIntervalMs: HEAT_COLUMN_MS, barWidthDefault: 22 })
  engine.attach(canvas)
  engine.setBars(bars, TICK)
  const pan = startPan(canvas)
  let dir = 1
  let simClock = Date.now()
  const samples: { tMs: number; heapMB: number | null }[] = []
  const durationMs = 60_000
  const start = nowMs()
  let lastSample = 0
  let i = 0
  while (nowMs() - start < durationMs) {
    mutateLastBar(bars[bars.length - 1], rng, TICK)
    engine.setBars(bars, TICK)
    simClock += 33
    engine.pushBookSample(generateOrderBook(p.heatRows, last.close, TICK, rng), last.time, simClock)
    if (i % 40 === 0) dir *= -1
    pan.step(dir * 6)
    i++
    const elapsed = nowMs() - start
    if (elapsed - lastSample >= 5000) {
      lastSample = elapsed
      samples.push({ tMs: Math.round(elapsed), heapMB: readHeapMB() })
      log(`soak: ${Math.round(elapsed / 1000)}s / 60s (heap ${readHeapMB()?.toFixed(1) ?? 'n/a'} MB)`)
    }
    await new Promise((r) => requestAnimationFrame(r))
  }
  pan.end()
  samples.push({ tMs: Math.round(nowMs() - start), heapMB: readHeapMB() })
  engine.detach()

  let verdict = 'performance.memory unavailable — cannot assess leak trend.'
  if (memoryAvailable() && samples.length >= 3) {
    // Compare the plateau (samples after the first couple, to let warmup-ish allocation
    // settle) to the tail — a monotonic climb across that window suggests a leak; a flat
    // or oscillating trend does not. This is a heuristic, not a proof — no forced-GC API
    // exists from page JS, so a false "climbing" read can just be GC not having run yet.
    const usable = samples.filter((s) => s.heapMB !== null) as { tMs: number; heapMB: number }[]
    if (usable.length >= 3) {
      const early = usable[1].heapMB
      const late = usable[usable.length - 1].heapMB
      const deltaMB = late - early
      const pct = early > 0 ? (deltaMB / early) * 100 : 0
      verdict = `heap ${deltaMB >= 0 ? '+' : ''}${deltaMB.toFixed(1)}MB (${pct.toFixed(1)}%) from t=${usable[1].tMs}ms to t=${usable[usable.length - 1].tMs}ms. ${Math.abs(pct) < 15 ? 'No strong evidence of a leak at this scale/duration.' : 'Non-trivial growth — worth a longer soak with DevTools heap snapshots before concluding either way.'}`
    }
  }

  return { samples, verdict }
}

function fmtMs(v: number | undefined): string {
  if (v === undefined) return '-'
  return v < 1 ? v.toFixed(3) : v.toFixed(2)
}

function StatsRow({ label, s, fps }: { label: string; s?: Stats; fps?: boolean }) {
  if (!s) return null
  return (
    <tr>
      <td>{label}</td>
      <td>{fmtMs(s.p50)}</td>
      <td>{fmtMs(s.p95)}</td>
      <td>{fmtMs(s.max)}</td>
      <td>{fmtMs(s.mean)}</td>
      {fps && <td>{s.p50 > 0 ? (1000 / s.p50).toFixed(0) : '-'}</td>}
      {fps && <td>{s.p95 > 0 ? (1000 / s.p95).toFixed(0) : '-'}</td>}
    </tr>
  )
}

export default function OfcBenchPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [output, setOutput] = useState<BenchOutput | null>(null)
  const ranRef = useRef(false)

  useEffect(() => {
    if (ranRef.current) return
    ranRef.current = true
    const params = readParams()
    const canvas = canvasRef.current
    if (!canvas) return

    function log(s: string) {
      setLogLines((prev) => [...prev, s])
    }

    const partial: BenchOutput = {
      meta: {
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency,
        devicePixelRatio: window.devicePixelRatio,
        memoryApiAvailable: memoryAvailable(),
        canvasSize: `${CANVAS_W}x${CANVAS_H}`,
        warmupFrames: WARMUP_FRAMES,
        measureFrames: MEASURE_FRAMES,
        heatColumnIntervalMs: HEAT_COLUMN_MS,
        startedAt: new Date().toISOString(),
      },
      params,
      results: [],
      memory: {},
      status: 'running',
    }
    window.__ofcBench = partial
    setOutput({ ...partial })

    ;(async () => {
      if (params.mode === 'scenarios') {
        const { results, memory } = await runScenarios(canvas, params, log)
        partial.results = results
        partial.memory = memory
      } else if (params.mode === 'isolation') {
        partial.results = await runIsolation(canvas, params, log)
      } else if (params.mode === 'soak') {
        partial.soak = await runSoak(canvas, params, log)
      }
      partial.status = 'done'
      window.__ofcBench = partial
      setOutput({ ...partial })
      log('done.')
    })().catch((err) => {
      log(`ERROR: ${err instanceof Error ? err.stack || err.message : String(err)}`)
      partial.status = 'done'
      window.__ofcBench = partial
      setOutput({ ...partial })
    })
  }, [])

  const params = output?.params

  return (
    <div style={{ padding: 16, fontFamily: 'ui-monospace, monospace', fontSize: 13, color: '#ddd', background: '#0b0e13', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>OFC bench — {params?.mode ?? 'scenarios'}</h1>
      <div style={{ opacity: 0.7, marginBottom: 12 }}>
        {params ? `bars=${params.bars} levels=${params.levels} heatCols=${params.heatCols} heatRows=${params.heatRows} seed=${params.seed}` : 'loading…'}
        {' — status: '}
        {output?.status ?? 'running'}
      </div>

      <canvas ref={canvasRef} width={CANVAS_W} height={CANVAS_H} style={{ width: CANVAS_W, height: CANVAS_H, border: '1px solid #333', display: 'block', marginBottom: 12 }} />

      <div style={{ marginBottom: 12, maxHeight: 140, overflowY: 'auto', background: '#111', padding: 8, border: '1px solid #222' }}>
        {logLines.map((l, i) => (
          <div key={i}>{l}</div>
        ))}
      </div>

      {output?.results && output.results.length > 0 && (
        <table style={{ borderCollapse: 'collapse', width: '100%', marginBottom: 16 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>scenario</th>
              <th>metric</th>
              <th>p50</th>
              <th>p95</th>
              <th>max</th>
              <th>mean</th>
              <th>fps(p50)</th>
              <th>fps(p95)</th>
              <th>frames</th>
              <th>skipped</th>
            </tr>
          </thead>
          <tbody>
            {output.results.map((r) => (
              <>
                <tr key={`${r.scenario}-frame`} style={{ borderTop: '1px solid #333' }}>
                  <td>{r.label}</td>
                  <td>frameTime(ms)</td>
                  <td>{fmtMs(r.frameTimeMs.p50)}</td>
                  <td>{fmtMs(r.frameTimeMs.p95)}</td>
                  <td>{fmtMs(r.frameTimeMs.max)}</td>
                  <td>{fmtMs(r.frameTimeMs.mean)}</td>
                  <td>{r.fpsP50.toFixed(0)}</td>
                  <td>{r.fpsP95.toFixed(0)}</td>
                  <td>{r.frames}</td>
                  <td>{r.skipped ? `YES: ${r.skipReason}` : 'no'}</td>
                </tr>
                {r.paintMs && (
                  <tr key={`${r.scenario}-paint`}>
                    <td />
                    <td>paintMs (getDebugStats)</td>
                    <td>{fmtMs(r.paintMs.p50)}</td>
                    <td>{fmtMs(r.paintMs.p95)}</td>
                    <td>{fmtMs(r.paintMs.max)}</td>
                    <td>{fmtMs(r.paintMs.mean)}</td>
                    <td colSpan={2} />
                    <td colSpan={2} />
                  </tr>
                )}
                {r.apiMs && (
                  <tr key={`${r.scenario}-api`}>
                    <td />
                    <td>{r.apiLabel}</td>
                    <td>{fmtMs(r.apiMs.p50)}</td>
                    <td>{fmtMs(r.apiMs.p95)}</td>
                    <td>{fmtMs(r.apiMs.max)}</td>
                    <td>{fmtMs(r.apiMs.mean)}</td>
                    <td colSpan={2} />
                    <td colSpan={2} />
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      )}

      {output?.soak && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ marginBottom: 6 }}>{output.soak.verdict}</div>
          <table style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th>t (ms)</th>
                <th>heap (MB)</th>
              </tr>
            </thead>
            <tbody>
              {output.soak.samples.map((s, i) => (
                <tr key={i}>
                  <td>{s.tMs}</td>
                  <td>{s.heapMB !== null ? s.heapMB.toFixed(1) : 'n/a'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {output?.memory && Object.keys(output.memory).length > 0 && <pre style={{ background: '#111', padding: 8, border: '1px solid #222' }}>{JSON.stringify(output.memory, null, 2)}</pre>}

      <details>
        <summary>raw window.__ofcBench JSON</summary>
        <pre style={{ background: '#111', padding: 8, border: '1px solid #222', maxHeight: 400, overflow: 'auto' }}>{JSON.stringify(output, null, 2)}</pre>
      </details>
    </div>
  )
}
