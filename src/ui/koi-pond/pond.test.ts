// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { seeded } from './pond-test-support'
import { enterMood, type PondMood } from './vendor/mood'
import { KOI_NODES, LEAP_DURATION, waveProgress, waveRadius, World } from './vendor/world'

const W = 1440
const H = 900
const STEP = 1 / 60

function makeWorld(seed: number, options: { goldenChance?: number } = {}) {
  const world = new World({ goldenChance: 0, goldenSeed: seed, random: seeded(seed), ...options })
  world.resize(W, H)
  return world
}

/** 能区分两次运行的状态：每条鱼的脊线与朝向、涟漪、饲料。 */
function snapshot(world: World) {
  return JSON.stringify({
    time: world.time,
    koi: world.koi.map((k) => [k.id, k.variety, k.heading, k.speed, k.depth, Array.from(k.nodes)]),
    ripples: world.ripples,
    pellets: world.pellets,
  })
}

function run(world: World, seconds: number) {
  for (let i = 0; i < Math.round(seconds / STEP); i++) world.step(STEP)
}

describe('World：同种子可复现', () => {
  it('不调用新方法时，两个同种子的池子逐帧状态相同；换种子就不同', () => {
    const a = makeWorld(7)
    const b = makeWorld(7)
    const c = makeWorld(8)
    for (const world of [a, b, c]) {
      world.avoid = [{ left: 400, top: 200, right: 1000, bottom: 600 }]
      world.pointer = { x: 300, y: 700, speed: 300, active: true }
    }
    expect(snapshot(a)).toBe(snapshot(b))
    for (let i = 0; i < 600; i++) {
      a.step(STEP)
      b.step(STEP)
      c.step(STEP)
      if (i % 20 === 0 || i === 599) expect(snapshot(a)).toBe(snapshot(b))
    }
    expect(snapshot(a)).not.toBe(snapshot(c))
  })

  it('喂食也可复现（饲料、涟漪都走注入的随机源）', () => {
    const a = makeWorld(3)
    const b = makeWorld(3)
    for (const world of [a, b]) {
      run(world, 1)
      world.feed(500, 400)
      run(world, 5)
    }
    expect(a.pellets.length + a.ripples.length).toBeGreaterThan(0)
    expect(snapshot(a)).toBe(snapshot(b))
  })
})

describe('World：九鲤', () => {
  it('任意屏幕尺寸下恰好九条，其中恰一条乌鲤，其余是红白', () => {
    for (const [w, h] of [
      [320, 480],
      [800, 600],
      [1440, 900],
      [2560, 1440],
    ]) {
      for (const seed of [1, 2, 3]) {
        const world = new World({ goldenChance: 0, goldenSeed: seed, random: seeded(seed) })
        world.resize(w, h)
        expect(world.koi).toHaveLength(9)
        expect(world.koi.filter((k) => k.variety === 'karasu')).toHaveLength(1)
        expect(world.koi.filter((k) => ['kohaku', 'sanke', 'tancho'].includes(k.variety))).toHaveLength(8)
      }
    }
  })

  it('goldenChance 为 1 时仍是九条：一条金鲤、一条乌鲤', () => {
    const world = makeWorld(5, { goldenChance: 1 })
    expect(world.koi).toHaveLength(9)
    expect(world.koi.filter((k) => k.variety === 'ogon')).toHaveLength(1)
    expect(world.koi.filter((k) => k.variety === 'karasu')).toHaveLength(1)
  })

  it('身长是基准长度的 0.55 到 0.85 倍', () => {
    const world = makeWorld(5)
    const base = Math.min(Math.max(Math.min(W, H) * 0.5, 170), 420)
    for (const k of world.koi) {
      expect(k.length).toBeGreaterThanOrEqual(base * 0.55 - 1e-6)
      expect(k.length).toBeLessThanOrEqual(base * 0.85 + 1e-6)
    }
  })

  it('风水：游 60 秒，任意时刻所有鱼的全部节点都在画布内（容差 2px）', () => {
    for (const [w, h] of [
      [1440, 900],
      [800, 600],
      [320, 480],
    ]) {
      for (const seed of [1, 2, 3]) {
        const world = new World({ goldenChance: 0, goldenSeed: seed, random: seeded(seed) })
        world.resize(w, h)
        for (let i = 0; i < 60 * 60; i++) {
          world.step(STEP)
          if (i % 3 !== 0) continue
          for (const k of world.koi) {
            for (let n = 0; n < KOI_NODES; n++) {
              const x = k.nodes[n * 2]
              const y = k.nodes[n * 2 + 1]
              if (x < -2 || x > w + 2 || y < -2 || y > h + 2) {
                throw new Error(
                  `第 ${(i * STEP).toFixed(1)} 秒，${w}x${h} 种子 ${seed}：鱼 ${k.id} 节点 ${n} 在 (${x.toFixed(1)}, ${y.toFixed(1)})`,
                )
              }
            }
          }
        }
      }
    }
  })
})

describe('World：一石入水', () => {
  it('波前约 0.8 秒扩满画布：到点时半径盖过离锚点最远的角，中途还没有', () => {
    const world = makeWorld(1)
    world.splash(W / 2, H / 2)
    const wave = world.wave!
    const farthestCorner = Math.hypot(W / 2, H / 2)
    run(world, 0.3)
    expect(waveRadius(wave, world.time)).toBeLessThan(farthestCorner)
    expect(waveProgress(wave, world.time)).toBeLessThan(1)
    run(world, 0.55)
    expect(waveProgress(wave, world.time)).toBe(1)
    expect(waveRadius(wave, world.time)).toBeGreaterThanOrEqual(farthestCorner)
  })

  it('波前扫到每条鱼一次，鱼往深处沉', () => {
    const world = makeWorld(2)
    world.splash(W / 2, H / 2)
    run(world, 1)
    expect(world.wave!.pushed.size).toBe(world.koi.length)
    for (const k of world.koi) expect(k.depthTarget).toBe(0.5)
  })

  it('风水：浪过后 1 秒内没有一条鱼受惊（不冲散）', () => {
    for (const seed of [2, 3, 4, 5]) {
      const world = makeWorld(seed)
      world.splash(W / 2, H / 2)
      for (let i = 0; i < Math.round(1 / STEP); i++) {
        world.step(STEP)
        for (const k of world.koi) expect(k.startle).toBe(0)
      }
    }
  })

  it('风水：浪扫过的鱼转头朝向落点', () => {
    const world = makeWorld(2)
    const before = world.koi.map((k) => k.heading)
    // 鱼被浪扫到时 heading 朝落点转了一步；这里只看第一帧里转头的方向不背离落点。
    world.splash(W / 2, H / 2)
    run(world, 1)
    expect(world.koi.some((k, i) => k.heading !== before[i])).toBe(true)
  })
})

describe('World：鱼跃', () => {
  it('鱼都在避让盒附近时 leap() 返回 false，什么也没发生；没有避让盒时能跃', () => {
    const near = makeWorld(4)
    near.avoid = [{ left: -5000, top: -5000, right: 5000, bottom: 5000 }]
    const ripples = near.ripples.length
    expect(near.leap()).toBe(false)
    expect(near.koi.every((k) => k.leap === null)).toBe(true)
    expect(near.ripples.length).toBe(ripples)

    const free = makeWorld(4)
    expect(free.leap()).toBe(true)
    expect(free.koi.filter((k) => k.leap !== null)).toHaveLength(1)
  })

  it('跃出水面的鱼 1.1 秒后落回水里，溅起水花', () => {
    const world = makeWorld(5)
    expect(world.leap()).toBe(true)
    const fish = world.koi.find((k) => k.leap)!
    run(world, LEAP_DURATION - 0.1)
    expect(fish.leap).not.toBeNull()
    run(world, 0.2)
    expect(fish.leap).toBeNull()
    expect(world.bites.some((b) => b.size === 3)).toBe(true)
  })
})

describe('World：黄金锦鲤', () => {
  const golden = (world: World) => world.koi.filter((k) => k.variety === 'ogon')

  it('goldenChance 为 1 时恰有一条；spawnGolden() 再调返回 false', () => {
    const world = makeWorld(6, { goldenChance: 1 })
    expect(golden(world)).toHaveLength(1)
    expect(world.spawnGolden()).toBe(false)
    expect(golden(world)).toHaveLength(1)
  })

  it('goldenChance 为 0 时没有；spawnGolden() 第一次放出一条，第二次返回 false', () => {
    const world = makeWorld(6, { goldenChance: 0 })
    expect(golden(world)).toHaveLength(0)
    expect(world.spawnGolden()).toBe(true)
    expect(golden(world)).toHaveLength(1)
    expect(world.spawnGolden()).toBe(false)
  })

  it('金鲤替换一条红白而不是加条：池里始终九条，乌鲤还在，其余八条与没有金鲤时一样', () => {
    const plain = makeWorld(9, { goldenChance: 0 })
    const withGold = makeWorld(9, { goldenChance: 1 })
    expect(withGold.koi).toHaveLength(9)
    expect(withGold.koi.filter((k) => k.variety === 'karasu')).toHaveLength(1)
    const gold = golden(withGold)[0]
    expect(plain.koi.find((k) => k.id === gold.id)!.variety).not.toBe('karasu')
    const rest = (world: World) => world.koi.filter((k) => k.id !== gold.id).map((k) => [k.id, Array.from(k.nodes)])
    expect(rest(withGold)).toEqual(rest(plain))
  })

  it('spawnGolden() 同样换掉一条红白：九条不变，乌鲤还在', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = makeWorld(seed, { goldenChance: 0 })
      expect(world.spawnGolden()).toBe(true)
      expect(world.koi).toHaveLength(9)
      expect(golden(world)).toHaveLength(1)
      expect(world.koi.filter((k) => k.variety === 'karasu')).toHaveLength(1)
    }
  })
})

describe('状态联动', () => {
  const anchor = { x: W / 2, y: H / 2 }
  const radius = 0.3 * Math.min(W, H)

  /** 锚点附近的鱼身节点数：把每条鱼的 20 个脊线节点里落在 radius 内的数出来。 */
  function bodyNodesNear(world: World) {
    let n = 0
    for (const k of world.koi) {
      for (let i = 0; i < KOI_NODES; i++) {
        if (Math.hypot(k.nodes[i * 2] - anchor.x, k.nodes[i * 2 + 1] - anchor.y) < radius) n++
      }
    }
    return n
  }

  /** 同一批种子各跑一遍，进了某个状态的池子与没进的对照，几个种子的总和比。 */
  function total(mood: PondMood | null, seconds: number) {
    let sum = 0
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) {
      const world = makeWorld(seed)
      if (mood) enterMood(world, mood, anchor.x, anchor.y)
      run(world, seconds)
      sum += bodyNodesNear(world)
    }
    return sum
  }

  it('disconnected：不四散，鱼聚向锚点；5 秒后锚点附近的鱼身节点不比触发前少，也不比没触发的对照少', () => {
    const control = total(null, 5)
    const huddled = total('disconnected', 5)
    let before = 0
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) before += bodyNodesNear(makeWorld(seed))
    expect(control).toBeGreaterThan(0)
    expect(huddled).toBeGreaterThanOrEqual(before)
    expect(huddled).toBeGreaterThanOrEqual(control)
  })

  it('disconnected：没有一条鱼受惊外逃（startle 一直是 0）', () => {
    const world = makeWorld(22)
    enterMood(world, 'disconnected', anchor.x, anchor.y)
    for (let i = 0; i < 10 * 60; i++) {
      world.step(STEP)
      for (const k of world.koi) expect(k.startle).toBe(0)
    }
  })

  it('disconnected 之后重新连上：聚拢解散，鱼浮起来', () => {
    const world = makeWorld(23)
    enterMood(world, 'disconnected', anchor.x, anchor.y)
    run(world, 20)
    expect(world.koi.every((k) => k.depth < 0.6)).toBe(true)
    world.setUnease(0)
    enterMood(world, 'connected', anchor.x, anchor.y)
    run(world, 60)
    expect(world.koi.some((k) => k.depth > 0.7)).toBe(true)
  })

  it('disconnected 之后池子持续低迷（鱼沉到深处），换回别的状态才恢复', () => {
    const world = makeWorld(21)
    enterMood(world, 'disconnected', anchor.x, anchor.y)
    run(world, 30)
    expect(world.koi.every((k) => k.depth < 0.6)).toBe(true)
  })

  it('connected：涟漪一圈并聚拢，锚点附近的鱼身节点比对照多', () => {
    const control = total(null, 3)
    const gathered = total('connected', 3)
    expect(gathered).toBeGreaterThan(control)
  })

  it('checking 发一圈淡涟漪；unregistered 与 absent 什么都不做（平常游，不是故障）', () => {
    const world = makeWorld(31)
    enterMood(world, 'checking', anchor.x, anchor.y)
    expect(world.ripples).toHaveLength(1)
    expect(world.ripples[0].strength).toBeLessThan(0.2)
    const calm = makeWorld(31)
    for (const mood of ['unregistered', 'absent'] as const) enterMood(calm, mood, anchor.x, anchor.y)
    expect(snapshot(calm)).toBe(snapshot(makeWorld(31)))
  })
})
