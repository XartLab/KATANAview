// 图表动效的基本件。参数照 OpenMarket 图表引擎的默认值（2026-10-06 从其设置表读出）：
// 拖动惯性 panFriction 12 / 甩动速度 18–3000 px/s；滚轮缩放缓动 21.5；价格轴自动缩放缓动 20；
// 实时 K 线：1 秒周期开高低收 200ms 线性补间，其他周期直接到位（OpenMarket liveCloseTweenMs 默认 0）；
// 现价标签涨跌换色时 200ms 交叉淡化；补历史淡入 160ms；程序滚动 350ms；标记脉冲每 1.5s 一圈、900ms。
// 全部按真实时间算（不按帧），高刷新率显示器自然更顺。

export const MOTION = {
  panFriction: 12,
  minFlingVelocity: 18,
  maxFlingVelocity: 3000,
  zoomEaseRate: 21.5,
  scaleEaseRate: 20,
  liveCandle1sMs: 200,
  labelCrossfadeMs: 200,
  prependRevealMs: 160,
  scrollTweenMs: 350,
  labelFadeMs: 180,
  crossfadeMs: 220,
  pulse: { intervalMs: 1500, durationMs: 900, startRadius: 9, expand: 12, alpha: 0.35, width: 1.5, outerRadius: 6.5, innerRadius: 3.5, glow: 6 },
} as const

/** 一帧最多按 50ms 算：切回标签页、卡顿之后不会一步跳到底。 */
export const frameDt = (ms: number) => Math.min(Math.max(ms, 0), 50) / 1000

/** 指数逼近：每秒按 rate 的速率追目标（时间常数 1/rate 秒）。 */
export function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

export const easeOutCubic = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3

/** 拖动速度：取松手前 100ms 内的位移；松手前停顿超过 50ms 视为静止（不甩）。 */
export class VelocityTracker {
  private samples: { x: number; t: number }[] = []

  reset() { this.samples = [] }

  add(x: number, t: number) {
    this.samples.push({ x, t })
    while (this.samples.length > 2 && t - this.samples[0].t > 100) this.samples.shift()
  }

  /** 像素 / 秒。 */
  velocity(now: number): number {
    const first = this.samples[0]
    const last = this.samples[this.samples.length - 1]
    if (!first || !last || last === first || now - last.t > 50 || last.t === first.t) return 0
    return ((last.x - first.x) / (last.t - first.t)) * 1000
  }
}

/** 松手后的惯性：速度按摩擦指数衰减，低于最小甩动速度就停。 */
export class Fling {
  velocity = 0

  /** 速度不够就不甩，返回是否开始。 */
  start(velocity: number): boolean {
    if (Math.abs(velocity) < MOTION.minFlingVelocity) { this.velocity = 0; return false }
    this.velocity = Math.sign(velocity) * Math.min(Math.abs(velocity), MOTION.maxFlingVelocity)
    return true
  }

  stop() { this.velocity = 0 }

  get active() { return this.velocity !== 0 }

  /** 这一帧要挪的像素。 */
  step(dt: number): number {
    if (!this.active) return 0
    const next = this.velocity * Math.exp(-MOTION.panFriction * dt)
    // 位移取这一帧速度曲线下的面积（v0 − v1）/ 摩擦，帧率高低走的距离一样。
    const dx = (this.velocity - next) / MOTION.panFriction
    this.velocity = Math.abs(next) < MOTION.minFlingVelocity ? 0 : next
    return dx
  }
}

/** 定时补间：从 from 到 to，duration 毫秒，ease-out。 */
export class Tween {
  constructor(readonly from: number, readonly to: number, readonly start: number, readonly duration: number) {}

  progress(now: number) { return this.duration <= 0 ? 1 : Math.min(1, (now - this.start) / this.duration) }
  value(now: number) { return this.from + (this.to - this.from) * easeOutCubic(this.progress(now)) }
  done(now: number) { return this.progress(now) >= 1 }
}

/** 一组带键的东西（刻度标签）出现时淡入、消失时淡出；消失中的继续保留直到淡完。 */
export class Fader<T> {
  private items = new Map<string, { value: T; from: number; to: number; start: number }>()

  constructor(private duration: number = MOTION.labelFadeMs) {}

  private alphaOf(item: { from: number; to: number; start: number }, now: number) {
    const p = this.duration <= 0 ? 1 : Math.min(1, (now - item.start) / this.duration)
    return item.from + (item.to - item.from) * p
  }

  /** 用这一帧应该显示的集合更新。instant：直接到位（第一次显示、换品种）。 */
  sync(entries: readonly (readonly [string, T])[], now: number, instant = false) {
    const keep = new Set<string>()
    for (const [key, value] of entries) {
      keep.add(key)
      const item = this.items.get(key)
      if (!item) this.items.set(key, { value, from: instant ? 1 : 0, to: 1, start: now })
      else {
        item.value = value
        if (item.to !== 1) { item.from = this.alphaOf(item, now); item.to = 1; item.start = now }
      }
    }
    for (const [key, item] of this.items) {
      if (keep.has(key) || item.to === 0) continue
      if (instant) { this.items.delete(key); continue }
      item.from = this.alphaOf(item, now); item.to = 0; item.start = now
    }
  }

  /** 当前要画的（含正在淡出的），带透明度。 */
  entries(now: number): { key: string; value: T; alpha: number }[] {
    const out: { key: string; value: T; alpha: number }[] = []
    for (const [key, item] of this.items) {
      const alpha = this.alphaOf(item, now)
      if (item.to === 0 && alpha <= 0) { this.items.delete(key); continue }
      out.push({ key, value: item.value, alpha })
    }
    return out
  }

  active(now: number) {
    for (const item of this.items.values()) if (now - item.start < this.duration) return true
    return false
  }

  clear() { this.items.clear() }
}
