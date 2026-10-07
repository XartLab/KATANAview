// 画图 Worker 里的调度器：全局只挂一个帧回调，同一帧里的重画请求合并，只画标了脏、看得见的面板（照 Perspective 的
// viewer-charts：一个合并的 rAF，图表包决策记录 0006）。没有脏的面板就不挂帧，空闲时不占 CPU。
// 帧来源可注入：Worker 里用 requestAnimationFrame（专用 Worker 有），测试用手动推进的假帧。

export type FrameSource = (callback: () => void) => void

type Job = { kind: string; draw: () => void; dirty: boolean; dirtyAt: number; visible: boolean }

/** 每种面板最多留几个延迟样本（够算 p95，又不无限长）。 */
const MAX_SAMPLES = 2000

export class PaintScheduler {
  private readonly jobs = new Map<number, Job>()
  private pending = false
  private samples: Record<string, number[]> = {}

  constructor(private readonly frame: FrameSource, private readonly now: () => number) {}

  add(id: number, kind: string, draw: () => void): void {
    this.jobs.set(id, { kind, draw, dirty: false, dirtyAt: 0, visible: true })
    this.invalidate(id)
  }

  remove(id: number): void {
    this.jobs.delete(id)
  }

  /** 标脏；已经脏了就不改起点，延迟从第一次标脏算。 */
  invalidate(id: number): void {
    const job = this.jobs.get(id)
    if (!job) return
    if (!job.dirty) { job.dirty = true; job.dirtyAt = this.now() }
    if (job.visible) this.schedule()
  }

  invalidateAll(): void {
    for (const id of this.jobs.keys()) this.invalidate(id)
  }

  /** 看不见的面板不画；重新看得见时，攒下的脏在下一帧画掉。 */
  setVisible(id: number, visible: boolean): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.visible = visible
    if (visible && job.dirty) this.schedule()
  }

  /** 取延迟样本（标脏到画完，毫秒），reset 时清空。 */
  takeSamples(reset: boolean): Record<string, number[]> {
    const out = this.samples
    if (reset) this.samples = {}
    return out
  }

  private schedule(): void {
    if (this.pending) return
    this.pending = true
    this.frame(() => this.run())
  }

  private run(): void {
    this.pending = false
    for (const job of this.jobs.values()) {
      if (!job.dirty || !job.visible) continue
      job.dirty = false
      job.draw()
      const list = (this.samples[job.kind] ??= [])
      list.push(this.now() - job.dirtyAt)
      if (list.length > MAX_SAMPLES) list.shift()
    }
  }
}
