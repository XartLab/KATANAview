// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { paletteColor } from '../src/model/heat-color'
import { BACKGROUND, LINE, STOPS } from './harness/heatmap-scene'
import './support'

// 热力图 GPU 层（three.js，WebGL2 后端）：喂已知的挂单量，读像素核对颜色映射、底色与气泡。
// 坐标：画面 400 × 300，每秒 10 像素，每档 30 像素；档 L 的中间在 y = 300 − (L − 95.5) × 30。

const rowY = (level: number) => 300 - (level - 95.5) * 30
const hex = (color: string) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))

async function draw(page: Page, patch: Record<string, unknown> = {}) {
  await page.goto('/heatmap.html')
  await page.evaluate(async (json) => {
    await window.heat.draw(JSON.parse(json))
  }, JSON.stringify(patch))
}

const pixel = (page: Page, x: number, y: number, panel: 0 | 1 = 0) =>
  page.evaluate(([x, y, panel]) => window.heat.pixel(x, y, panel as 0 | 1), [x, y, panel])

function near(actual: number[], expected: readonly number[], tolerance = 3) {
  expect(
    actual
      .slice(0, 3)
      .map((value, index) => Math.abs(value - expected[index]))
      .every((diff) => diff <= tolerance),
    `${actual} ≈ ${expected}`,
  ).toBe(true)
}

test('颜色映射：到上限取最热端，中间按比例，低于下限与没挂单的画底色，没写过的列露出底色', async ({ page }) => {
  await draw(page)
  near(await pixel(page, 100, rowY(100)), hex('#a30700'))
  near(await pixel(page, 100, rowY(101)), paletteColor(STOPS, (50 - 20) / (100 - 20)))
  near(await pixel(page, 100, rowY(99)), hex(BACKGROUND))
  near(await pixel(page, 100, rowY(97)), hex(BACKGROUND))
  near(await pixel(page, 350, rowY(100)), hex(BACKGROUND))
})

test('调上下限只改映射：上限放大到 200 时，挂 100 的那一档不再是最热端', async ({ page }) => {
  await draw(page, { upper: 200 })
  near(await pixel(page, 100, rowY(100)), paletteColor(STOPS, (100 - 20) / (200 - 20)))
})

test('气泡：Pie 填色，卖出占一半时上半红、下半绿；关掉气泡就没有', async ({ page }) => {
  await draw(page)
  const [top, bottom] = [await pixel(page, 200, rowY(103) - 10), await pixel(page, 200, rowY(103) + 10)]
  expect(top[0]).toBeGreaterThan(top[1])
  expect(bottom[1]).toBeGreaterThan(bottom[0])
  await page.evaluate(async () => {
    await window.heat.draw({ bubbles: [] })
  })
  near(await pixel(page, 200, rowY(103) - 10), hex(BACKGROUND))
})

test('气泡：卖出的扇形以正上方为中心左右对称（ATAS Web）；没有深色描边', async ({ page }) => {
  await draw(page, { bubbles: [{ time: 20_000, level: 103, radius: 20, sell: 0.25 }] })
  // 卖出占 1/4：正上方左右各 45° 是红的。右上偏 20° 红，左边偏上 70° 绿（从九点钟顺时针分时正相反）。
  const upRight = await pixel(page, 204, rowY(103) - 11)
  const leftHigh = await pixel(page, 189, rowY(103) - 4)
  expect(upRight[0]).toBeGreaterThan(upRight[1])
  expect(leftHigh[1]).toBeGreaterThan(leftHigh[0])
  // 球的边缘内侧一点：还是球的颜色，不是描边的深色。
  const nearEdge = await pixel(page, 200, rowY(103) + 18)
  expect(Math.max(...nearEdge.slice(0, 3))).toBeGreaterThan(40)
})

test('气泡：哑光的球，正中略偏下最亮、往边上暗，没有左上的高光（ATAS X 桌面版）', async ({ page }) => {
  await draw(page, { bubbles: [{ time: 20_000, level: 103, radius: 20, sell: 0 }] })
  const center = await pixel(page, 200, rowY(103) + 2)
  // 左上六成半径处：老画法的高光在这里，比正中还亮。
  const upperLeft = await pixel(page, 191, rowY(103) - 9)
  const edge = await pixel(page, 200, rowY(103) - 18)
  expect(center[1]).toBeGreaterThan(upperLeft[1] + 10)
  expect(upperLeft[1]).toBeGreaterThan(edge[1] + 10)
})

test('线与网格：画在热力上、气泡下；虚线画 7 像素空 5 像素', async ({ page }) => {
  await draw(page)
  near(await pixel(page, 160, rowY(103)), hex(LINE))
  // 线穿过气泡正中：看到的是气泡，不是青色的线。
  const center = await pixel(page, 200, rowY(103))
  expect(Math.max(...hex(LINE).map((value, index) => Math.abs(center[index] - value)))).toBeGreaterThan(60)
  near(await pixel(page, 303, rowY(98)), hex(LINE))
  near(await pixel(page, 309, rowY(98)), hex(BACKGROUND))
  near(await pixel(page, 315, rowY(98)), hex(LINE))
})

test('关掉热力（不交格子）就只剩底色', async ({ page }) => {
  await draw(page, { grids: [] })
  near(await pixel(page, 100, rowY(100)), hex(BACKGROUND))
})

test('两块面板共用一个 GPU 舞台：每层画完拷进自己的画布，后画的那层不改先画的', async ({ page }) => {
  // 第二块 200 × 150：同一段时间与档位，每档 15 像素、每秒 5 像素。
  const second = (level: number) => 150 - (level - 95.5) * 15
  await page.goto('/heatmap.html')
  await page.evaluate(async () => {
    await window.heat.drawBoth({}, { grids: [] })
  })
  near(await pixel(page, 100, rowY(100)), hex('#a30700'))
  near(await pixel(page, 50, second(100), 1), hex(BACKGROUND))
  await page.evaluate(async () => {
    await window.heat.drawBoth({ grids: [] }, {})
  })
  near(await pixel(page, 100, rowY(100)), hex(BACKGROUND))
  near(await pixel(page, 50, second(100), 1), hex('#a30700'))
})

test('3D：大小面板交换地形和空背景，清深度不影响另一块画布', async ({ page }) => {
  await page.goto('/heatmap.html')
  const profiles = await page.evaluate(async (background) => {
    const terrain = {
      rects: [],
      bubbles: [],
      camera: { yaw: Math.PI / 2, pitch: 0, distance: 1.2, target: { x: 0.5, z: 0.5 } },
    }
    const blank = { ...terrain, grids: [] }
    const painted = (panel: 0 | 1) => window.heat.profile(background, panel).filter((top) => top !== null).length
    await window.heat.drawBoth(terrain, blank)
    const first = [painted(0), painted(1)]
    await window.heat.drawBoth(blank, terrain)
    return [first, [painted(0), painted(1)]]
  }, BACKGROUND)
  // 与下面的侧视测试相同，地形应超过 30 列；第二块面板的宽高各减半。
  expect(profiles[0][0]).toBeGreaterThan(30)
  expect(profiles[0][1]).toBe(0)
  expect(profiles[1][0]).toBe(0)
  expect(profiles[1][1]).toBeGreaterThan(15)
})

test('3D：有镜头时挂单量立成地形，越热越高；档与档之间是竖直的墙', async ({ page }) => {
  // 从右侧平视（偏航 90°、俯角 0，镜头在地面高度）：屏幕横向是档（价格往右变高）、纵向是高度，轮廓就是每档的高度；地面看成一条线。
  await draw(page, {
    rects: [],
    bubbles: [],
    camera: { yaw: Math.PI / 2, pitch: 0, distance: 1.2, target: { x: 0.5, z: 0.5 } },
  })
  const profile = await page.evaluate(() => window.heat.profile('#141311'))
  const columns = profile
    .map((top, x) => ({ x, top }))
    .filter((column): column is { x: number; top: number } => column.top !== null)
  // 档 99 低于下限、贴地，档 102 以上没挂单：大部分列什么都没立起来，只有档 100、101 两段。
  expect(columns.length).toBeGreaterThan(30)
  expect(columns.length).toBeLessThan(200)
  const peak = columns.reduce((best, column) => (column.top < best.top ? column : best))
  const low = columns.reduce((best, column) => (column.top > best.top ? column : best))
  // 档 100 到上限、最高；档 101 是它的 37.5%、矮一截。
  expect(low.top - peak.top).toBeGreaterThan(40)
  // 越热越高：高的那段是最热的红，矮的那段是色板中段的蓝。
  const hot = await pixel(page, peak.x, peak.top + 4)
  const mild = await pixel(page, low.x, low.top + 4)
  expect(hot[0]).toBeGreaterThan(hot[2] + 40)
  expect(mild[2]).toBeGreaterThan(mild[0] + 40)
  // 墙是竖直的，两侧都是：最高那段紧挨着的左右两列一下矮很多（或什么都没立起来），不是一路斜坡。
  const tall = profile.map((top) => top !== null && top - peak.top <= 3)
  const start = tall.indexOf(true)
  const end = tall.lastIndexOf(true)
  // 跳过边上 1 像素的抗锯齿。
  for (const side of [profile[start - 2], profile[end + 2]])
    expect(side === null || side - peak.top > 30, `${start} ${end} ${profile.slice(start - 4, end + 5)}`).toBe(true)
})

test('3D：气泡浮在那一列那一档的地形上（球心高出地形一个半径），跟 2D 一样卖出扇形朝上、正中最亮往边上暗', async ({
  page,
}) => {
  // 档 100 到上限，立成最高的墙（画面高 300 的三分之一 = 100）；气泡在 20 秒、档 100 上，半径 15，卖出占一半。
  // 斜着往下看那堵墙：气泡要是没抬到墙顶上，就埋在墙里看不见，下半边的位置是墙的红色。
  const camera = { yaw: 0.3, pitch: 0.35, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  await draw(page, { rects: [], bubbles: [{ time: 20_000, level: 100, radius: 15, sell: 0.5 }], camera })
  const point: [number, number, number] = [200, 100 + 15, -(100 - 95.5) * 30]
  const [x, y, scale] = await page.evaluate((args) => window.heat.project(args.camera, args.point), { camera, point })
  const r = 15 * scale
  const top = await pixel(page, x, y - r * 0.5)
  const bottom = await pixel(page, x, y + r * 0.5)
  expect(top[0], `${top}`).toBeGreaterThan(top[1] + 40)
  expect(bottom[1], `${bottom}`).toBeGreaterThan(bottom[0] + 40)
  // 哑光：正中略偏下最亮，往边上暗。
  const center = await pixel(page, x, y + r * 0.15)
  const edge = await pixel(page, x, y + r * 0.9)
  expect(center[1], `${center} ${edge}`).toBeGreaterThan(edge[1] + 10)
})

test('3D：中等挂单上的气泡也坐在顶上（高度跟着色器里抬顶点是同一条规矩，t² 乘最大高度）', async ({ page }) => {
  // 档 101 挂 50，在截断之间的 37.5% 处，墙高 0.375² × 100 ≈ 14。从后面斜着看（档 100 那堵高墙在气泡后头，挡不住）：
  // 两边的规矩要是对不上（比如着色器按 t 立到 37.5），气泡就埋在墙里，球心那里是墙顶的蓝。
  const camera = { yaw: Math.PI - 0.3, pitch: 0.35, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  await draw(page, { rects: [], bubbles: [{ time: 20_000, level: 101, radius: 8, sell: 0 }], camera })
  const point: [number, number, number] = [200, 0.375 ** 2 * 100 + 8, -(101 - 95.5) * 30]
  const [x, y] = await page.evaluate((args) => window.heat.project(args.camera, args.point), { camera, point })
  const center = await pixel(page, x, y)
  expect(center[1], `${center}`).toBeGreaterThan(center[2] + 30)
})

test('3D：气泡远小近大；落在地面外的不画', async ({ page }) => {
  // 平地（不交格子）：一样大的两个气泡，档 97 在近处、档 104 在远处，横着错开；第三个在档 107，画面只到 105.5 档，落在地面外。
  const camera = { yaw: 0, pitch: 0.35, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  const bubbles = [
    { time: 10_000, level: 97, radius: 20, sell: 0 },
    { time: 30_000, level: 104, radius: 20, sell: 0 },
    { time: 20_000, level: 107, radius: 20, sell: 0 },
  ]
  await draw(page, { grids: [], rects: [], bubbles, camera })
  const points: [number, number, number][] = [
    [100, 20, -(97 - 95.5) * 30],
    [300, 20, -(104 - 95.5) * 30],
    [200, 20, -(107 - 95.5) * 30],
  ]
  const [near3d, far3d, outside] = await page.evaluate(
    (args) => args.points.map((point) => window.heat.project(args.camera, point)),
    { camera, points },
  )
  // 在球心那一行往左右数不是底色的像素：就是屏幕上的直径。
  const widths = await page.evaluate(
    ([centers, background]) =>
      centers.map(([x, y]) => {
        const bg = [1, 3, 5].map((at) => Number.parseInt(background.slice(at, at + 2), 16))
        const lit = (at: number) =>
          window.heat
            .pixel(at, y)
            .slice(0, 3)
            .some((value, index) => Math.abs(value - bg[index]) > 6)
        let left = x
        let right = x
        while (left > 0 && lit(left - 1)) left -= 1
        while (right < 400 && lit(right + 1)) right += 1
        return right - left
      }),
    [[near3d, far3d], BACKGROUND] as const,
  )
  expect(Math.abs(widths[0] - 40 * near3d[2]), `${widths} ${near3d[2]}`).toBeLessThan(3)
  expect(Math.abs(widths[1] - 40 * far3d[2]), `${widths} ${far3d[2]}`).toBeLessThan(3)
  expect(widths[1]).toBeLessThan(widths[0] - 5)
  expect(outside[1], `${outside}`).toBeGreaterThan(20)
  near(await pixel(page, outside[0], outside[1]), hex(BACKGROUND))
})

test('3D：气泡叠在一起时近的盖住远的，不管交来的先后', async ({ page }) => {
  // 从正前方低角度看平地（不交格子，免得墙挡住）：档 97 的买（绿）在近处，档 103 的卖（红）在远处、屏幕上高一点，两个叠着；近的先交来。
  const camera = { yaw: 0, pitch: 0.15, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  const near3d: [number, number, number] = [200, 30, -(97 - 95.5) * 30]
  const far3d: [number, number, number] = [200, 30, -(103 - 95.5) * 30]
  await draw(page, {
    grids: [],
    rects: [],
    bubbles: [
      { time: 20_000, level: 97, radius: 30, sell: 0 },
      { time: 20_000, level: 103, radius: 30, sell: 1 },
    ],
    camera,
  })
  const [a, b] = await page.evaluate(
    (args) => [window.heat.project(args.camera, args.near3d), window.heat.project(args.camera, args.far3d)],
    { camera, near3d, far3d },
  )
  // 两个的屏幕距离比半径之和小，中点两个都盖着。
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(30 * a[2] + 30 * b[2] - 10)
  const between = await pixel(page, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
  expect(between[1], `${between}`).toBeGreaterThan(between[0] + 40)
})

test('3D：「现在」是一块竖直的平面，底下看得见、往上渐隐', async ({ page }) => {
  // 平地（不交格子），「现在」在 30 秒（x = 300），亮灰色好跟底色分开；从右前方斜着看那块面。最大高度是画面高 300 的三分之一 = 100。
  const camera = { yaw: 0.6, pitch: 0.3, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  await draw(page, { grids: [], rects: [], bubbles: [], camera, now: { time: 30_000, color: '#e0e0e0' } })
  const points: [number, number, number][] = [
    [300, 5, -150],
    [300, 90, -150],
    [100, 5, -150],
  ]
  const [low, high, away] = await page.evaluate(
    (args) => args.points.map((point) => window.heat.project(args.camera, point)),
    { camera, points },
  )
  const brightness = async ([x, y]: number[]) =>
    (await pixel(page, x, y)).slice(0, 3).reduce((sum, value) => sum + value, 0)
  const ground = hex(BACKGROUND).reduce((sum, value) => sum + value, 0)
  expect(await brightness(low)).toBeGreaterThan(ground + 60)
  expect(await brightness(high)).toBeLessThan((await brightness(low)) - 40)
  near(await pixel(page, away[0], away[1]), hex(BACKGROUND))
})

test('3D：买一卖一线贴着地形顶面走（不埋进墙里），颜色对', async ({ page }) => {
  // 一条青色的线沿档 100 那堵墙（高 100）从 5 秒走到 25 秒：埋进去的话中点那里是墙顶的红。
  const camera = { yaw: 0.3, pitch: 0.35, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  await draw(page, {
    rects: [],
    bubbles: [],
    camera,
    paths: [
      {
        points: [
          { time: 5_000, level: 100 },
          { time: 25_000, level: 100 },
        ],
        color: LINE,
        alpha: 1,
      },
    ],
  })
  const point: [number, number, number] = [150, 100, -(100 - 95.5) * 30]
  const [x, y] = await page.evaluate((args) => window.heat.project(args.camera, args.point), { camera, point })
  near(await pixel(page, x, y), hex(LINE), 12)
  // 线有 2 像素粗，上下两边都露着（没有一半落到墙顶后头被挡住）。
  near(await pixel(page, x, y - 0.5), hex(LINE), 12)
  near(await pixel(page, x, y + 0.5), hex(LINE), 12)
})

test('3D：浮在线上的气泡盖住线（ATAS 是气泡盖住线）', async ({ page }) => {
  // 青色的线沿档 100 的墙顶走，一个买（绿）气泡浮在 15 秒那里的墙顶上；从上往下看（俯角大，球心离线在屏幕上只有六成半径），
  // 气泡下半边对着的就是线，看到的该是气泡。
  const camera = { yaw: 0.3, pitch: 0.9, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  const paths = [
    {
      points: [
        { time: 5_000, level: 100 },
        { time: 25_000, level: 100 },
      ],
      color: LINE,
      alpha: 1,
    },
  ]
  await draw(page, { rects: [], bubbles: [{ time: 15_000, level: 100, radius: 15, sell: 0 }], camera, paths })
  const point: [number, number, number] = [150, 100, -(100 - 95.5) * 30]
  const [x, y] = await page.evaluate((args) => window.heat.project(args.camera, args.point), { camera, point })
  const under = await pixel(page, x, y)
  expect(under[1], `${under}`).toBeGreaterThan(under[2] + 40)
})

test('3D：当前盘口的墙随挂单变化缓缓落下（约 150ms），停了一阵后的第一帧不跳；最新那一列本身直接是新的', async ({
  page,
}) => {
  // 正前方平视：「现在」往右延伸那段（30–40 秒）是第 29 列的量。档 100 先挂 100（墙高 100），之后改成挂 30（几乎贴地），
  // 档 101 一直挂 50（高约 14）：延伸段的墙应该从 100 慢慢落到 14，不是一下子。
  const camera = { yaw: 0, pitch: 0, distance: 1.2, target: { x: 0.5, z: 0.5 } }
  const scene = { rects: [], bubbles: [], camera, extend: { column: 29, from: 30_000 } }
  const topAt = async (time: number) => {
    const [x] = await page.evaluate((args) => window.heat.project(args.camera, [args.x, 0, -135]), {
      camera,
      x: time / 100,
    })
    return (await page.evaluate(() => window.heat.profile('#141311')))[Math.round(x)]!
  }
  const drawAt = (clock: number) =>
    page.evaluate(
      async (args) => {
        await window.heat.draw({ ...args.scene, clock: args.clock })
      },
      { scene, clock },
    )
  await draw(page, { ...scene, clock: 0 })
  const before = await topAt(35_000)
  await page.evaluate(() =>
    window.heat.write(29, [
      [100, 30],
      [101, 50],
    ]),
  )
  // 墙停了 100ms 才变：这一帧从 0 起算，不把停着的那段算进去。
  await drawAt(100)
  const first = await topAt(35_000)
  await drawAt(116)
  const falling = await topAt(35_000)
  const newest = await topAt(29_500)
  for (let clock = 132; clock <= 1_000; clock += 16) await drawAt(clock)
  const after = await topAt(35_000)
  const newestAfter = await topAt(29_500)
  // 屏幕上 y 越小墙越高。
  expect(Math.abs(first - before), `${before} ${first}`).toBeLessThan(2)
  expect(falling, `${before} ${falling} ${after}`).toBeGreaterThan(before + 10)
  expect(falling, `${before} ${falling} ${after}`).toBeLessThan(after - 10)
  expect(Math.abs(newest - newestAfter), `${newest} ${newestAfter}`).toBeLessThan(1)
})

test('3D：气泡跟着当前盘口的墙一起落（浮在缓动中的墙顶上）', async ({ page }) => {
  // 跟上一项一样的变化，一个买（绿）气泡在 35 秒、档 100：落到一半那一帧，它该在半截墙顶上一个半径，不是在落定的高度上。
  const camera = { yaw: 0.3, pitch: 0.35, distance: 1.1, target: { x: 0.5, z: 0.5 } }
  const scene = {
    rects: [],
    bubbles: [{ time: 35_000, level: 100, radius: 10, sell: 0 }],
    camera,
    extend: { column: 29, from: 30_000 },
  }
  const drawAt = (clock: number) =>
    page.evaluate(
      async (args) => {
        await window.heat.draw({ ...args.scene, clock: args.clock })
      },
      { scene, clock },
    )
  await draw(page, { ...scene, clock: 0 })
  await page.evaluate(() =>
    window.heat.write(29, [
      [100, 30],
      [101, 50],
    ]),
  )
  await drawAt(100)
  await drawAt(116)
  // 位置 t 从 1 往 0.125 走了 16ms（每秒 20 的速率），高 t² × 100。
  const t = 1 - 0.875 * (1 - Math.exp(-20 * 0.016))
  const point: [number, number, number] = [350, t * t * 100 + 10, -(100 - 95.5) * 30]
  const [x, y] = await page.evaluate((args) => window.heat.project(args.camera, args.point), { camera, point })
  const center = await pixel(page, x, y)
  expect(center[1], `${center}`).toBeGreaterThan(center[0] + 40)
})

test('2D 与 3D 画「现在」往右延伸那段时 three.js 不报警告', async ({ page }) => {
  // 2026-10-08：3D 的延伸段用了 2D 那份纹理节点，节点默认按顶点的 uv 取，地形网格没有 uv，three.js 每次编译报一次。
  const warnings: string[] = []
  // 只看 three.js 的（软件渲染的 Chromium 自己也会报几句 GL 的）。
  page.on('console', (message) => {
    if (message.text().startsWith('THREE.')) warnings.push(message.text())
  })
  await draw(page, { extend: { column: 29, from: 30_000 } })
  await page.evaluate(async () => {
    await window.heat.draw({
      extend: { column: 29, from: 30_000 },
      camera: { yaw: 0.5, pitch: 0.6, distance: 1.1, target: { x: 0.6, z: 0.5 } },
    })
  })
  expect(warnings).toEqual([])
})

test('3D：没有镜头时照旧是 2D', async ({ page }) => {
  await draw(page, { camera: null })
  near(await pixel(page, 100, rowY(100)), hex('#a30700'))
})
