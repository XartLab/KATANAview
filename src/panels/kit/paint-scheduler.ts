// 画图 Worker 里的调度器：全局只挂一个帧回调，同一帧里的重画请求合并，只画标了脏、看得见的面板（照 Perspective 的
// viewer-charts：一个合并的 rAF，图表包决策记录 0006）。没有脏的面板就不挂帧，空闲时不占 CPU。
// 帧来源可注入：Worker 里用 requestAnimationFrame（专用 Worker 有），测试用手动推进的假帧。
// 每帧末尾调一次 after（共用 GPU 舞台在这时画：这一帧里所有画家都更新完了，层的画面跟各自的文字层对得上）。

export type FrameSource = (callback: () => void) => void

type Job = { kind: string; draw: () => void; dirty: boolean; dirtyAt: number; visible: boolean }

/** 每种面板最多留几个延迟样本（够算 p95，又不无限长）。 */
const MAX_SAMPLES = 2000

export class PaintScheduler {
  private readonly jobs = new Map<number, Job>()
  private pending = false
  /** 正在跑这一帧：这时要帧（例：GPU 舞台的层画面变了）不用另挂一帧，帧末尾的 after 会处理。 */
  private running = false
  private samples: Record<string, number[]> = {}
  /** 上一帧开始的时刻：记帧间隔（kind 'frame'），一直有东西在动（拖动、缩放）时就是实际帧率。 */
  private lastFrame: number | null = null

  constructor(private readonly frame: FrameSource, private readonly now: () => number, private readonly after: () => void = () => {}) {}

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

  /** 没有面板脏、但帧末尾的事要做（GPU 舞台换了尺寸、层挪了位置）：要一帧；正在帧里就不用，帧末尾会做。 */
  requestFrame(): void {
    if (!this.running) this.schedule()
  }

  /** 记一个耗时样本（毫秒），例：共用 GPU 舞台每画一次花了多久（kind 'stage'）。 */
  record(kind: string, ms: number): void {
    const list = (this.samples[kind] ??= [])
    list.push(ms)
    if (list.length > MAX_SAMPLES) list.shift()
  }

  /**
   * 取样本（毫秒），reset 时清空：每种面板「标脏到画完」的延迟（kind）与画一次的耗时（kind.draw）、帧间隔（frame，
   * 空闲时不出帧，两帧隔得长只说明中间没东西要画），加上 record 记的。
   */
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
    const start = this.now()
    if (this.lastFrame !== null) this.record('frame', start - this.lastFrame)
    this.lastFrame = start
    this.running = true
    for (const job of this.jobs.values()) {
      if (!job.dirty || !job.visible) continue
      job.dirty = false
      const begin = this.now()
      job.draw()
      const end = this.now()
      this.record(job.kind, end - job.dirtyAt)
      this.record(`${job.kind}.draw`, end - begin)
    }
    this.after()
    this.running = false
  }
}
