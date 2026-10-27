// SPDX-License-Identifier: LicenseRef-KoiPond-Attribution
// 上游路径：src/app/components/koi-pond/world.ts，取自 2233admin/portfolio@3d8c838（基底是 Dao-Ho/Design-Portfolio）；本地改动见 README.md。
import { angleDiff, clamp, TAU } from './math'
import { bodyHalfWidth } from './shape'

export const KOI_NODES = 20
export const RIPPLE_SPEED = 52
/** 九鲤（风水的传统说法）：八条红白一条乌鲤，数目固定，不随屏幕大小变。 */
export const KOI_COUNT = 9

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export type Box = { left: number; top: number; right: number; bottom: number }

/** `ogon` is the golden koi (Yamabuki Ogon): never drawn at random, only by `goldenChance` or `spawnGolden`. */
export type Variety = 'kohaku' | 'sanke' | 'tancho' | 'karasu' | 'ogon'

const VARIETY_WEIGHTS: [Variety, number][] = [
  ['kohaku', 3],
  ['sanke', 2],
  ['tancho', 1],
]
const TOTAL_WEIGHT = VARIETY_WEIGHTS.reduce((sum, [, w]) => sum + w, 0)

function pickVariety(random: () => number): Variety {
  let r = random() * TOTAL_WEIGHT
  for (const [variety, weight] of VARIETY_WEIGHTS) {
    r -= weight
    if (r <= 0) return variety
  }
  return 'kohaku'
}

/** A koi in mid-leap; see `World.leap`. */
export interface Leap {
  /** Seconds since take-off. */
  age: number
  /** Which way the body bows, +1 or -1. */
  side: 1 | -1
}

export interface Koi {
  id: number
  variety: Variety
  length: number
  /** Spine positions, snout first: [x0, y0, x1, y1, ...]. */
  nodes: Float32Array
  heading: number
  speed: number
  phase: number
  /** Smoothed angular velocity, used to splay the fins into turns. */
  turn: number
  wander: number
  /** How strongly this koi swims over to the cursor. */
  curiosity: number
  /** 0.5 deep and dim to 1 just under the surface. */
  depth: number
  depthTarget: number
  depthMax: number
  nextDive: number
  nextSurface: number
  /** When a koi swimming near the surface next sends a small ring off its tail. */
  nextWake: number
  /** 1 just after food hits the water nearby, fading: the koi sprints and turns harder while it lasts. */
  rush: number
  /** The pellet this koi is going for. It sticks with it so a burst of clicks doesn't yank it around. */
  food: Pellet | null
  /** Tail-beat intensity: koi swim in bursts of beats, then coast with the tail still. */
  beat: number
  burstUntil: number
  nextBurst: number
  /** 当前巡游的目标点（可在画面外）与换下一个目标的时刻。 */
  goalX: number
  goalY: number
  nextGoal: number
  /** Phase of the pectoral fins, which scull gently while the koi coasts or hovers. */
  finPhase: number
  /** 1 right after a fright, fading as the koi calms down. */
  startle: number
  fleeX: number
  fleeY: number
  /** How far the mouth is open, as the koi closes in on food. */
  gulp: number
  /** Set while the koi is out of the water. */
  leap: Leap | null
}

export interface Pellet {
  x: number
  y: number
  born: number
  /** Seconds after `born` that it hits the water; until then it's falling and koi can't eat it. */
  landAt: number
  landed: boolean
  /** Slow drift once it's floating. */
  vx: number
  vy: number
}

/** The moment a koi takes a pellet, drawn as a brief flash where it happened. */
export interface Bite {
  x: number
  y: number
  born: number
  /** Drawn in bright gold instead of water white. */
  gold?: boolean
  /** Omitted for the small flash of a bite. Larger values are splashes, drawn as a crown of droplets that many cells wide. */
  size?: number
}

/** The shock wave `World.splash` sends out: a front that races from (x, y) to past the farthest corner. */
export interface Wave {
  x: number
  y: number
  born: number
  duration: number
  /** The radius the front reaches at the end, a little past the farthest corner. */
  maxR: number
  /** Koi the front has already shoved, so each is pushed once. */
  pushed: Set<Koi>
}

export interface Ripple {
  x: number
  y: number
  born: number
  strength: number
}

const push = { x: 0, y: 0 }

/** Sum of pushes away from every box within `margin` of (x, y), each scaled 0..1 by closeness. */
function repel(boxes: Box[], x: number, y: number, margin: number, out: { x: number; y: number }) {
  out.x = 0
  out.y = 0
  for (const b of boxes) {
    let ox = x - clamp(x, b.left, b.right)
    let oy = y - clamp(y, b.top, b.bottom)
    let d = Math.hypot(ox, oy)
    if (d > margin) continue
    if (d < 1e-3) {
      // Inside the box: head for the nearest edge.
      const edges = [b.left - x, x - b.right, b.top - y, y - b.bottom]
      const nearest = edges.indexOf(Math.max(...edges))
      ox = nearest === 0 ? -1 : nearest === 1 ? 1 : 0
      oy = nearest === 2 ? -1 : nearest === 3 ? 1 : 0
      d = 0
    }
    const len = Math.hypot(ox, oy) || 1
    out.x += (ox / len) * (1 - d / margin)
    out.y += (oy / len) * (1 - d / margin)
  }
  return out
}

export const PELLET_LIFE = 14
export const BITE_LIFE = 0.45
/** Splashes (bites with a `size`) hang in the air longer than the flash of a bite. */
export const SPLASH_LIFE = 0.8
/** Seconds the splash front takes to cross the pond. */
export const WAVE_DURATION = 0.8
/** Seconds a leap lasts, from take-off to landing. */
export const LEAP_DURATION = 1.1
/** The spine node a leap is centred on: the middle of the body. */
export const LEAP_MID = (KOI_NODES - 1) >> 1
/** Seconds between automatic leaps are drawn from this range. */
const AUTO_LEAP_EVERY: [number, number] = [25, 60]
const RUSH_RANGE = 650
const FEED_CALM = 2
/** Uneaten pellets start to sink this many seconds in, fading out by PELLET_LIFE. */
export const PELLET_SINK = 9
const THROW_RADIUS = 34
const STARTLE_SPEED = 1100
const MAX_PELLETS = 24

export class World {
  width = 0
  height = 0
  time = 0
  koi: Koi[] = []
  pellets: Pellet[] = []
  bites: Bite[] = []
  /** The splash front crossing the pond, if `splash` has been called. It stays once finished. */
  wave: Wave | null = null
  /** When true, a koi near the surface leaps every 25 to 60 seconds. Off by default. */
  autoLeap = false
  private nextLeap = -1
  /** Moving the mouse to throw food isn't a threat, so swipes don't startle koi for a moment after a throw. */
  private lastFeed = -Infinity
  ripples: Ripple[] = []
  pointer = { x: 0, y: 0, speed: 0, active: false }
  /** Page content the koi steer around, in canvas space. */
  avoid: Box[] = []
  /** A temporary attraction point set by `gather`: koi near it swim up and circle, like they do around the cursor. */
  private lure: { x: number; y: number; until: number } | null = null
  /** 0..1 persistent unrest set by `setUnease`: koi stay deeper, swim slower and ignore the cursor. */
  private unease = 0
  /** Where the pond huddles while uneasy (set by `settle`). */
  private huddle: { x: number; y: number } | null = null

  /** Chance that a new pond also holds a golden koi; 0 never draws from the random source. */
  goldenChance: number
  /** The source of every random draw except the golden roll; `Math.random` unless the caller injects one. */
  private random: () => number
  /** The golden-koi roll uses its own generator so `random`, and with it the school, is left untouched. */
  private goldenRoll: () => number

  constructor(options: { goldenChance?: number; goldenSeed?: number; random?: () => number } = {}) {
    this.goldenChance = options.goldenChance ?? 1 / 50
    this.random = options.random ?? Math.random
    let a = (options.goldenSeed ?? Date.now() ^ Math.round(performance.now() * 1000)) >>> 0
    this.goldenRoll = () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  private rand(lo: number, hi: number) {
    return lo + this.random() * (hi - lo)
  }

  resize(width: number, height: number) {
    const first = this.width === 0
    this.width = width
    this.height = height
    if (first) this.seed()
  }

  private seed() {
    const { width: W, height: H } = this
    const minSide = Math.min(W, H)
    const baseLength = clamp(minSide * 0.5, 170, 420)
    this.koi = []
    for (let i = 0; i < KOI_COUNT; i++) {
      const length = baseLength * this.rand(0.55, 0.85)
      const depthMax = 1
      // 开场一半在画面外（奇数号鱼，左或右，头朝池心游进来），画面里不挤（用户 2026-10-28 定）；其余整条鱼都在画面里、头朝池心。
      // 画面内的先挑身体中点，朝向取「朝池心」偏左右各 0.9 弧度以内，再把中点推到头和尾都进得来的地方。
      if (i % 2 === 1) {
        const x = this.random() < 0.5 ? -length * 0.9 : W + length * 0.9
        const y = this.rand(H * 0.1, H * 0.9)
        const heading = Math.atan2(H / 2 - y, W / 2 - x) + ((this.rand(0, TAU) - Math.PI) / Math.PI) * 0.4
        this.koi.push(this.makeKoi(i + 1, length, depthMax, heading, x, y))
        continue
      }
      const cx = this.rand(W * 0.1, W * 0.9)
      const cy = this.rand(H * 0.1, H * 0.9)
      const heading = Math.atan2(H / 2 - cy, W / 2 - cx) + ((this.rand(0, TAU) - Math.PI) / Math.PI) * 0.9
      const half = (length / 2) * 1.02
      const spanX = Math.abs(Math.cos(heading)) * half + 4
      const spanY = Math.abs(Math.sin(heading)) * half + 4
      const mx = spanX * 2 < W ? clamp(cx, spanX, W - spanX) : W / 2
      const my = spanY * 2 < H ? clamp(cy, spanY, H - spanY) : H / 2
      this.koi.push(
        this.makeKoi(
          i + 1,
          length,
          depthMax,
          heading,
          mx + (Math.cos(heading) * length) / 2,
          my + (Math.sin(heading) * length) / 2,
        ),
      )
    }
    // 乌鲤是最后一条；金鲤出现时换掉一条红白，不加条，池里始终九条。
    this.koi[KOI_COUNT - 1].variety = 'karasu'
    if (this.goldenChance > 0 && this.goldenRoll() < this.goldenChance) this.addGolden()
  }

  private makeKoi(id: number, length: number, depthMax: number, heading: number, x: number, y: number): Koi {
    const nodes = new Float32Array(KOI_NODES * 2)
    const seg = length / (KOI_NODES - 1)
    for (let n = 0; n < KOI_NODES; n++) {
      nodes[n * 2] = x - Math.cos(heading) * seg * n
      nodes[n * 2 + 1] = y - Math.sin(heading) * seg * n
    }
    return {
      id,
      variety: pickVariety(this.random),
      length,
      nodes,
      heading,
      speed: 20,
      phase: this.rand(0, TAU),
      turn: 0,
      wander: 0,
      curiosity: this.rand(0.35, 1),
      depth: this.rand(0.5, depthMax),
      depthTarget: this.rand(0.5, depthMax),
      depthMax,
      nextDive: this.rand(6, 18),
      nextSurface: this.rand(3, 14),
      nextWake: this.rand(0, 2),
      beat: 0,
      rush: 0,
      food: null,
      burstUntil: 0,
      nextBurst: this.rand(0, 3),
      goalX: x,
      goalY: y,
      nextGoal: this.rand(0, 10),
      finPhase: this.rand(0, TAU),
      startle: 0,
      fleeX: 0,
      fleeY: 0,
      gulp: 0,
      leap: null,
    }
  }

  private addGolden(avoidContent = false) {
    const { width: W, height: H } = this
    // 换掉一条红白（不换乌鲤）：新鱼接它的编号，放到下面挑好的位置。
    const redWhite = this.koi.filter((k) => k.variety !== 'karasu' && k.variety !== 'ogon')
    if (redWhite.length === 0) return null
    const replaced = redWhite[Math.floor(this.goldenRoll() * redWhite.length)]
    const length = clamp(Math.min(W, H) * 0.5, 170, 420) * this.rand(0.7, 0.9)
    // Appears broadside in the lower middle of the pond with room on both sides, so the whole fish is in view.
    const margin = clamp(length * 1.05 + 16, W * 0.2, W * 0.5)
    const place = () => ({ x: this.rand(margin, W - margin), y: this.rand(H * 0.45, H * 0.8) })
    let { x, y } = place()
    for (let tries = 0; avoidContent && tries < 12; tries++) {
      const inside = this.avoid.some(
        (b) => x > b.left - length && x < b.right + length && y > b.top - length && y < b.bottom + length,
      )
      if (!inside) break
      ;({ x, y } = place())
    }
    const heading = (this.random() < 0.5 ? 0 : Math.PI) + this.rand(-0.5, 0.5)
    const fish = this.makeKoi(replaced.id, length, 1, heading, x, y)
    fish.variety = 'ogon'
    // Up near the surface, so the gold catches the light.
    fish.depth = fish.depthTarget = this.rand(0.82, 1)
    this.koi[this.koi.indexOf(replaced)] = fish
    return fish
  }

  /** Add the golden koi now, near the surface. Returns false if the pond already has one (or has no size yet). */
  spawnGolden(): boolean {
    if (this.width === 0 || this.koi.some((k) => k.variety === 'ogon')) return false
    const fish = this.addGolden(true)
    if (!fish) return false
    this.ripples.push({ x: fish.nodes[0], y: fish.nodes[1], born: this.time, strength: 0.5 })
    return true
  }

  /**
   * A click at (x, y) that lands on the golden koi (within the body's half-width plus `cell` px of its spine)
   * startles it away instead of feeding, with a small burst of gold sparks. Returns whether it hit.
   */
  pokeGolden(x: number, y: number, cell: number): boolean {
    for (const k of this.koi) {
      if (k.variety !== 'ogon') continue
      let best = Infinity
      let bestS = 0
      for (let n = 0; n < KOI_NODES - 1; n++) {
        const ax = k.nodes[n * 2]
        const ay = k.nodes[n * 2 + 1]
        const sx = k.nodes[n * 2 + 2] - ax
        const sy = k.nodes[n * 2 + 3] - ay
        const u = clamp(((x - ax) * sx + (y - ay) * sy) / (sx * sx + sy * sy || 1), 0, 1)
        const d = Math.hypot(x - ax - sx * u, y - ay - sy * u)
        if (d < best) {
          best = d
          bestS = (n + u) / (KOI_NODES - 1)
        }
      }
      if (best >= bodyHalfWidth(bestS) * k.length + cell) continue
      k.startle = 1
      k.fleeX = x
      k.fleeY = y
      this.bites.push({ x, y, born: this.time, size: 2, gold: true })
      return true
    }
    return false
  }

  /** A loose handful thrown at (x, y): each pellet lands a beat apart with its own splash, then drifts and sinks. */
  feed(x: number, y: number) {
    this.lastFeed = this.time
    this.ripples.push({ x, y, born: this.time, strength: 0.35 })
    // A full pond takes no more food, rather than dropping old pellets out from under koi already going for them.
    const count = Math.min(5 + Math.floor(this.random() * 3), MAX_PELLETS - this.pellets.length)
    for (let k = 0; k < count; k++) {
      const a = this.rand(0, TAU)
      const r = Math.sqrt(this.random()) * THROW_RADIUS
      const drift = this.rand(2, 6)
      this.pellets.push({
        x: x + Math.cos(a) * r * 1.3,
        y: y + Math.sin(a) * r,
        born: this.time,
        landAt: this.rand(0.15, 0.45),
        landed: false,
        vx: Math.cos(a) * drift,
        vy: Math.sin(a) * drift,
      })
    }
  }

  /** A heartbeat: one ring of the given strength at (x, y). */
  pulse(x: number, y: number, strength = 0.15) {
    this.ripples.push({ x, y, born: this.time, strength })
  }

  /** Draw the koi toward (x, y) for `seconds`: those within range swim up and circle it. Cursor and food outrank it. */
  gather(x: number, y: number, seconds = 4) {
    this.lure = { x, y, until: this.time + seconds }
  }

  /**
   * 断线（风水：鱼不四散）：所有鱼沉到深处，慢慢聚向 (x, y) 附近，直到 `setUnease(0)`。
   * 原来的 `scatter` 是让附近的鱼受惊外逃，改成了这个。
   */
  settle(x: number, y: number) {
    this.huddle = { x, y }
    for (const k of this.koi) {
      k.depthTarget = 0.5
      // Hold the dive for a while before the next random depth is drawn.
      k.nextDive = Math.max(k.nextDive, this.time + 8)
    }
  }

  /**
   * A stone dropped at (x, y): one strong ring and a splash there, and a shock front that crosses the pond in
   * under a second, much faster than any ripple. Each koi it reaches is shoved outward and dives.
   */
  splash(x: number, y: number) {
    const { width: W, height: H } = this
    this.wave = {
      x,
      y,
      born: this.time,
      duration: WAVE_DURATION,
      maxR: Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 48,
      pushed: new Set(),
    }
    this.ripples.push({ x, y, born: this.time, strength: 1 })
    this.bites.push({ x, y, born: this.time, size: 4 })
  }

  /**
   * Throw a koi out of the water for `LEAP_DURATION` seconds: a small ring where it takes off, a big ring and a
   * splash where it lands, and a dive afterwards. With no argument, picks a koi near the surface that isn't busy,
   * else the shallowest one. Koi within one body length of page content (`avoid`) are never picked, since the leap
   * would happen under it. Returns false, doing nothing, if no koi qualifies.
   */
  leap(k?: Koi): boolean {
    const fish = k ?? this.pickLeaper(true) ?? this.pickLeaper(false)
    if (!fish || fish.leap) return false
    const mid = LEAP_MID
    this.ripples.push({ x: fish.nodes[mid * 2], y: fish.nodes[mid * 2 + 1], born: this.time, strength: 0.4 })
    fish.leap = { age: 0, side: this.random() < 0.5 ? -1 : 1 }
    fish.speed = Math.max(fish.speed, (12 + fish.length * 0.05) * 2.2)
    return true
  }

  /** A random koi that is near the surface and calm (`idle`), or else simply the shallowest one not in the air. */
  private pickLeaper(idle: boolean) {
    const free = this.koi.filter((k) => !k.leap && !this.nearContent(k))
    const pool = idle
      ? this.unease === 0
        ? free.filter((k) => k.depth > 0.75 && k.startle === 0 && !k.food && k.rush === 0)
        : []
      : [free.reduce<Koi | null>((best, k) => (!best || k.depth > best.depth ? k : best), null)]
    return pool.length === 0 ? null : idle ? pool[Math.floor(this.random() * pool.length)] : pool[0]
  }

  /** Whether the middle of the koi is within one body length of a content box. */
  private nearContent(k: Koi) {
    const x = k.nodes[LEAP_MID * 2]
    const y = k.nodes[LEAP_MID * 2 + 1]
    return this.avoid.some(
      (b) => x > b.left - k.length && x < b.right + k.length && y > b.top - k.length && y < b.bottom + k.length,
    )
  }

  private stepLeap(k: Koi, leap: Leap, dt: number) {
    leap.age += dt
    // Out of the water the koi is as near the surface as it gets.
    k.depth += (1 - k.depth) * Math.min(1, dt * 6)
    if (leap.age < LEAP_DURATION) return
    k.leap = null
    const mid = LEAP_MID
    const x = k.nodes[mid * 2]
    const y = k.nodes[mid * 2 + 1]
    this.ripples.push({ x, y, born: this.time, strength: 0.9 })
    this.bites.push({ x, y, born: this.time, size: 3 })
    // Back under and down for a few seconds.
    k.depthTarget = 0.5
    k.nextDive = Math.max(k.nextDive, this.time + this.rand(4, 7))
  }

  private stepAutoLeap() {
    if (this.nextLeap < 0) {
      this.nextLeap = this.time + this.rand(...AUTO_LEAP_EVERY)
    } else if (this.time >= this.nextLeap) {
      const k = this.pickLeaper(true)
      if (k) this.leap(k)
      // Nobody suitable right now: look again shortly rather than waiting out another full interval.
      this.nextLeap = this.time + (k ? this.rand(...AUTO_LEAP_EVERY) : 3)
    }
  }

  /** Persistent unrest, 0 (calm) to 1: koi cap their depth near 0.55, slow down by up to 35% and stop following the cursor. */
  setUnease(level: number) {
    this.unease = clamp(level, 0, 1)
    if (this.unease === 0 && this.huddle) {
      // 恢复：聚拢解散，各自重新挑深度，浮上来。
      this.huddle = null
      for (const k of this.koi) k.nextDive = this.time
    }
  }

  step(dt: number) {
    this.time += dt
    this.pointer.speed *= Math.exp(-dt * 8)
    for (const k of this.koi) this.stepKoi(k, dt)
    for (const k of this.koi) if (k.leap) this.stepLeap(k, k.leap, dt)
    if (this.autoLeap) this.stepAutoLeap()
    else this.nextLeap = -1
    if (this.wave) this.stepWave(this.wave)
    const t = this.time
    this.pellets = this.pellets.filter((p) => t - p.born < PELLET_LIFE)
    for (const p of this.pellets) {
      if (!p.landed) {
        if (t - p.born < p.landAt) continue
        p.landed = true
        this.ripples.push({ x: p.x, y: p.y, born: t, strength: 0.1 })
        // The splash is what koi react to: every koi in range turns and bolts for it at once.
        for (const k of this.koi) {
          if (Math.hypot(k.nodes[0] - p.x, k.nodes[1] - p.y) < RUSH_RANGE) k.rush = 1
        }
        continue
      }
      const damp = Math.exp(-dt * 0.2)
      p.vx *= damp
      p.vy *= damp
      p.x += p.vx * dt
      p.y += p.vy * dt
    }
    this.ripples = this.ripples.filter((r) => t - r.born < rippleLife(r))
    this.bites = this.bites.filter((b) => t - b.born < (b.size ? SPLASH_LIFE : BITE_LIFE))
  }

  /** Turn each koi the front has just reached toward the stone and send it down; nobody is startled. */
  private stepWave(wave: Wave) {
    const r = waveRadius(wave, this.time)
    for (const k of this.koi) {
      if (wave.pushed.has(k)) continue
      let near = Infinity
      for (let n = 0; n < KOI_NODES; n++) {
        near = Math.min(near, Math.hypot(k.nodes[n * 2] - wave.x, k.nodes[n * 2 + 1] - wave.y))
      }
      if (near > r) continue
      wave.pushed.add(k)
      // 风水：不把鱼冲散。浪过处鱼转头朝落点、往深处沉，水面合上。
      k.depthTarget = 0.5
      k.nextDive = Math.max(k.nextDive, this.time + 8)
      k.depth = Math.min(k.depth, 0.75)
      const toward = Math.atan2(wave.y - k.nodes[1], wave.x - k.nodes[0])
      k.heading += clamp(angleDiff(k.heading, toward), -0.5, 0.5)
    }
  }

  private stepKoi(k: Koi, dt: number) {
    const { width: W, height: H, pointer, time, unease } = this
    const L = k.length
    const nodes = k.nodes
    const hx = nodes[0]
    const hy = nodes[1]

    let dx = Math.cos(k.heading)
    let dy = Math.sin(k.heading)

    k.wander = clamp(k.wander + (this.random() - 0.5) * dt * 2.4, -0.9, 0.9)
    dx += Math.cos(k.heading + k.wander) * 0.6
    dy += Math.sin(k.heading + k.wander) * 0.6

    const food = this.pickFood(k, hx, hy, Math.max(L * 1.6 + 220, k.rush > 0 ? RUSH_RANGE : 0))

    // A fast swipe close by spooks a koi: it bolts away, then calms down over a couple of seconds.
    // A koi already going for food ignores it; feeding beats fear, and clicking to feed moves the mouse fast.
    const pointerD = Math.hypot(pointer.x - hx, pointer.y - hy)
    const feeding = time - this.lastFeed < FEED_CALM
    if (!food && !feeding && pointer.active && pointer.speed > STARTLE_SPEED && pointerD < L * 0.9) {
      k.startle = 1
      k.fleeX = pointer.x
      k.fleeY = pointer.y
    }
    k.startle = Math.max(0, k.startle - dt * 0.6)
    const fleeing = k.startle > 0.3 && !food

    let chasing = false
    let curious = false
    let lured = false
    let huddling = false
    let closing = 0
    if (fleeing) {
      const ox = hx - k.fleeX
      const oy = hy - k.fleeY
      const d = Math.hypot(ox, oy) || 1
      dx += (ox / d) * 4 * k.startle
      dy += (oy / d) * 4 * k.startle
    } else if (food) {
      const tx = food.x - hx
      const ty = food.y - hy
      const d = Math.hypot(tx, ty) || 1
      dx += (tx / d) * 3
      dy += (ty / d) * 3
      chasing = true
      closing = clamp(1 - d / (L * 1.2), 0, 1)
    } else if (pointer.active && unease === 0) {
      const tx = pointer.x - hx
      const ty = pointer.y - hy
      const d = Math.hypot(tx, ty) || 1
      const range = 300
      if (d < range) {
        // Swim up to the cursor, then circle under it rather than parking.
        const w = k.curiosity * (1 - d / range) * 2.2
        const near = clamp(d / (L * 0.6), 0, 1)
        dx += ((tx / d) * near - (ty / d) * (1 - near)) * w
        dy += ((ty / d) * near + (tx / d) * (1 - near)) * w
        curious = true
      }
    }

    const lure = this.lure
    if (lure && time >= lure.until) this.lure = null
    if (lure && time < lure.until && !fleeing && !food && !curious && unease === 0) {
      const tx = lure.x - hx
      const ty = lure.y - hy
      const d = Math.hypot(tx, ty) || 1
      const range = 0.45 * Math.min(W, H)
      if (d < range) {
        // Unlike the cursor, the lure is far away and short-lived, so its pull doesn't fade to nothing at the rim.
        const w = k.curiosity * (0.5 + 0.5 * (1 - d / range)) * 3.2
        const near = clamp(d / (L * 0.9), 0, 1)
        dx += ((tx / d) * near - (ty / d) * (1 - near)) * w
        dy += ((ty / d) * near + (tx / d) * (1 - near)) * w
        curious = true
        lured = true
      }
    }

    // 断线后的聚拢：慢慢游向锚点，到了附近绕着它转，不外逃。
    const huddle = this.huddle
    if (huddle && unease > 0 && !food) {
      const tx = huddle.x - hx
      const ty = huddle.y - hy
      const d = Math.hypot(tx, ty) || 1
      const w = 4 * unease * clamp(d / (0.25 * Math.min(W, H)), 0.3, 1)
      const near = clamp(d / (L * 0.9), 0, 1)
      dx += ((tx / d) * near - (ty / d) * (1 - near)) * w
      dy += ((ty / d) * near + (tx / d) * (1 - near)) * w
      huddling = true
    }

    for (const other of this.koi) {
      if (other === k) continue
      const ohx = other.nodes[0]
      const ohy = other.nodes[1]
      if (Math.abs(ohx - hx) > L * 2 || Math.abs(ohy - hy) > L * 2) continue
      for (let n = 0; n < KOI_NODES; n += 3) {
        const ox = hx - other.nodes[n * 2]
        const oy = hy - other.nodes[n * 2 + 1]
        const d = Math.hypot(ox, oy)
        // Koi going for food jostle in close, so personal space shrinks and never outweighs the pull.
        const range = (L + other.length) * (food ? 0.12 : 0.28)
        if (d < range && d > 1e-3) {
          const w = (1 - d / range) * 2.4
          dx += (ox / d) * w
          dy += (oy / d) * w
        }
      }
      // Loose shoaling: nearby koi drift the same way.
      if (!chasing && Math.hypot(ohx - hx, ohy - hy) < L * 1.6) {
        dx += Math.cos(other.heading) * 0.18
        dy += Math.sin(other.heading) * 0.18
      }
    }

    // Drift around page content rather than under it; food and the cursor can still lure them across.
    repel(this.avoid, hx, hy, L * 0.4, push)
    dx += push.x * (chasing || curious ? 0.5 : 1.8)
    dy += push.y * (chasing || curious ? 0.5 : 1.8)

    // 鱼可以游出画面再回来（用户 2026-10-28 定，推翻 #1385 的「鱼不出画面」：九条都在画面里太挤）。
    // 九条鱼在比画面大一圈的水里巡游，每条隔一阵换一个目标点，约一半多在画面外；画面内的目标多停一会儿（鱼从外圈游回来就要二三十秒），
    // 长时间平均画面里能看见三四条（1440×900 实测约 3.7，2026-10-28）。
    // 鱼游得慢（横穿一屏约一分钟），所以出画面走离鱼头最近的那条边，目标点在边外 0.75 个外圈宽，在外面多待一会儿。
    const M = L * 2
    if (time > k.nextGoal) {
      if (this.random() < 0.55) {
        const m = Math.min(hx, W - hx, hy, H - hy)
        const o = M * 0.75
        if (m === hx) {
          k.goalX = -o
          k.goalY = clamp(hy + this.rand(-H, H) * 0.3, 0, H)
        } else if (m === W - hx) {
          k.goalX = W + o
          k.goalY = clamp(hy + this.rand(-H, H) * 0.3, 0, H)
        } else if (m === hy) {
          k.goalX = clamp(hx + this.rand(-W, W) * 0.3, 0, W)
          k.goalY = -o
        } else {
          k.goalX = clamp(hx + this.rand(-W, W) * 0.3, 0, W)
          k.goalY = H + o
        }
        k.nextGoal = time + this.rand(20, 35)
      } else {
        k.goalX = clamp(hx + this.rand(-W, W) * 0.35, W * 0.1, W * 0.9)
        k.goalY = clamp(hy + this.rand(-H, H) * 0.35, H * 0.1, H * 0.9)
        k.nextGoal = time + this.rand(30, 45)
      }
    }
    {
      const gx = k.goalX - hx
      const gy = k.goalY - hy
      const gd = Math.hypot(gx, gy) || 1
      const pull = 0.6 * clamp(gd / (L * 2), 0.2, 1)
      dx += (gx / gd) * pull
      dy += (gy / gd) * pull
    }
    // 外圈的软边：出了画面最多再游到外圈边上，然后掉头回来。
    const over = Math.max(-M - hx, hx - W - M, -M - hy, hy - H - M)
    if (over > -L * 0.8) {
      const w = clamp((over + L * 0.8) / (L * 0.6), 0, 1) * 5
      const toX = W / 2 - hx
      const toY = H / 2 - hy
      const d = Math.hypot(toX, toY) || 1
      dx += (toX / d) * w
      dy += (toY / d) * w
    }

    const desired = Math.atan2(dy, dx)
    // Long bodies can't pivot on the spot: the turning circle grows with length.
    const agility =
      (1 + k.rush * 0.6) * Math.min(fleeing ? 3 : chasing ? 1.9 + closing : curious ? 1.2 : 0.7, (k.speed / L) * 4)
    const maxTurn = agility * dt
    const turned = clamp(angleDiff(k.heading, desired), -maxTurn, maxTurn)
    k.heading += turned
    k.turn += (turned / dt - k.turn) * Math.min(1, dt * 3)

    // Burst and coast: a few strong tail beats, then a long glide that bleeds off speed.
    // Chasing or fleeing koi beat without pause.
    if (time > k.nextBurst && time > k.burstUntil) {
      k.burstUntil = time + this.rand(0.7, 1.6)
      k.nextBurst = k.burstUntil + this.rand(1.2, 4)
    }
    const bursting = fleeing || chasing || lured || huddling || time < k.burstUntil || k.leap !== null
    k.beat += ((bursting ? 1 : 0) - k.beat) * Math.min(1, dt * 3)
    // Tail beats near the surface push small rings out behind the koi; gliding or deep koi leave none.
    if (k.beat > 0.6 && k.depth > 0.65 && time > k.nextWake) {
      const tail = (KOI_NODES - 3) * 2
      this.ripples.push({ x: nodes[tail], y: nodes[tail + 1], born: time, strength: 0.25 + 0.2 * k.depth })
      k.nextWake = time + this.rand(0.8, 1.6) / k.beat
    }
    k.rush = Math.max(0, k.rush - dt * 0.7)
    const cruise = 12 + L * 0.05
    // Unrest only slows the unhurried swimming; fleeing and food keep their full speed.
    const calm = cruise * (1 - 0.35 * unease)
    const target =
      (1 + k.rush * 0.8) *
      (fleeing
        ? cruise * 3.2
        : chasing
          ? cruise * (1.9 + closing)
          : bursting
            ? calm * (lured ? 2.4 : huddling ? 1.7 : curious ? 1.6 : 1.35)
            : calm * 0.45)
    k.speed += (target - k.speed) * Math.min(1, dt * (bursting ? 1.6 + k.rush * 3 : 0.35))
    k.phase += dt * (0.6 + k.beat * (2.2 + k.speed / 11))
    k.finPhase += dt * 2.4
    k.gulp += ((chasing && closing > 0.55 ? 1 : 0) - k.gulp) * Math.min(1, dt * 6)

    // Koi drift between the deep and the surface, and rise for food.
    if (time > k.nextDive) {
      k.depthTarget = this.rand(0.5, k.depthMax)
      k.nextDive = time + this.rand(8, 20)
    }
    const depthTarget = unease > 0 ? Math.min(k.depthTarget, lerp(k.depthMax, 0.55, unease)) : k.depthTarget
    k.depth += ((chasing ? 1 : depthTarget) - k.depth) * Math.min(1, dt * (chasing ? 0.8 : 0.15))

    nodes[0] += Math.cos(k.heading) * k.speed * dt
    nodes[1] += Math.sin(k.heading) * k.speed * dt
    // 掉头来不及时的最后一道墙：头和身子的每个节点都不出外圈 [-M, W+M]（正常游动碰不到它）。
    nodes[0] = clamp(nodes[0], -M, W + M)
    nodes[1] = clamp(nodes[1], -M, H + M)

    const seg = L / (KOI_NODES - 1)
    const maxBend = 0.16
    let prevAngle = k.heading + Math.PI
    for (let n = 1; n < KOI_NODES; n++) {
      const px = nodes[(n - 1) * 2]
      const py = nodes[(n - 1) * 2 + 1]
      let angle = Math.atan2(nodes[n * 2 + 1] - py, nodes[n * 2] - px)
      angle = prevAngle + clamp(angleDiff(prevAngle, angle), -maxBend, maxBend)
      nodes[n * 2] = clamp(px + Math.cos(angle) * seg, -M, W + M)
      nodes[n * 2 + 1] = clamp(py + Math.sin(angle) * seg, -M, H + M)
      prevAngle = angle
    }

    const mouthR = L * 0.08 + 6
    const before = this.pellets.length
    this.pellets = this.pellets.filter(
      (p) => !p.landed || (p.x - nodes[0]) ** 2 + (p.y - nodes[1]) ** 2 > mouthR * mouthR,
    )
    if (this.pellets.length < before) {
      this.ripples.push({ x: nodes[0], y: nodes[1], born: time, strength: 0.6 })
      this.bites.push({ x: nodes[0], y: nodes[1], born: time })
      k.nextSurface = time + this.rand(6, 16)
    } else if (time > k.nextSurface) {
      this.ripples.push({ x: nodes[0], y: nodes[1], born: time, strength: 0.3 })
      k.nextSurface = time + this.rand(8, 20)
    }
  }

  /** Keep the current target while it lasts; only switch for a pellet less than half as far away. */
  private pickFood(k: Koi, x: number, y: number, range: number) {
    if (k.food && !this.pellets.includes(k.food)) k.food = null
    const nearest = this.nearestPellet(x, y, range)
    if (!k.food) return (k.food = nearest)
    const current = Math.hypot(k.food.x - x, k.food.y - y)
    if (current > range * 1.3) k.food = nearest
    else if (nearest && Math.hypot(nearest.x - x, nearest.y - y) < current * 0.5) k.food = nearest
    return k.food
  }

  private nearestPellet(x: number, y: number, range: number) {
    let best: Pellet | null = null
    let bestD = range * range
    for (const p of this.pellets) {
      if (!p.landed) continue
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    return best
  }
}

/** Progress of the splash front, 0 at the drop to 1 once it has crossed the pond. */
export function waveProgress(w: Wave, time: number) {
  return clamp((time - w.born) / w.duration, 0, 1)
}

/** Radius of the splash front: fast at first, easing out (power 1.7) to `maxR`. */
export function waveRadius(w: Wave, time: number) {
  const p = waveProgress(w, time)
  return w.maxR * (1 - (1 - p) ** 1.7)
}

/** How high above the water a leaping koi is, 0 to 1 and back, for `age` seconds into the leap. */
export function leapHeight(age: number) {
  return Math.sin(Math.PI * clamp(age / LEAP_DURATION, 0, 1))
}

export function rippleLife(r: Ripple) {
  return 2.2 + r.strength * 1.6
}
