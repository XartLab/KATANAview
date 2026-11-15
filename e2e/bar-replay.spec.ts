// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, scan } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'
import { dateTimeField, fillDateTime } from './date-time-input'
import { stable, waitFrames } from './settle'

// 行情回放（#251，照 TradingView 的 Bar Replay）：固定时刻 2026-10-08 03:00 UTC，模拟行情是时间的纯函数。
// 回放时钟按墙上时间走，setTime 往前拨墙上时间（服务的车道时钟和浏览器的一起）就是让回放往前走。
// 工具条在测试台里画出来（toolbar），回放按钮、控制条都是真的界面；断言的是用户看到的：起点线的像素、K 线根数与最后一根的时间、读数文字。

const MINUTE = 60_000
const HOUR = 3_600_000
const SIM_EPOCH = Date.UTC(2024, 0, 1)
const BLUE = near('#4fa3ff', true)

type Options = { settings?: Record<string, unknown>; peer?: { settings?: Record<string, unknown> } }

async function openChart(page: Page, { settings = {}, peer }: Options = {}) {
  await page.setViewportSize({ width: 1100, height: 760 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings: { timeframe: 'M1', ...settings },
    toolbar: true,
    width: 1000,
    height: 380,
    ...(peer ? { peer: { settings: peer.settings } } : {}),
  })
  await waitBars(page)
}

const waitBars = (page: Page, id = 'harness') =>
  page.waitForFunction((chartId) => (window.panelHarness.chart(chartId)?.mainSeries().bars().length ?? 0) > 0, id, {
    timeout: 20_000,
  })

const times = (page: Page, id = 'harness') =>
  page.evaluate(
    (chartId) =>
      window.panelHarness
        .chart(chartId)!
        .mainSeries()
        .bars()
        .map((bar) => bar.time),
    id,
  )
const lastTime = async (page: Page, id = 'harness') => (await times(page, id)).at(-1) ?? null
const count = async (page: Page, id = 'harness') => (await times(page, id)).length

const bar = (page: Page) => page.getByRole('toolbar', { name: '回放' })
const replayButton = (page: Page) => page.locator('#pane').getByRole('button', { name: '回放', exact: true })
const readout = (page: Page) => bar(page).locator('.k-lcd .v')
const state = (page: Page) => bar(page).locator('.kc-replay-state [role="status"]')

/** 图上某根柱（开盘时间）在页面里的坐标。 */
const pointOf = (page: Page, time: number, id = 'harness') =>
  page.evaluate(
    ({ time, id }) => {
      const chart = window.panelHarness.chart(id)!
      const box = chart.element.getBoundingClientRect()
      return { x: box.left + chart.timeToCoordinate(time)!, y: box.top + 80 }
    },
    { time, id },
  )

/**
 * 控制条出现后图会重排（价格轴宽度、绘图区大小），负载高时重排落在量完坐标以后，点下去就偏了两根柱（#256 的全量 e2e 里见过）。
 * 等图稳下来（坐标连续几次读到的都一样）再点。
 */
async function settledPointOf(page: Page, time: number) {
  let last = await pointOf(page, time)
  let same = 0
  await expect
    .poll(
      async () => {
        await waitFrames(page, 9)
        const next = await pointOf(page, time)
        same = next.x === last.x && next.y === last.y ? same + 1 : 0
        last = next
        return same
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(4)
  return last
}

async function enter(page: Page) {
  await replayButton(page).click()
  await expect(bar(page)).toBeVisible()
}

/**
 * 逐帧盯着图上最后一根（#440）：控制条一显示回放开始（不再是「选择起点」），之后每一帧图上最后一根都不许晚于 limit，晚了的记下来。
 * 点起点、选回放周期、前进一根都会换数据，数据换到位之前的那几帧最容易露出实时的完整历史，读一次最终状态看不出来。
 * 控制条和图在同一次渲染里换，所以「控制条已开始」的那一帧起，图上就不该再有未来的柱；开始以前图还是实时的，不算。
 */
const watchFuture = (page: Page, limit: number) =>
  page.evaluate((limit) => {
    const watch = window as unknown as { __future?: { stop: boolean; seen: number[] } }
    if (watch.__future) watch.__future.stop = true
    const state = { stop: false, seen: [] as number[] }
    watch.__future = state
    const tick = () => {
      const status = document.querySelector('[role="toolbar"][aria-label="回放"] .kc-replay-state [role="status"]')
      const started = status !== null && status.textContent !== '选择起点'
      const last = window.panelHarness.chart()?.mainSeries().bars().at(-1)?.time
      if (started && last !== undefined && last > limit) state.seen.push(last)
      if (!state.stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, limit)

/** 停止盯帧，返回盯到的、晚于 limit 的最后一根的时间（正常是空的）。 */
const futureSeen = (page: Page) =>
  page.evaluate(() => {
    const watch = (window as unknown as { __future: { stop: boolean; seen: number[] } }).__future
    watch.stop = true
    return [...new Set(watch.seen)]
  })

/**
 * 进回放模式、点倒数第 n 根柱当起点，返回起点（那根柱的开盘时间）。点下去以后等图上最后一根就是起点那一根再返回
 * （控制条先显示「已暂停」，图的数据随后才换成回放的）。leak 给了就从点击前开始逐帧盯，最后一根晚于 start + leak 的记下来（futureSeen 读）。
 */
async function startByClick(page: Page, back = 30, leak?: number) {
  await enter(page)
  const all = await times(page)
  const start = all[all.length - 1 - back]
  const point = await settledPointOf(page, start)
  await page.mouse.move(point.x, point.y)
  if (leak !== undefined) await watchFuture(page, start + leak)
  await page.mouse.click(point.x, point.y)
  await expect(state(page)).toHaveText('已暂停')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(start)
  return start
}

const wall = (page: Page, elapsed: number) => setTime(page, FIXED_TIME + elapsed)
const pick = async (page: Page, name: string, option: string | RegExp) => {
  await bar(page).getByRole('combobox', { name }).click()
  await page.getByRole('option', { name: option }).click()
}

test('进入回放：工具条按钮按下，图底部出控制条，鼠标带蓝色竖线和剪刀，点一根 K 线就从那里开始', async ({ page }) => {
  await openChart(page)
  const before = await count(page)
  await expect(replayButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(bar(page)).toHaveCount(0)
  await enter(page)
  await expect(replayButton(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(state(page)).toHaveText('选择起点')
  await expect(bar(page).getByRole('button', { name: '播放' })).toHaveCount(0)

  // 鼠标在图上：指针是剪刀，鼠标所在那根柱上有一条蓝色竖线。
  const all = await times(page)
  const target = all[all.length - 31]
  const point = await settledPointOf(page, target)
  await page.mouse.move(point.x, point.y)
  const cursor = await page.evaluate(({ x, y }) => (document.elementFromPoint(x, y) as HTMLElement).style.cursor, point)
  expect(cursor).toContain('data:image/svg+xml')
  await expect.poll(async () => (await scan(page, 1, null, BLUE)).hits).toBeGreaterThan(100)
  const line = await scan(page, 1, null, BLUE)
  expect(line.x1 - line.x0).toBeLessThan(3)
  expect((line.x0 + line.x1) / 2 + (await page.locator('.kc-live-chart').boundingBox())!.x).toBeCloseTo(point.x, -1)

  // 点这根柱：从它开始，最后一根就是它（它后面的都没有了），暂停着。
  await page.mouse.click(point.x, point.y)
  await expect(state(page)).toHaveText('已暂停')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(target)
  // 起点之后的柱都没有了（载入的是起点之前的最近 500 根，根数不变）。
  expect((await times(page)).every((time) => time <= target)).toBe(true)
  expect(await count(page)).toBe(before)
  // 起点线留在起点那一根上，指针不再是剪刀。
  await page.mouse.move(point.x, point.y + 40)
  const start = await scan(page, 1, null, BLUE)
  expect(start.hits).toBeGreaterThan(100)
  const startX = await page.evaluate((time) => window.panelHarness.chart()!.timeToCoordinate(time), target)
  expect(Math.abs((start.x0 + start.x1) / 2 - startX!)).toBeLessThan(2)
  // 图表状态区标出回放中，读数是起点那一刻。
  await expect(page.locator('.kc-chart-badges .kc-chart-replay')).toContainText('回放 · 暂停')
  await expect(readout(page)).toHaveText(new Date(target).toISOString().slice(0, 19).replace('T', ' '))
  await expect(bar(page).getByRole('button', { name: '播放' })).toBeVisible()
})

test('播放：K 线随时间一根根长出来；暂停就停；前进一根正好多一根', async ({ page }) => {
  await openChart(page)
  const start = await startByClick(page)
  const base = await count(page)

  // 前进一根：一个回放周期（M1 图自动选 1 分钟）正好多一根，停在那里。
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + MINUTE)
  expect(await count(page)).toBe(base + 1)
  await expect(state(page)).toHaveText('已暂停')

  // 播放：默认每秒一步；墙上过 3 秒走 3 步。
  await bar(page).getByRole('button', { name: '播放' }).click()
  await expect(state(page)).toHaveText('回放中 ×1')
  await wall(page, 3_000)
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + 4 * MINUTE)
  expect(await count(page)).toBe(base + 4)

  // 换速度 ×5：再过 2 秒走 10 步。
  await pick(page, '回放速度', '×5')
  await wall(page, 5_000)
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + 14 * MINUTE)

  // 暂停：墙上再过 5 秒，不动。
  await bar(page).getByRole('button', { name: '暂停' }).click()
  await expect(state(page)).toHaveText('已暂停')
  await wall(page, 10_000)
  // browser-practice-allow fixed-wait: 证明暂停后墙钟再走一阵最后一根也不动（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(500)
  expect(await lastTime(page)).toBe(start + 14 * MINUTE)
  await expect(readout(page)).toHaveText(new Date(start + 14 * MINUTE).toISOString().slice(0, 19).replace('T', ' '))
})

/** 在那根柱上放一条十字线，读时间标签下面那行「离现在多久」的字（画布上的字截 fillText 得到：用户看到的就是画出来的）。 */
async function agoAt(page: Page, time: number) {
  return page.evaluate(async (time) => {
    const proto = CanvasRenderingContext2D.prototype
    const original = proto.fillText
    let drawn: string[] = []
    proto.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push(text)
      return original.call(this, text, ...rest)
    }
    drawn = []
    window.panelHarness.chart()!.setCrosshair({ time, price: null })
    // 机器忙时十字线不一定在下一两帧就画出来（整套并行跑时实测拿到 null）：最多等 60 帧，等到时间标签和它下面那行字都画了。
    let ago: string | null = null
    for (let frame = 0; frame < 60 && ago === null; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const at = drawn.findIndex((text) => text.startsWith('周'))
      if (at >= 0 && at + 1 < drawn.length) ago = drawn[at + 1]
    }
    proto.fillText = original
    return ago
  }, time)
}

test('十字线时间标签下面写离「现在」多久：实时按墙上时间，回放里按回放时刻（不是真实时钟）', async ({ page }) => {
  await openChart(page)
  // 实时：夹具时刻 FIXED_TIME，倒数第 31 根开盘在 30 分钟前。
  const live = (await times(page)).at(-31)!
  expect(FIXED_TIME - live).toBe(30 * MINUTE)
  expect(await agoAt(page, live)).toBe('30分钟前')

  // 回放：从这一根开始。回放时刻 = 起点，起点那一根离「现在」是 0，写「刚刚」；真实时钟还是 30 分钟前。
  const start = await startByClick(page, 30)
  expect(start).toBe(live)
  expect(await agoAt(page, start)).toBe('现在')
  // 前进两根：回放时刻往前走 2 分钟，起点那根写 2 分钟前（回放里不会写成按真实时钟的 32 分钟）。
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + MINUTE)
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + 2 * MINUTE)
  expect(await agoAt(page, start)).toBe('2分钟前')
  expect(await agoAt(page, start + MINUTE)).toBe('1分钟前')
})

test('快捷键：Shift+↓ 播放 / 暂停，Shift+→ 前进一根；没开回放时不拦', async ({ page }) => {
  await openChart(page)
  const free = await lastTime(page)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  await expect(bar(page)).toHaveCount(0)
  expect(await lastTime(page)).toBe(free)

  const start = await startByClick(page)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Shift+ArrowRight')
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + MINUTE)
  await page.keyboard.press('Shift+ArrowDown')
  await expect(state(page)).toHaveText('回放中 ×1')
  await page.keyboard.press('Shift+ArrowDown')
  await expect(state(page)).toHaveText('已暂停')
})

test('回放周期：自动选择用图表周期，也能手选更小的；手选的每一步按它走', async ({ page }) => {
  await openChart(page, { settings: { timeframe: 'M5' } })
  // 5 分钟的图，回放周期最小 1 分钟、最多走 5 步：回放时刻不会越过起点后的第一根 5 分钟柱，图上最后一根不该晚于 start + 5 分钟。
  const start = await startByClick(page, 30, 5 * MINUTE)
  await expect(bar(page).getByRole('combobox', { name: '回放周期' })).toContainText('自动选择（5 分钟）')
  const base = await count(page)

  // 选 1 分钟：前进一根只走 1 分钟，还在同一根 5 分钟柱里，根数不变；走满 5 步才开新的一根。
  await pick(page, '回放周期', '1 分钟')
  await expect(readout(page)).toHaveText(new Date(start).toISOString().slice(0, 19).replace('T', ' '))
  const step = bar(page).getByRole('button', { name: '前进一根' })
  await step.click()
  await expect(readout(page)).toHaveText(new Date(start + MINUTE).toISOString().slice(0, 19).replace('T', ' '))
  expect(await lastTime(page)).toBe(start)
  expect(await count(page)).toBe(base)
  for (let i = 0; i < 4; i++) await step.click()
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + 5 * MINUTE)
  expect(await count(page)).toBe(base + 1)
  // 从点起点到走满 5 步，没有哪一帧露出回放时刻之后的柱。
  expect(await futureSeen(page)).toEqual([])

  // 比图表周期大的选项没有；回到自动选择。
  await bar(page).getByRole('combobox', { name: '回放周期' }).click()
  await expect(page.getByRole('option', { name: '15 分钟' })).toHaveCount(0)
  await expect(page.getByRole('option', { name: '1 秒' })).toHaveCount(0)
  await page.getByRole('option', { name: /自动选择/ }).click()
})

test('周线、月线的回放周期只有 1 天', async ({ page }) => {
  await openChart(page, { settings: { timeframe: 'W' } })
  await startByClick(page, 20)
  await bar(page).getByRole('combobox', { name: '回放周期' }).click()
  await expect(page.getByRole('option')).toHaveCount(2)
  await expect(page.getByRole('option', { name: '1 日', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: /自动选择（1 日）/ })).toBeVisible()
})

test('全部图表：每张图同步走；自动选择取各图都能整除的最大周期；单图时别的图不动', async ({ page }) => {
  await openChart(page, { settings: { timeframe: 'M5' }, peer: { settings: { timeframe: 'M3' } } })
  await waitBars(page, 'harness2')
  const peerLive = await lastTime(page, 'harness2')
  const start = await startByClick(page)
  // 单图（默认）：别的图还是实时的，也没有回放标识。
  await expect(page.locator('#pane2 .kc-chart-replay')).toHaveCount(0)
  expect(await lastTime(page, 'harness2')).toBe(peerLive)

  await bar(page).getByRole('group', { name: '回放范围' }).getByRole('button', { name: '全部图表' }).click()
  // 5 分钟和 3 分钟的最大公约数是 1 分钟；别的图也跟着回放。
  await expect(bar(page).getByRole('combobox', { name: '回放周期' })).toContainText('自动选择（1 分钟）')
  await expect(page.locator('#pane2 .kc-chart-replay')).toContainText('回放 · 暂停')
  await expect.poll(() => lastTime(page, 'harness2'), { timeout: 20_000 }).toBeLessThanOrEqual(start)
  const after = await lastTime(page, 'harness2')
  expect(after).toBe(Math.floor(start / (3 * MINUTE)) * (3 * MINUTE))
  expect(after).not.toBe(peerLive)
  await expect(page.locator('#pane2').getByRole('button', { name: '回放', exact: true })).toBeVisible()

  // 走 3 步（3 分钟）：3 分钟的图开了新的一根，5 分钟的图可能开也可能不开，但时间同步。
  await bar(page).getByRole('button', { name: '播放' }).click()
  await wall(page, 3_000)
  await expect.poll(() => lastTime(page, 'harness2'), { timeout: 10_000 }).toBe(after! + 3 * MINUTE)
  const first = await lastTime(page)
  expect(first).toBe(Math.floor((start + 3 * MINUTE) / (5 * MINUTE)) * (5 * MINUTE))
})

test('选择日期：落在哪根柱就从哪根开始', async ({ page }) => {
  await openChart(page)
  await enter(page)
  await bar(page).getByRole('button', { name: '选择日期…' }).click()
  const dialog = page.getByRole('dialog', { name: '选择回放起点' })
  // 时区名只在输入框旁写一次，标题栏右上角不再重复
  await expect(dialog).toContainText('UTC')
  await expect(dialog.locator('.k-dlg-meta')).toHaveCount(0)
  await fillDateTime(dialog, '回放起点的日期', '2026-10-07')
  await fillDateTime(dialog, '回放起点的时刻', '12:34')
  await dialog.getByRole('button', { name: '从这里开始' }).click()
  await expect(state(page)).toHaveText('已暂停')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(Date.UTC(2026, 9, 7, 12, 34))
})

test('选日期：选第一个可用日，和早于最早数据的日期，都从第一根可用的开始', async ({ page }) => {
  await openChart(page)
  await enter(page)
  await bar(page).getByRole('button', { name: '选择日期…' }).click()
  const dialog = page.getByRole('dialog', { name: '选择回放起点' })
  await dialog.getByRole('button', { name: '选第一个可用日' }).click()
  await expect(dateTimeField(dialog, '回放起点的日期')).toHaveText('2024-01-01')
  await expect(dateTimeField(dialog, '回放起点的时刻')).toHaveText('00:00')
  await fillDateTime(dialog, '回放起点的日期', '2020-05-05')
  await fillDateTime(dialog, '回放起点的时刻', '')
  await dialog.getByRole('button', { name: '从这里开始' }).click()
  await expect(state(page)).toHaveText('已暂停')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(SIM_EPOCH)
})

test('选日期：晚于现在的日期给出原因，不开始', async ({ page }) => {
  await openChart(page)
  await enter(page)
  await bar(page).getByRole('button', { name: '选择日期…' }).click()
  const dialog = page.getByRole('dialog', { name: '选择回放起点' })
  await fillDateTime(dialog, '回放起点的日期', '2026-10-09')
  await dialog.getByRole('button', { name: '从这里开始' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('要早于最新一根 K 线')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(state(page)).toHaveText('选择起点')
})

test('随机 K 线：最早数据到最新一根之间随机一根', async ({ page }) => {
  await openChart(page)
  // 页面载入后再固定随机数：载入时有依赖靠 Math.random 生成不重复的键（react-stately 的表格集合会循环到两次取值不同），从头固定会卡死在载入里。
  await page.evaluate(() => {
    Math.random = () => 0.5
  })
  await enter(page)
  await bar(page).getByRole('button', { name: '随机 K 线' }).click()
  await expect(state(page)).toHaveText('已暂停')
  const latest = Math.floor(FIXED_TIME / MINUTE) * MINUTE
  const expected = Math.floor((SIM_EPOCH + Math.floor(0.5 * (latest - SIM_EPOCH))) / MINUTE) * MINUTE
  await expect.poll(() => lastTime(page), { timeout: 30_000 }).toBe(expected)
})

test('回放中重新选起点：换一段新的，从新起点开始', async ({ page }) => {
  await openChart(page)
  const first = await startByClick(page, 30)
  await bar(page).getByRole('button', { name: '重选起点' }).click()
  await expect(bar(page).getByRole('button', { name: '取消选起点' })).toHaveAttribute('aria-pressed', 'true')
  const point = await settledPointOf(page, first - 10 * MINUTE)
  await page.mouse.move(point.x, point.y)
  await page.mouse.click(point.x, point.y)
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(first - 10 * MINUTE)
  await expect(bar(page).getByRole('button', { name: '重选起点' })).toHaveAttribute('aria-pressed', 'false')
})

test('重选起点处于选取态时，鼠标悬停上去仍是选中色（不被悬停底盖掉）', async ({ page }) => {
  await openChart(page)
  await startByClick(page, 30)
  await bar(page).getByRole('button', { name: '重选起点' }).click()
  const picking = bar(page).getByRole('button', { name: '取消选起点' })
  await expect(picking).toHaveAttribute('aria-pressed', 'true')
  const look = () =>
    picking.evaluate((node) => {
      const style = getComputedStyle(node)
      return [style.backgroundColor, style.color]
    })
  // 选中态：18% 蓝底、signal-blue 字（symbol.css .kc-replay-bar .k-icon-btn.is-on）；先等颜色过渡走完，浏览器可能把 rgba 换算成 oklab。
  await page.mouse.move(0, 0)
  const rest = await stable(page, look)
  expect(rest[0]).not.toMatch(/\/ 0\)$/)
  await picking.hover()
  expect(await stable(page, look)).toEqual(rest)
})

test('跳回实时：回放结束，图回到最新一根，不留会话', async ({ page }) => {
  await openChart(page)
  const live = await lastTime(page)
  await startByClick(page)
  expect(await lastTime(page)).not.toBe(live)
  await bar(page).getByRole('button', { name: '跳回实时' }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(replayButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(live)
  await expect(page.locator('.kc-chart-replay')).toHaveCount(0)
  expect(await page.evaluate(() => window.panelHarness.savedReplay())).toBeNull()
})

test('退出再继续：X 退出时保存会话，再打开回放能继续，品种、周期、回放时刻都回到当时', async ({ page }) => {
  await openChart(page)
  const live = await lastTime(page)
  const start = await startByClick(page)
  await pick(page, '回放速度', '×10')
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + 2 * MINUTE)

  await bar(page).getByRole('button', { name: '退出回放' }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(live)
  const saved = await page.evaluate(() => window.panelHarness.savedReplay())
  expect(saved).toMatchObject({
    scope: 'single',
    symbol: SIM1,
    timeframe: 'M1',
    start,
    time: start + 2 * MINUTE,
    speed: 10,
  })

  // 图表周期在退出后改了：继续时换回当时的。
  await page.evaluate(() => window.panelHarness.settings({ timeframe: 'M5' }))
  await enter(page)
  const resume = bar(page).getByRole('button', { name: /^继续/ })
  await expect(resume).toContainText('继续（')
  await resume.click()
  await expect(state(page)).toHaveText('已暂停')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(start + 2 * MINUTE)
  expect(
    await page.evaluate(() =>
      window.panelHarness.actions.filter((action) => action.type === 'set' && action.key === 'timeframe').at(-1),
    ),
  ).toMatchObject({ value: 'M1' })
  await expect(bar(page).getByRole('combobox', { name: '回放速度' })).toHaveText('×10')
  expect(await page.evaluate(() => window.panelHarness.savedReplay())).toBeNull()
})

test('再按一次回放按钮就是退出；别的图在回放时按钮置灰；不支持的图型不能进回放', async ({ page }) => {
  await openChart(page)
  await enter(page)
  await replayButton(page).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(replayButton(page)).toHaveAttribute('aria-pressed', 'false')

  // 为什么点不了写在悬停提示里（#720 起图标按钮不用原生 title，禁用的也出提示）。换图型后工具条会重排（足迹多出自己的设置），
  // 悬停要落在重排完的位置上：没落对就移开重来。
  const tip = page.locator('.k-tip')
  const expectReason = (reason: string) =>
    expect(async () => {
      await page.mouse.move(0, 0)
      await replayButton(page).hover({ force: true })
      await expect(tip).toContainText(reason, { timeout: 1_000 })
    }).toPass({ timeout: 10_000 })
  await page.evaluate(() => window.panelHarness.settings({ chartType: 'footprint' }))
  await expect(replayButton(page)).toBeDisabled()
  await expectReason('足迹图不支持回放')
  await page.evaluate(() => window.panelHarness.settings({ chartType: 'candles', barType: 'renko' }))
  await expect(replayButton(page)).toBeDisabled()
  await expectReason('砖形图柱不支持回放')
})

test('全部图表时磁带也跟着回放时刻走', async ({ page }) => {
  // 画在 Worker 里的面板（测试台里在页面里）接回放的数据源：磁带先读实时行情（时间冻在 FIXED_TIME，速率是个定值），
  // 别的面板发起全部图表的回放（回放由服务出，磁带自己不是 owner，只靠「全部图表」跟着走），
  // 磁带换成数回放时刻之前十秒的成交：那一刻的成交速率和实时的不一样，且大于 0。
  await openPanel(page, { kind: 'smartTape', symbol: SIM1 })
  const status = page.locator('.kc-canvas-table-status')
  const rate = async () => Number((await status.textContent())?.match(/([\d.]+) 笔\/秒/)?.[1] ?? 0)
  await expect.poll(rate, { timeout: 10_000 }).toBeGreaterThan(0)
  const live = await rate()
  await page.evaluate((start) => {
    window.panelHarness.replay(start, 1, 'elsewhere')
  }, FIXED_TIME - HOUR)
  await expect.poll(async () => (await rate()) !== live && (await rate()) > 0, { timeout: 10_000 }).toBe(true)
})

test('全部图表时继续：每张参与的图都换回当时的品种与周期，不只是发起的那张', async ({ page }) => {
  await openChart(page, { settings: { timeframe: 'M5' }, peer: { settings: { timeframe: 'M3' } } })
  await waitBars(page, 'harness2')
  await startByClick(page)
  await bar(page).getByRole('group', { name: '回放范围' }).getByRole('button', { name: '全部图表' }).click()
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await bar(page).getByRole('button', { name: '退出回放' }).click()
  await expect(bar(page)).toHaveCount(0)
  const saved = await page.evaluate(() => window.panelHarness.savedReplay())
  expect(saved).toMatchObject({
    scope: 'all',
    timeframe: 'M5',
    peers: [{ id: 'harness2', symbol: SIM1, timeframe: 'M3' }],
  })

  // 退出后两张图的周期、第二张图的品种都改了：继续时全换回当时的。
  await page.evaluate(() => {
    window.panelHarness.settings({ timeframe: 'M15' })
    window.panelHarness.settings({ timeframe: 'H1' }, 'harness2')
    window.panelHarness.symbol('SIM2USDT-PERP.SIM', 'harness2')
  })
  expect(await page.evaluate(() => window.panelHarness.widget('harness2'))).toMatchObject({
    symbol: 'SIM2USDT-PERP.SIM',
    settings: { timeframe: 'H1' },
  })
  await enter(page)
  await bar(page)
    .getByRole('button', { name: /^继续/ })
    .click()
  await expect(state(page)).toHaveText('已暂停')
  expect(await page.evaluate(() => window.panelHarness.widget('harness2'))).toMatchObject({
    symbol: SIM1,
    settings: { timeframe: 'M3' },
  })
  // 第二张图真的按 3 分钟的柱重放到了回放时刻（继续时是起点后一步，1 分钟）。
  await expect
    .poll(async () => {
      const all = await times(page, 'harness2')
      return all.length > 1 ? all[all.length - 1] - all[all.length - 2] : 0
    })
    .toBe(3 * MINUTE)
  await expect(bar(page).getByRole('combobox', { name: '回放周期' })).toContainText('自动选择（1 分钟）')
})

test('速度档：秒级图能选 ×100 到 ×1000；图换成分钟线时没有这几档，选着的退到 ×60', async ({ page }) => {
  await openChart(page, { settings: { timeframe: 'S1' } })
  await startByClick(page, 30)
  const speed = bar(page).getByRole('combobox', { name: '回放速度' })
  await pick(page, '回放速度', '×1000')
  await expect(speed).toHaveText('×1000')
  // 起点在 30 秒以前：×1000 每秒走 1000 步（1 秒一步），墙上过 0.1 秒就追上现在（×60 只走 6 秒）
  await bar(page).getByRole('button', { name: '播放' }).click()
  await wall(page, 100)
  await expect(state(page)).toHaveText('已追上现在', { timeout: 10_000 })
  // 图换成 1 分钟线：自动选择的回放周期跟着变成 1 分钟，×100 以上用不了，速度退到 ×60
  await page.evaluate(() => window.panelHarness.settings({ timeframe: 'M1' }))
  await expect(bar(page).getByRole('combobox', { name: '回放周期' })).toContainText('自动选择（1 分钟）')
  await expect(speed).toHaveText('×60')
})

test('速度档：分钟图没有 ×100 以上', async ({ page }) => {
  await openChart(page)
  await startByClick(page, 30)
  await bar(page).getByRole('combobox', { name: '回放速度' }).click()
  await expect(page.getByRole('option', { name: '×60', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: '×100', exact: true })).toHaveCount(0)
  await expect(page.getByRole('option', { name: '×1000', exact: true })).toHaveCount(0)
})

test('回放模板：回放中存下这一段，之后从模板从头开始，品种、周期、速度回到模板的；删了列表就空', async ({ page }) => {
  await openChart(page)
  const start = await startByClick(page)
  await pick(page, '回放速度', '×10')
  await bar(page).getByRole('button', { name: '前进一根' }).click()
  await expect.poll(() => lastTime(page), { timeout: 5_000 }).toBe(start + MINUTE)

  await bar(page).getByRole('button', { name: '回放模板' }).click()
  const dialog = page.getByRole('dialog', { name: '回放模板' })
  await expect(dialog.getByTestId('replay-templates-empty')).toBeVisible()
  const name = dialog.getByRole('textbox', { name: '模板名字' })
  await expect(name).toHaveValue(/^SIM1USDT\.P 1m /)
  await name.fill('急跌练习')
  await dialog.getByRole('button', { name: '存成模板' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('已存为「急跌练习」')
  const list = dialog.getByRole('list', { name: '存过的回放模板' })
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list).toContainText('急跌练习')
  await expect(list).toContainText('×10')
  await dialog.getByRole('button', { name: '关闭' }).last().click()
  await expect(dialog).toHaveCount(0)

  // 跳回实时、图表周期也改了：从模板开始时换回模板的，从起点开始（不是看到的那一根），暂停着。
  await bar(page).getByRole('button', { name: '跳回实时' }).click()
  await expect(bar(page)).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settings({ timeframe: 'M5' }))
  await enter(page)
  await bar(page).getByRole('button', { name: '模板…' }).click()
  await dialog.getByRole('button', { name: '从头开始「急跌练习」' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(state(page)).toHaveText('已暂停')
  await expect.poll(() => lastTime(page), { timeout: 20_000 }).toBe(start)
  await expect(bar(page).getByRole('combobox', { name: '回放速度' })).toHaveText('×10')
  expect(
    await page.evaluate(() =>
      window.panelHarness.actions.filter((action) => action.type === 'set' && action.key === 'timeframe').at(-1),
    ),
  ).toMatchObject({ value: 'M1' })

  await bar(page).getByRole('button', { name: '回放模板' }).click()
  await dialog.getByRole('button', { name: '删除「急跌练习」' }).click()
  await expect(dialog.getByTestId('replay-templates-empty')).toBeVisible()
})

test('图上右键没有「存成回放模板…」（#1832）：存模板的入口只在回放栏的「回放模板」', async ({ page }) => {
  await openChart(page)
  const all = await times(page)
  const point = await settledPointOf(page, all[all.length - 1 - 40])
  await page.mouse.click(point.x, point.y, { button: 'right' })
  const chartMenu = page.getByRole('menu', { name: '图表菜单' })
  await expect(chartMenu).toBeVisible()
  await expect(chartMenu.getByRole('menuitem', { name: '存成回放模板…' })).toHaveCount(0)
})
