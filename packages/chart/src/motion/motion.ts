// SPDX-License-Identifier: AGPL-3.0-only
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
  pulse: {
    intervalMs: 1500,
    durationMs: 900,
    startRadius: 9,
    expand: 12,
    alpha: 0.35,
    width: 1.5,
    outerRadius: 6.5,
    innerRadius: 3.5,
    glow: 6,
  },
  /**
   * 动量箭头（OpenMarket momentumArrows，主图默认开）：最新价一次跳动超过可见价格范围的 1%，最新 K 线右侧亮起两个箭头，
   * 涨朝上、跌朝下，800ms 内没有新的同向起势就收起；两个箭头每 1.4 秒依次闪一遍（错开 0.2 个周期），像在往上 / 往下走。
   * 亮起每帧追 18%、收起每帧追 15%（按 60 帧折算）。尺寸单位 v = clamp(每根间距 / 16, 0.85, 2) 个像素。
   */
  momentum: {
    threshold: 0.01,
    holdMs: 800,
    rise: 0.18,
    fall: 0.15,
    cycleMs: 1400,
    stagger: 0.2,
    window: 0.35,
    floor: 0.3,
    gap: 14,
    half: 5,
    height: 3.5,
    spacing: 8,
    offset: 3,
    line: 2.5,
    alpha: 0.85,
  },
  /** 热力图 3D 当前盘口的墙升降：每秒按这个速率逼近（时间常数 50ms，约 150ms 走完九成五；规格 KatanaConsole #58「约 150ms」）。 */
  riseRate: 20,
} as const

/** OpenMarket 的逐帧追赶：perFrame 是 60 帧下每帧追近的比例，换成任意帧间隔 dtMs 也走得一样快。 */
export function chase(current: number, target: number, perFrame: number, dtMs: number): number {
  return current + (target - current) * (1 - (1 - perFrame) ** (dtMs / 16.67))
}

/** 动量箭头的状态：喂最新价和可见价格范围，逐帧给出朝上 / 朝下两组箭头的亮度。 */
export class Momentum {
  direction: -1 | 0 | 1 = 0
  up = 0
  down = 0
  private lastPrice = Number.NaN
  private changedAt = 0

  reset() {
    this.direction = 0
    this.up = 0
    this.down = 0
    this.lastPrice = Number.NaN
  }

  /** 每帧调用。返回是否还要画（两组都暗下去就不画了）。 */
  step(price: number, span: number, now: number, dtMs: number): boolean {
    const spec = MOTION.momentum
    if (price !== this.lastPrice) {
      if (!Number.isNaN(this.lastPrice) && span > 0 && Math.abs(price - this.lastPrice) / span >= spec.threshold) {
        const direction = price > this.lastPrice ? 1 : -1
        if (this.direction !== 0 && direction !== this.direction) {
          this.up = 0
          this.down = 0
        }
        // 同向连续起势不续时间：亮 800ms 后收起，下一次起势再亮。
        if (!(this.direction !== 0 && direction === this.direction)) this.changedAt = now
        this.direction = direction
      }
      this.lastPrice = price
    }
    if (this.direction !== 0 && now - this.changedAt > spec.holdMs) this.direction = 0
    const targetUp = this.direction > 0 ? 1 : 0
    const targetDown = this.direction < 0 ? 1 : 0
    this.up = chase(this.up, targetUp, targetUp > this.up ? spec.rise : spec.fall, dtMs)
    this.down = chase(this.down, targetDown, targetDown > this.down ? spec.rise : spec.fall, dtMs)
    if (this.up < 0.01) this.up = 0
    if (this.up > 0.99) this.up = 1
    if (this.down < 0.01) this.down = 0
    if (this.down > 0.99) this.down = 1
    return this.up > 0 || this.down > 0
  }
}

/** 一帧最多按 50ms 算：切回标签页、卡顿之后不会一步跳到底。 */
export const frameDt = (ms: number) => Math.min(Math.max(ms, 0), 50) / 1000

/** 指数逼近：每秒按 rate 的速率追目标（时间常数 1/rate 秒）。 */
export function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

export const easeOutCubic = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3

/** CSS 的 cubic-bezier(x1, y1, x2, y2)：t 是时间进度 0–1，返回值的进度（按 x 二分解出参数，再取 y）。 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
  return (t) => {
    const x = Math.min(1, Math.max(0, t))
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2
      if (at(x1, x2, mid) < x) lo = mid
      else hi = mid
    }
    return at(y1, y2, (lo + hi) / 2)
  }
}

/** 悬停与按下：@katana-ui/tokens 的 --ease-hover、--dur-hover。 */
export const HOVER = { ms: 120, ease: cubicBezier(0, 0, 0.58, 1) }

/** 0–1 之间朝目标走的补间：目标中途变了从当前值重新起步（可打断，不跳）。 */
export class Ramp {
  private from: number
  private target: number
  private start = 0
  private readonly ms: number
  private readonly ease: (t: number) => number
  constructor(value: number, ms: number, ease: (t: number) => number) {
    this.ms = ms
    this.ease = ease
    this.from = value
    this.target = value
  }
  set(target: number, now: number) {
    if (target === this.target) return
    this.from = this.value(now)
    this.target = target
    this.start = now
  }
  value(now: number): number {
    const t = this.ms > 0 ? (now - this.start) / this.ms : 1
    return t >= 1 ? this.target : this.from + (this.target - this.from) * this.ease(t)
  }
  moving(now: number): boolean {
    return this.value(now) !== this.target
  }
}

/**
 * 弹簧（@katana-ui/tokens 的 motion.tokens.json：snappy 刚度 520、阻尼 38、质量 0.8，阻尼比约 0.93，几乎不过冲）：
 * 按 dt 秒走一步，一步拆成不超过 4ms 的小步积分；离目标与速度都够小时到位，返回 false。
 */
export const SNAPPY = { stiffness: 520, damping: 38, mass: 0.8 }
export function springStep(
  state: { value: number; velocity: number },
  target: number,
  spring: { stiffness: number; damping: number; mass: number },
  dt: number,
  rest = 0.002,
): boolean {
  const steps = Math.max(1, Math.ceil(dt / 0.004))
  for (let i = 0; i < steps; i += 1) {
    const h = dt / steps
    const force = -spring.stiffness * (state.value - target) - spring.damping * state.velocity
    state.velocity += (force / spring.mass) * h
    state.value += state.velocity * h
  }
  if (Math.abs(state.value - target) < rest && Math.abs(state.velocity) < rest * 10) {
    state.value = target
    state.velocity = 0
    return false
  }
  return true
}

/** 拖动速度：取松手前 100ms 内的位移；松手前停顿超过 50ms 视为静止（不甩）。 */
export class VelocityTracker {
  private samples: { x: number; t: number }[] = []

  reset() {
    this.samples = []
  }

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
    if (Math.abs(velocity) < MOTION.minFlingVelocity) {
      this.velocity = 0
      return false
    }
    this.velocity = Math.sign(velocity) * Math.min(Math.abs(velocity), MOTION.maxFlingVelocity)
    return true
  }

  stop() {
    this.velocity = 0
  }

  get active() {
    return this.velocity !== 0
  }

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
  readonly from: number
  readonly to: number
  readonly start: number
  readonly duration: number
  constructor(from: number, to: number, start: number, duration: number) {
    this.from = from
    this.to = to
    this.start = start
    this.duration = duration
  }

  progress(now: number) {
    return this.duration <= 0 ? 1 : Math.min(1, (now - this.start) / this.duration)
  }
  value(now: number) {
    return this.from + (this.to - this.from) * easeOutCubic(this.progress(now))
  }
  done(now: number) {
    return this.progress(now) >= 1
  }
}

/** 一组带键的东西（刻度标签）出现时淡入、消失时淡出；消失中的继续保留直到淡完。 */
export class Fader<T> {
  private items = new Map<string, { value: T; from: number; to: number; start: number }>()

  private duration: number
  constructor(duration: number = MOTION.labelFadeMs) {
    this.duration = duration
  }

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
        if (item.to !== 1) {
          item.from = this.alphaOf(item, now)
          item.to = 1
          item.start = now
        }
      }
    }
    for (const [key, item] of this.items) {
      if (keep.has(key) || item.to === 0) continue
      if (instant) {
        this.items.delete(key)
        continue
      }
      item.from = this.alphaOf(item, now)
      item.to = 0
      item.start = now
    }
  }

  /** 当前要画的（含正在淡出的），带透明度。 */
  entries(now: number): { key: string; value: T; alpha: number }[] {
    const out: { key: string; value: T; alpha: number }[] = []
    for (const [key, item] of this.items) {
      const alpha = this.alphaOf(item, now)
      if (item.to === 0 && alpha <= 0) {
        this.items.delete(key)
        continue
      }
      out.push({ key, value: item.value, alpha })
    }
    return out
  }

  /** 有没有在淡的：一出现就到位的（instant）从头到尾是满的，不算，免得它白白续上一段时间的逐帧重画。 */
  active(now: number) {
    for (const item of this.items.values()) if (item.from !== item.to && now - item.start < this.duration) return true
    return false
  }

  clear() {
    this.items.clear()
  }
}
