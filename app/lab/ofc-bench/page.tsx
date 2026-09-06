'use client'

// app/lab/ofc-bench —— OFC 渲染帧时间基准的驱动页（CERE-375）。
//
// 只有真实浏览器里才有 WebGPU，所以帧时间必须在页面里量，不能在 node 单测里量。
// 本页把引擎按 bench/scenarios.ts 的六个场景挂起来，逐帧采 getDebugStats()，
// 通过 window.__ofcBench 暴露给 Playwright 驱动。fixture 与 draw-census 共用同一份，
// 两份报告才能按 scenario id 联表。
//
// GPU 开关不在这里做：Playwright 用 addInitScript 把 navigator.gpu 抹掉来构造 Canvas2D 臂，
// 走的是引擎真实的能力探测路径，不是给引擎塞开关。

import { useEffect, useRef, useState } from 'react'
import { OrderflowChartEngine } from '@katana/ofc'
import { SCENARIOS, TICK, makeBars, makeBook, makePrints, makeWalls } from '@katana/ofc/bench/scenarios'

type FrameSample = { cpuTimeMs: number; gpuTimeMs: number | null }

export type BenchResult = {
  scenarioId: string
  /** 同屏渲染的面板数。工作区容器上限 42，单面板的成本要乘以这个数才是真实帧预算 */
  panels: number
  /** 本次采集时 navigator.gpu 是否存在——GPU 臂与 Canvas2D 臂靠这个区分 */
  gpuAvailable: boolean
  /** 引擎实际生效的后端。navigator.gpu 存在不代表 GpuBackend 挂成功了 */
  backendKind: 'gpu' | 'canvas2d'
  /** 引擎报出的 GPU 计时帧数。注意它来自足迹实例渲染器的 timestamp-query，不代表 GpuBackend 在跑 */
  gpuTimedFrames: number
  /** 每帧平均 GPU 提交次数；Canvas2D 臂为 null */
  flushesPerFrame: number | null
  /** 每帧平均整幅画布合成次数；Canvas2D 臂为 null。这是段粒度过细时的主要成本 */
  compositesPerFrame: number | null
  /** 每帧平均的段终结原因分布：谁打断了 GPU 段。Canvas2D 臂为 null */
  flushReasonsPerFrame: Record<string, number> | null
  /** 足迹光栅缓存的失效率：几何键变化的帧数 / 采样帧数 */
  geometryChangeRate: number
  viewport: string
  barWidth: number
  frames: number
  cpuP50: number
  cpuP95: number
  cpuP99: number
  gpuP50: number | null
  fps: number
  droppedFrames: number
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]!
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}

declare global {
  interface Window {
    __ofcBench?: {
      scenarios: readonly string[]
      run(scenarioId: string, frames: number, warmup: number, panels?: number, gpuDrawBackend?: boolean): Promise<BenchResult>
    }
  }
}

export default function OfcBenchPage() {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [ready, setReady] = useState(false)
  // navigator.gpu 在 SSR 时不存在，直接写进 JSX 会造成 hydration 不匹配；放进 effect 里定
  const [webgpu, setWebgpu] = useState<'unknown' | 'yes' | 'no'>('unknown')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    async function run(scenarioId: string, frames: number, warmup: number, panels = 1, gpuDrawBackend = false): Promise<BenchResult> {
      const scenario = SCENARIOS.find((s) => s.id === scenarioId)
      if (!scenario) throw new Error(`unknown scenario: ${scenarioId}`)

      // 多面板：同屏挂 N 个引擎，共享同一份 bar 数据。
      // 每个引擎各自持有画布与 GPU 租约，帧预算是所有面板 draw() 之和。
      const canvases: HTMLCanvasElement[] = []
      for (let i = 0; i < panels; i += 1) {
        const c = document.createElement('canvas')
        c.style.width = `${scenario.size[0]}px`
        c.style.height = `${scenario.size[1]}px`
        canvases.push(c)
      }
      host!.replaceChildren(...canvases)

      const engines = canvases.map((c) => {
        const e = new OrderflowChartEngine({ ...scenario.opts, gpuDrawBackend })
        e.attach(c)
        return e
      })
      const engine = engines[0]!

      const bars = makeBars(scenario.bars, scenario.levels)
      const last = bars[bars.length - 1]!
      for (const e of engines) {
        e.setBars(bars, TICK)
        if (scenario.feed?.heat) for (const b of bars) e.pushBookSample(makeBook(b.close, 30), b.time)
        if (scenario.feed?.walls) e.pushWalls(makeWalls(last, scenario.feed.walls))
        if (scenario.feed?.prints) for (const b of bars.slice(-8)) e.pushPrints(makePrints(b, scenario.feed.prints), b.time)
        e.setVwap(last.pocPrice)
      }

      // GPU 后端是异步挂上去的（tryAttachDrawGpu）。给它一段时间落地，
      // 否则前若干帧会被计进 Canvas2D 路径，污染 GPU 臂的分位数。
      await new Promise((r) => setTimeout(r, 600))

      const samples: FrameSample[] = []
      const before = engine.getDebugStats()
      const submitBefore = engine.gpuSubmitCounters
      const geoBefore = engine.geometryStability
      let tick = 0
      let warmupEndedAt = 0

      await new Promise<void>((resolve) => {
        const step = () => {
          // 交替价格保证每帧都变脏——引擎只在 dirty 时重绘
          const price = last.close + (tick % 2 === 0 ? TICK : 0)
          for (const e of engines) e.setLast(price)
          tick += 1
          requestAnimationFrame(() => {
            // 多面板时帧预算是所有面板 draw() 之和，不是某一个的值
            let cpu = 0
            for (const e of engines) {
              const st = e.getDebugStats()
              cpu += st.cpuTimeMs ?? st.lastDrawMs
            }
            const s = engine.getDebugStats()
            samples.push({ cpuTimeMs: cpu, gpuTimeMs: s.gpuTimeMs ?? null })
            if (samples.length === warmup) warmupEndedAt = performance.now()
            if (samples.length >= frames + warmup) resolve()
            else step()
          })
        }
        step()
      })

      const elapsedMs = performance.now() - warmupEndedAt
      const after = engine.getDebugStats()
      const submitAfter = engine.gpuSubmitCounters
      const geoAfter = engine.geometryStability
      const kept = samples.slice(warmup)
      const cpu = kept.map((s) => s.cpuTimeMs).sort((a, b) => a - b)
      const gpuValues = kept.map((s) => s.gpuTimeMs).filter((v): v is number => typeof v === 'number')
      const gpu = [...gpuValues].sort((a, b) => a - b)

      const result: BenchResult = {
        scenarioId,
        panels,
        gpuAvailable: typeof navigator !== 'undefined' && 'gpu' in navigator,
        backendKind: engine.renderBackendKind,
        gpuTimedFrames: gpuValues.length,
        flushesPerFrame:
          submitBefore && submitAfter && samples.length > 0 ? (submitAfter.flushes - submitBefore.flushes) / samples.length : null,
        compositesPerFrame:
          submitBefore && submitAfter && samples.length > 0 ? (submitAfter.composites - submitBefore.composites) / samples.length : null,
        geometryChangeRate:
          geoAfter.frames > geoBefore.frames
            ? (geoAfter.changes - geoBefore.changes) / (geoAfter.frames - geoBefore.frames)
            : 0,
        flushReasonsPerFrame:
          submitBefore && submitAfter && samples.length > 0
            ? Object.fromEntries(
                Object.keys(submitAfter.reasons).map((k) => [
                  k,
                  ((submitAfter.reasons[k] ?? 0) - (submitBefore.reasons[k] ?? 0)) / samples.length,
                ]),
              )
            : null,
        viewport: `${scenario.size[0]}x${scenario.size[1]}`,
        barWidth: (scenario.opts?.barWidthDefault as number) ?? 22,
        frames: kept.length,
        cpuP50: quantile(cpu, 0.5),
        cpuP95: quantile(cpu, 0.95),
        cpuP99: quantile(cpu, 0.99),
        gpuP50: gpu.length ? quantile(gpu, 0.5) : null,
        // 墙钟 fps：采样段内实际推进的帧数除以实际耗时。不是 cpuTimeMs 的倒数——
        // 后者只算 draw() 本身，看不见帧与帧之间的等待。
        fps: elapsedMs > 0 ? (kept.length / elapsedMs) * 1000 : 0,
        droppedFrames: after.droppedFrames - before.droppedFrames,
      }

      for (const e of engines) e.detach()
      host!.replaceChildren()
      return result
    }

    window.__ofcBench = { scenarios: SCENARIOS.map((s) => s.id), run }
    setWebgpu('gpu' in navigator ? 'yes' : 'no')
    setReady(true)
    return () => {
      delete window.__ofcBench
    }
  }, [])

  return (
    <main style={{ padding: 16, fontFamily: 'ui-monospace, monospace' }}>
      <h1 style={{ fontSize: 14 }}>OFC frame-timing bench (CERE-375)</h1>
      <p data-testid="bench-status">{ready ? 'ready' : 'booting'}</p>
      <p data-testid="bench-webgpu">{webgpu === 'unknown' ? 'webgpu:unknown' : `webgpu:${webgpu}`}</p>
      <div ref={hostRef} />
    </main>
  )
}
