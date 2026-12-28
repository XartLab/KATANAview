// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HEAT_ROWS, HEAT_TILE_COLUMNS, HeatGrid } from '../model/heat-grid'
import {
  clipToGround,
  dashPolyline,
  drapePath,
  easeLift,
  groundProjector,
  liftAt,
  shownAmount,
  showLevels,
  terrainLayers,
  terrainLift,
  terrainView,
  tileTerrainGeometry,
  type TerrainExtend,
} from './heatmap-terrain'

// 地形高度（气泡浮在它上面一个半径）：跟着色器里抬顶点的是同一条规矩。
describe('热力图 3D 的地形高度', () => {
  it('跟颜色同一个归一化位置 t 的平方乘最大高度；低于下截断或没挂单的贴地，超过上截断的封顶', () => {
    expect(terrainLift(100, 20, 100, 90)).toBe(90)
    expect(terrainLift(60, 20, 100, 90)).toBeCloseTo(0.25 * 90)
    expect(terrainLift(500, 20, 100, 90)).toBe(90)
    expect(terrainLift(10, 20, 100, 90)).toBe(0)
    expect(terrainLift(0, 0, 100, 90)).toBe(0)
  })

  it('退化区间 upper <= lower 或 NaN 输入时贴地返回有限 0（G6）', () => {
    expect(terrainLift(50, 50, 50, 90)).toBe(0)
    expect(terrainLift(80, 100, 50, 90)).toBe(0)
    expect(terrainLift(Number.NaN, 20, 100, 90)).toBe(0)
    expect(terrainLift(60, Number.NaN, 100, 90)).toBe(0)
    expect(terrainLift(60, 20, 100, Number.NaN)).toBe(0)
    const shown = new Float32Array([0])
    easeLift(shown, [50], 50, 50, 90, 0.016)
    expect(Number.isFinite(shown[0])).toBe(true)
    expect(shown[0]).toBe(0)
  })

  // 粗的历史 1 秒一列写了 0–29 秒，档 100 挂 100；细的实时 0.1 秒一列从 20 秒起写到 24.9 秒，档 100 挂 60，22–22.9 秒没写（空洞）。
  const history = new HeatGrid(1_000, 4)
  for (let column = 0; column < 30; column += 1) history.write(column, [[100, 100]], 99, 101, 100)
  const live = new HeatGrid(100, 4)
  for (let column = 200; column < 250; column += 1)
    if (column < 220 || column >= 230) live.write(column, [[100, 60]], 99, 101, 100)
  const layers = terrainLayers([history, live])
  const at = (time: number, extend: TerrainExtend | null = null, level = 100) =>
    liftAt({ layers, extend, lower: 20, upper: 100, height: 90 }, time, level)

  it('多层格子：上面那层最早有数据的地方往右归它，下面那层画到那里为止；最下面那层从头画', () => {
    expect(layers.map((layer) => layer.from)).toEqual([-Infinity, 20_000])
    expect(terrainLayers([history, new HeatGrid(100, 4)])[1].from).toBe(Infinity)
  })

  it('找高度跟画出来的一样：归哪层就看哪层，沿时间在列中间之间插值；那层这一列没写过是空洞、贴地；没写过的档贴地', () => {
    expect(at(10_000)).toBe(90)
    expect(at(21_000)).toBeCloseTo(0.25 * 90)
    // 实时那层的空洞：下面那层已经裁掉了，不能拿它的高度。
    expect(at(22_500)).toBe(0)
    // 空洞边上：第 219 列（21.95 秒）有、第 220 列（22.05 秒）没有，22.0 秒在两列中间。
    expect(at(22_000)).toBeCloseTo((0.25 * 90) / 2)
    expect(at(10_000, null, 103)).toBe(0)
    expect(liftAt({ layers: [], extend: null, lower: 20, upper: 100, height: 90 }, 10_000, 100)).toBe(0)
  })

  it('「现在」往右延伸那段取最新一列', () => {
    const extend = { grid: live, column: 249, from: 25_000 }
    expect(at(26_000, extend)).toBeCloseTo(0.25 * 90)
    expect(at(10_000, extend)).toBe(90)
  })

  it('瓦片接缝：地形网格在接缝两边各半列是平的（取靠边那列的量），接缝处上下', () => {
    const tiles = new HeatGrid(1_000, 4)
    for (let column = 120; column < 136; column += 1)
      tiles.write(column, [[100, column < 128 ? 100 : 50]], 99, 101, 100)
    const surface = { layers: terrainLayers([tiles]), extend: null, lower: 20, upper: 100, height: 90 }
    expect(liftAt(surface, 127_900, 100)).toBe(90)
    expect(liftAt(surface, 128_100, 100)).toBeCloseTo((30 / 80) ** 2 * 90)
  })

  it('档取整：第 L 档占 [L − 0.5, L + 0.5)', () => {
    expect(at(10_000, null, 100.4)).toBe(90)
  })
})

// 贴着地形顶面的线（买一卖一）：沿时间在每列中间落点，换了归谁画的地方与跨档处上下一下。
describe('热力图 3D 的贴地线', () => {
  // 1 秒一列写了 0–29 秒：档 100 挂 100（高 90）、档 101 挂 50（高 (30/80)² × 90）。每秒 10 单位，每档 30 单位。
  const grid = new HeatGrid(1_000, 4)
  for (let column = 0; column < 30; column += 1)
    grid.write(
      column,
      [
        [100, 100],
        [101, 50],
      ],
      100,
      101,
      100,
    )
  const h101 = (30 / 80) ** 2 * 90
  const ground = (extend: TerrainExtend | null = null) => ({
    layers: terrainLayers([grid]),
    extend,
    lower: 20,
    upper: 100,
    height: 90,
    xOf: (time: number) => time / 100,
    zOf: (level: number) => -(level - 95.5) * 30,
  })
  const drape = (points: { time: number; level: number }[], extend: TerrainExtend | null = null) => {
    const out: number[] = []
    drapePath(points, ground(extend), out)
    return Array.from({ length: out.length / 3 }, (_, index) => out.slice(index * 3, index * 3 + 3))
  }

  it('沿时间走：每列中间（地形的顶点）落一点，跟顶面一样起伏；一样高的一串只留两头', () => {
    // 档 102 挂的量一列比一列多（20 + 2 × 列），顶面一路往上。
    const rising = new HeatGrid(1_000, 4)
    for (let column = 0; column < 30; column += 1) rising.write(column, [[102, 20 + 2 * column]], 100, 103, 100)
    const out: number[] = []
    drapePath(
      [
        { time: 2_000, level: 102 },
        { time: 4_000, level: 102 },
      ],
      { ...ground(), layers: terrainLayers([rising]) },
      out,
    )
    const lift = (column: number) => terrainLift(20 + 2 * column, 20, 100, 90)
    expect([out[0], out[3], out[6], out[9]]).toEqual([20, 25, 35, 40])
    expect(out[4]).toBeCloseTo(lift(2))
    expect(out[7]).toBeCloseTo(lift(3))
    // 档 100 每列一样高：只留两头。
    const flat = drape([
      { time: 2_000, level: 100 },
      { time: 4_000, level: 100 },
    ])
    expect(flat).toEqual([
      [20, 90, -135],
      [40, 90, -135],
    ])
  })

  it('瓦片接缝：网格在接缝两边各半列是平的，接缝处在同一个 x 上下一下', () => {
    // 第 128 列起是下一块瓦片：之前挂 100、之后挂 50。
    const tiles = new HeatGrid(1_000, 4)
    for (let column = 120; column < 136; column += 1)
      tiles.write(column, [[100, column < 128 ? 100 : 50]], 99, 101, 100)
    const out: number[] = []
    drapePath(
      [
        { time: 127_000, level: 100 },
        { time: 129_000, level: 100 },
      ],
      { ...ground(), layers: terrainLayers([tiles]) },
      out,
    )
    const points = Array.from({ length: out.length / 3 }, (_, index) => [out[index * 3], out[index * 3 + 1]])
    expect(points).toEqual([
      [1270, 90],
      [1280, 90],
      [1280, h101],
      [1290, h101],
    ])
  })

  it('换到上一层画的地方：在它开始画的 x 上下一下，之后按上一层的高度', () => {
    const live = new HeatGrid(100, 4)
    for (let column = 200; column < 230; column += 1) live.write(column, [[100, 60]], 99, 101, 100)
    const out: number[] = []
    drapePath(
      [
        { time: 19_000, level: 100 },
        { time: 21_000, level: 100 },
      ],
      { ...ground(), layers: terrainLayers([grid, live]) },
      out,
    )
    const xs = Array.from({ length: out.length / 3 }, (_, index) => out[index * 3])
    const jump = xs.indexOf(200)
    expect(xs[jump + 1]).toBe(200)
    expect(out[jump * 3 + 1]).toBe(90)
    expect(out[jump * 3 + 4]).toBeLessThan(90)
    expect(out.at(-2)).toBeCloseTo(0.25 * 90)
  })

  it('档不是整数的取整，不是有限数的点跳过（不会死循环）', () => {
    const points = drape([
      { time: 5_000, level: 100.4 },
      { time: 5_000, level: Number.NaN },
      { time: 5_000, level: 100.6 },
    ])
    expect(points.map(([, y, z]) => [y, z])).toEqual([
      [90, -135],
      [90, -150],
      [h101, -150],
      [h101, -165],
    ])
  })

  it('跨档：在档与档的分界处先在这一档的高度、再在下一档的高度各落一点（上下墙）', () => {
    const points = drape([
      { time: 5_000, level: 100 },
      { time: 5_000, level: 101 },
    ])
    expect(points.map(([, y, z]) => [y, z])).toEqual([
      [90, -135],
      [90, -150],
      [h101, -150],
      [h101, -165],
    ])
  })

  it('走进「现在」往右延伸那段：在它起点的 x 上从格子的顶面跳到延伸段的高度', () => {
    const points = drape(
      [
        { time: 29_000, level: 100 },
        { time: 31_000, level: 100 },
      ],
      { grid, column: 29, from: 30_000 },
    )
    // 第 29 列中间（29.5 秒）之后，格子的顶面往下一列（没写过，贴地）斜下去，30 秒处是一半；延伸段是最新一列的高度。
    expect(points.map(([x, y]) => [x, y])).toEqual([
      [290, 90],
      [295, 90],
      [300, 45],
      [300, 90],
      [310, 90],
    ])
  })
})

// 地形网格的形状：四周一圈贴地的围边（瓦片拼接处高度不一样时各自立墙，不留缝），按横带只画看得见的几档。
describe('热力图 3D 的地形网格', () => {
  const geometry = tileTerrainGeometry()
  const floor = geometry.getAttribute('terrainFloor')
  const rows = HEAT_ROWS * 2 + 2
  const columns = floor.count / rows

  it('每列中间一列顶点，两头补到瓦片边上，再各一圈贴地的围边；上下两头也各一圈', () => {
    expect(columns).toBe(HEAT_TILE_COLUMNS + 4)
    const isFloor = (column: number, row: number) => floor.getX(column * rows + row) === 1
    for (let row = 0; row < rows; row += 1) {
      expect(isFloor(0, row)).toBe(true)
      expect(isFloor(columns - 1, row)).toBe(true)
    }
    for (let column = 0; column < columns; column += 1) {
      expect(isFloor(column, 0)).toBe(true)
      expect(isFloor(column, rows - 1)).toBe(true)
    }
    expect(isFloor(1, 1)).toBe(false)
    expect(isFloor(columns - 2, rows - 2)).toBe(false)
  })

  it('只画看得见的几档：连同上下两道墙；超出瓦片的夹到边上，一档都没有就不画', () => {
    const view = terrainView(geometry)
    const strip = (columns - 1) * 6
    showLevels(view, 10, 12)
    // 第 10 档下面的墙是第 20 条横带，第 12 档上面的墙是第 26 条。
    expect(view.drawRange).toEqual({ start: 20 * strip, count: 7 * strip })
    showLevels(view, -5, 0)
    expect(view.drawRange).toEqual({ start: 0, count: 3 * strip })
    showLevels(view, 300, 400)
    expect(view.drawRange.count).toBe(0)
    expect(view.getIndex()).toBe(geometry.getIndex())
  })
})

describe('贴地线只画地面上的那部分', () => {
  it('夹到 x 在 0–宽、z 在 −高–0 里；整段在外面不画', () => {
    expect(clipToGround(-10, -50, 10, -50, 400, 300)).toEqual([0.5, 1])
    expect(clipToGround(100, 20, 100, -20, 400, 300)).toEqual([0.5, 1])
    expect(clipToGround(100, -50, 300, -50, 400, 300)).toEqual([0, 1])
    expect(clipToGround(-20, -50, -10, -50, 400, 300)).toBeNull()
    expect(clipToGround(100, -310, 200, -320, 400, 300)).toBeNull()
  })
})

describe('折线拆成线段（贴地线的虚线）', () => {
  const pieces = (dash?: [number, number]) => {
    const out: number[][] = []
    dashPolyline([0, 0, 0, 10, 0, 0, 10, 10, 0], dash, (...segment) => {
      out.push(segment.map((value) => Math.round(value * 1000) / 1000))
      return true
    })
    return out
  }

  it('实线一段一段原样给', () => {
    expect(pieces()).toEqual([
      [0, 0, 0, 10, 0, 0],
      [10, 0, 0, 10, 10, 0],
    ])
  })

  it('虚线沿线画 3 空 2，跨过拐点接着数', () => {
    expect(pieces([3, 2])).toEqual([
      [0, 0, 0, 3, 0, 0],
      [5, 0, 0, 8, 0, 0],
      [10, 0, 0, 10, 3, 0],
      [10, 5, 0, 10, 8, 0],
    ])
  })

  it('emit 返回 false 就停', () => {
    let count = 0
    dashPolyline([0, 0, 0, 10, 0, 0, 10, 10, 0], [3, 2], () => {
      count += 1
      return count < 2
    })
    expect(count).toBe(2)
  })
})

describe('把场景里的点投到画面上（3D 的刻度）', () => {
  const view = { yaw: 0.5, pitch: 0.6, distance: 1.1, target: { x: 0.6, z: 0.5 } }
  const projector = groundProjector(view, 400, 300)

  it('镜头看着的目标点在画面正中；镜头后面的点给 null', () => {
    const [x, y] = projector.project(0.6 * 400, 0, -0.5 * 300)!
    expect(x).toBeCloseTo(200)
    expect(y).toBeCloseTo(150)
    const { eye } = projector
    // 从目标点往镜头那边再走一倍：在镜头后头。
    expect(projector.project(2 * eye.x - 240, 2 * eye.y, 2 * eye.z + 150)).toBeNull()
  })

  it('地面上近处的点在画面下面、远处的在上面；往右（时间）在画面上往右', () => {
    const near = projector.project(240, 0, 0)!
    const far = projector.project(240, 0, -300)!
    expect(near[1]).toBeGreaterThan(far[1])
    expect(projector.project(300, 0, -150)![0]).toBeGreaterThan(projector.project(200, 0, -150)![0])
  })
})

describe('当前订单簿的墙升降（缓动）', () => {
  // 截断 20–100、最大高度 100：挂 100 在顶上（t = 1），挂 30 在 t = 0.125。dt 是秒，一帧 16ms。
  const ease = (shown: Float32Array, amounts: number[], ms: number) => {
    let moving = false
    for (let left = ms; left > 0; left -= 16) moving = easeLift(shown, amounts, 20, 100, 100, Math.min(16, left) / 1000)
    return moving
  }

  it('从旧的位置走向新的：约 150ms 走完九成五，再过一会儿差不到半个像素就到位、不再动', () => {
    const shown = new Float32Array([1, 0.375])
    expect(ease(shown, [30, 50], 150)).toBe(true)
    expect(shown[0]).toBeGreaterThan(0.125)
    expect(shown[0]).toBeLessThan(0.125 + 0.875 * 0.06)
    expect(shown[1]).toBe(0.375)
    expect(ease(shown, [30, 50], 300)).toBe(false)
    expect(shown[0]).toBe(0.125)
  })

  it('在截断之间的位置上走：远超上截断的大墙也是整段升起，不会一下到顶', () => {
    const shown = new Float32Array([0])
    ease(shown, [1_000], 48)
    expect(shown[0]).toBeGreaterThan(0.5)
    expect(shown[0]).toBeLessThan(0.75)
  })

  it('中途目标再变：从当前显示的位置接着走，不跳回去', () => {
    const shown = new Float32Array([1])
    ease(shown, [0], 48)
    const halfway = shown[0]
    expect(halfway).toBeGreaterThan(0)
    expect(halfway).toBeLessThan(1)
    easeLift(shown, [100], 20, 100, 100, 0.001)
    expect(shown[0]).toBeGreaterThan(halfway)
    expect(shown[0]).toBeLessThan(halfway + 0.05)
  })

  it('没写过的（负数）直接到位；dt 是 0 时不动、还算在动', () => {
    const shown = new Float32Array([-1, 0.5, 0.5])
    expect(easeLift(shown, [40, -1, 100], 20, 100, 100, 0)).toBe(true)
    expect(Array.from(shown)).toEqual([0.25, -1, 0.5])
  })

  it('显示着的位置换回量：贴地是 0，没写过照旧是负数', () => {
    expect(shownAmount(0.5, 20, 100)).toBe(60)
    expect(shownAmount(0, 20, 100)).toBe(0)
    expect(shownAmount(-1, 20, 100)).toBe(-1)
  })

  it('气泡、贴地线在「现在」往右延伸那段按显示着的量找高度', () => {
    const grid = new HeatGrid(1_000, 4)
    grid.write(29, [[100, 100]], 99, 101, 100)
    const surface = {
      layers: terrainLayers([grid]),
      extend: { grid, column: 29, from: 30_000 },
      lower: 20,
      upper: 100,
      height: 90,
    }
    expect(liftAt(surface, 35_000, 100)).toBe(90)
    expect(liftAt({ ...surface, extendAmount: () => 60 }, 35_000, 100)).toBeCloseTo(0.25 * 90)
  })
})
