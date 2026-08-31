// perfTelemetry —— 订单流渲染层调试遥测（issue #10 P0.5 §7）
// 目的：验收给数字，不给"看起来流畅"。渲染器（engine.ts 一类的自研 canvas 引擎）实现
// getDebugStats()，本模块负责汇总多个渲染器实例的最新快照，供 OrderflowDebugPanel 展示，
// 以及未来 tests/visual 的性能门槛断言（5min FPS P95>50 / 30min heap 增长<20% 等）消费。
//
// 铁律：本模块不生产假数据——数字来自渲染器/kd-feed 的真实回调，面板/引擎自己不得
// setInterval 伪造抖动（沿用仓内既有约束）。

/** 渲染器统一 debug 快照——见 docs/ux/RENDERING_DOCTRINE.md「Level 3 自研渲染器契约」 */
export type RendererDebugStats = {
  /** 当前画布内绘制的对象数（bar/cell/bubble 等，用于判断是否累积泄漏） */
  objectCount: number
  /** 上一帧绘制耗时（ms）；保留此字段以兼容既有调试面板和宿主遥测。 */
  lastDrawMs: number
  /** CPU wall-clock time for the renderer's latest draw (ms); lastDrawMs remains the compatibility alias. */
  cpuTimeMs?: number
  /** Asynchronously resolved GPU pass time (ms), or null when timestamp queries are unavailable. */
  gpuTimeMs?: number | null
  /** 因节流/帧预算超限而跳过的帧数（累计） */
  droppedFrames: number
  /** 内存占用提示（字节，来源如 performance.memory.usedJSHeapSize，不支持时为 null） */
  memoryHint: number | null
}

/** 单个渲染器实例上报的完整遥测记录，附加来源标识与时间戳 */
export type TelemetrySample = RendererDebugStats & {
  rendererId: string
  /** 渲染器所属面板类型（对齐 lib/panel-spec.ts 的 PanelSpec.type），供 DebugPanel 分组展示 */
  panelType: string
  timestampMs: number
  /** 采样时的 FPS 估计值（由上报方按自己的 RAF 节奏计算，本模块不重复计算） */
  fps: number
}

const samples = new Map<string, TelemetrySample>()
const subs = new Set<(all: TelemetrySample[]) => void>()

function notify(): void {
  const all = [...samples.values()]
  for (const cb of subs) cb(all)
}

/** 渲染器上报一份最新快照（覆盖式，同 rendererId 只保留最新一条） */
export function reportRendererStats(
  rendererId: string,
  panelType: string,
  stats: RendererDebugStats,
  fps: number,
): void {
  samples.set(rendererId, {
    ...stats,
    rendererId,
    panelType,
    fps,
    timestampMs: Date.now(),
  })
  notify()
}

/** 渲染器卸载时清理自己的样本（防止 DebugPanel 显示已销毁渲染器的僵尸数据） */
export function clearRendererStats(rendererId: string): void {
  if (samples.delete(rendererId)) notify()
}

/** 读取当前全部渲染器的最新快照（同步一次性读取，供面板首帧展示） */
export function getAllRendererStats(): TelemetrySample[] {
  return [...samples.values()]
}

/** 订阅遥测更新——每次任一渲染器上报/清理都会重新推送全量快照数组 */
export function subscribeRendererStats(cb: (all: TelemetrySample[]) => void): () => void {
  subs.add(cb)
  cb([...samples.values()])
  return () => {
    subs.delete(cb)
  }
}

/** 供渲染器方便地读取当前浏览器堆内存占用提示；SSR/不支持时返回 null，不抛错 */
export function readMemoryHint(): number | null {
  if (typeof performance === 'undefined') return null
  const mem = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
  return typeof mem?.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : null
}

/** FPS 估计器：滑动窗口记录帧时间戳，供渲染器在 RAF 循环内调用 sample() 后读 fps() */
export class FpsEstimator {
  private frames: number[] = []
  private readonly windowMs: number

  constructor(windowMs = 1000) {
    this.windowMs = windowMs
  }

  /** 每次渲染帧调用一次，记录当前时间戳并淘汰窗口外的旧样本 */
  sample(nowMs: number = Date.now()): void {
    this.frames.push(nowMs)
    const cutoff = nowMs - this.windowMs
    while (this.frames.length > 0 && this.frames[0] < cutoff) this.frames.shift()
  }

  /** 当前窗口内的帧率估计（frames / windowMs 秒数） */
  fps(): number {
    if (this.frames.length < 2) return 0
    const span = this.frames[this.frames.length - 1] - this.frames[0]
    if (span <= 0) return 0
    return ((this.frames.length - 1) / span) * 1000
  }

  reset(): void {
    this.frames = []
  }
}
