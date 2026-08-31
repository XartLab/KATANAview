// @katana/ofc telemetry —— 包自持的调试遥测契约，不导入宿主的 lib/perfTelemetry.ts。
// 引擎只认识 TelemetrySink 接口；宿主想把数字汇总到自己的面板（如 OrderflowDebugPanel），
// 在构造引擎时传入一个转发到宿主 reportRendererStats/clearRendererStats 的适配器即可。
// 不传时用 NOOP_TELEMETRY——包在宿主之外也能独立工作，不会因为缺少宿主遥测模块而报错。

/** 渲染器统一 debug 快照 */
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

/** 引擎上报/清理遥测数据的注入接口——宿主实现，包不关心数据最终去向 */
export type TelemetrySink = {
  report(rendererId: string, panelType: string, stats: RendererDebugStats, fps: number): void
  clear(rendererId: string): void
}

/** 默认遥测汇：两个方法都是 no-op，保证包在没有宿主接线时依然能独立工作 */
export const NOOP_TELEMETRY: TelemetrySink = {
  report() {},
  clear() {},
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

/** 供渲染器方便地读取当前浏览器堆内存占用提示；SSR/不支持时返回 null，不抛错 */
export function readMemoryHint(): number | null {
  if (typeof performance === 'undefined') return null
  const mem = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
  return typeof mem?.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : null
}
