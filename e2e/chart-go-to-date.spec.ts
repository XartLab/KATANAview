// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'
import { dateTimeField, fillDateTime } from './date-time-input'

// 转到日期、自定义区间、区间快捷键（#194）：模拟行情下，时间固定在 2026-10-08 03:00 UTC，时区设置默认 UTC。
// 工具条不在测试台里，对话框从 Alt+G 和图下方的「转到」打开。模拟行情的历史从 2024-01-01 起。
// 面板放宽：快捷键的 1D（1 分钟）、5D（5 分钟）有一千多根柱，窄面板放不下（柱宽有下限）。

const HOUR = 3_600_000
const DAY = 24 * HOUR

async function openChart(page: Page, settings: Record<string, unknown> = {}, width = 1000) {
  await page.setViewportSize({ width: 1100, height: 560 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width, height: 460, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  // 数据到了不等于画过了：第一次画时价格轴量出宽度，绘图区变窄，可见范围的左端会挪一根。等画过再读。
  await page.evaluate(() => window.panelHarness.settle())
}

type Seen = { crosshair: (number | null)[]; price: (number | null)[]; external: boolean[] }
declare global {
  interface Window {
    seen: Seen
  }
}

/** 记下十字线停过的柱（开盘时间；没有十字线是 null）、横线的价格，以及它是不是宿主摆的（external）。 */
const recordCrosshair = (page: Page) =>
  page.evaluate(() => {
    window.seen = { crosshair: [], price: [], external: [] }
    window.panelHarness.chart()!.subscribeCrosshair((event) => {
      window.seen.crosshair.push(event.bar?.time ?? null)
      window.seen.price.push(event.price)
      window.seen.external.push(event.external)
    })
  })

const lastCrosshair = (page: Page) => page.evaluate(() => window.seen.crosshair.at(-1))

/** 现在看得见的第一根、最后一根（开盘时间）。 */
const visible = (page: Page) => page.evaluate(() => window.panelHarness.chart()!.visibleTimeRange())

const bars = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => bar.time),
  )

const timeframe = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.filter((action) => action.type === 'set' && action.key === 'timeframe').at(-1),
  )

async function openDialog(page: Page) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+g')
  const dialog = page.getByRole('dialog', { name: '转到日期' })
  await expect(dialog).toBeVisible()
  return dialog
}

/** 对话框的画布：x 那一列的像素（整张图含十字线层的截图），看十字线画在不在那一列。 */
const column = (page: Page, time: number) =>
  page.evaluate((barTime) => {
    const chart = window.panelHarness.chart()!
    const canvas = chart.screenshot()
    const x = Math.round((chart.timeToCoordinate(barTime) ?? -1) * (canvas.width / chart.element.clientWidth))
    const data = canvas.getContext('2d')!.getImageData(x, 0, 1, canvas.height).data
    return Array.from(data)
  }, time)

/** 那一根收盘价的高度上、竖线左边一段的像素（整张图含十字线层）：横线画在收盘价上，这一段就比没有十字线时多了东西。 */
const closeRow = (page: Page, time: number) =>
  page.evaluate((barTime) => {
    const chart = window.panelHarness.chart()!
    const bar = chart
      .mainSeries()
      .bars()
      .find((item) => item.time === barTime)!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const y = Math.round((chart.priceToCoordinate(bar.close) ?? -1) * scale)
    if (y < 0 || y >= canvas.height) return null
    const x = Math.round((chart.timeToCoordinate(barTime) ?? 0) * scale)
    return Array.from(canvas.getContext('2d')!.getImageData(Math.max(0, x - 120 * scale), y, 80 * scale, 1).data)
  }, time)

const frames = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })

test('go-to-date：Alt+G 打开，补历史到那一刻，放进视野，十字线停在那一根上', async ({ page }) => {
  await openChart(page, { timeframe: 'H1' })
  const target = Date.UTC(2026, 7, 15, 12, 30)
  const barTime = Date.UTC(2026, 7, 15, 12)
  // 一开始图上只有最近 500 根小时线，那一刻还没加载。
  expect((await bars(page))[0]).toBeGreaterThan(target)
  await recordCrosshair(page)

  const dialog = await openDialog(page)
  await fillDateTime(dialog, '转到的日期', '2026-08-15')
  await fillDateTime(dialog, '转到的时刻', '12:30')
  // 浏览器语言是 en-US，框里照样是 年-月-日 与 24 小时制（#368），不是 mm/dd/yyyy
  await expect(dateTimeField(dialog, '转到的日期')).toHaveText('2026-08-15')
  await expect(dateTimeField(dialog, '转到的时刻')).toHaveText('12:30')
  await dialog.getByRole('button', { name: '转到', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  // 补上了历史：最早一根不晚于那一刻；看得见的范围包含它，并且它大致在正中。
  expect((await bars(page))[0]).toBeLessThanOrEqual(target)
  const range = (await visible(page))!
  expect(range.from).toBeLessThan(barTime)
  expect(range.to).toBeGreaterThan(barTime)
  expect(Math.abs((range.from + range.to) / 2 - barTime)).toBeLessThan(3 * HOUR)
  // 十字线摆在 12:00 那一根（12:30 在它里面），横线在它的收盘价，图上那一列确实画了线。
  expect(await lastCrosshair(page)).toBe(barTime)
  expect(await page.evaluate(() => window.seen.external.at(-1))).toBe(true)
  // 价格轴缓动到看得见那一根的收盘价以后，横线画在它的高度上（事件只在摆的那一刻发，那时轴还没到位，不读它）。
  let drawn: number[] | null = null
  await expect
    .poll(
      async () => {
        const row = await closeRow(page, barTime)
        const settled = row !== null && JSON.stringify(row) === JSON.stringify(drawn)
        drawn = row
        return settled
      },
      { timeout: 10_000 },
    )
    .toBe(true)
  const withLine = await column(page, barTime)
  await page.evaluate(() => window.panelHarness.chart()!.setCrosshair(null))
  await frames(page)
  expect(await column(page, barTime)).not.toEqual(withLine)
  expect(await closeRow(page, barTime)).not.toEqual(drawn)
  // 正好落在一根里：不写说明。
  await expect(page.locator('.kc-chart-badges')).toHaveCount(0)
})

test('go-to-date：早于第一根落到最早的一根，晚于最后一根落到最新的一根，都写说明', async ({ page }) => {
  await openChart(page, { timeframe: 'D' })
  await recordCrosshair(page)

  // 图下方的「转到」也能打开；2023 年模拟行情还没有，补到头也到不了，落到最早的一根。
  await page.getByRole('button', { name: '转到' }).click()
  let dialog = page.getByRole('dialog', { name: '转到日期' })
  await fillDateTime(dialog, '转到的日期', '2023-05-01')
  await dialog.getByRole('button', { name: '转到', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const first = (await bars(page))[0]
  expect(first).toBe(Date.UTC(2024, 0, 1))
  expect(await lastCrosshair(page)).toBe(first)
  await expect(page.locator('.kc-chart-badges')).toContainText(
    '周一 2023-05-01 早于第一根柱，已落到最早的一根（周一 2024-01-01）',
  )

  // 2026-12-01 还没有柱：落到最新的一根（今天）。
  dialog = await openDialog(page)
  await fillDateTime(dialog, '转到的日期', '2026-12-01')
  await dialog.getByRole('button', { name: '转到', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await lastCrosshair(page)).toBe(Date.UTC(2026, 9, 8))
  await expect(page.locator('.kc-chart-badges')).toContainText(
    '周二 2026-12-01 还没有柱，已落到最新的一根（周四 2026-10-08）',
  )
})

test('go-to-date：日期框右边的日历：打开在框里的那个月，点一天填进去、日历关上，对话框还开着', async ({ page }) => {
  await openChart(page, { timeframe: 'D' })
  const dialog = await openDialog(page)
  await fillDateTime(dialog, '转到的日期', '2026-08-15')
  await dialog.getByRole('button', { name: '选转到的日期' }).click()
  const calendar = page.getByRole('dialog', { name: '转到的日历' })
  await expect(calendar.getByRole('heading')).toHaveText('2026年8月')
  await calendar.getByRole('button', { name: /2026年8月20日/ }).click()
  await expect(calendar).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dateTimeField(dialog, '转到的日期')).toHaveText('2026-08-20')
})

test('go-to-date：日期不合法留在对话框里写原因，不动图', async ({ page }) => {
  await openChart(page, { timeframe: 'D' })
  const before = await visible(page)
  const dialog = await openDialog(page)
  await fillDateTime(dialog, '转到的日期', '')
  await dialog.getByRole('button', { name: '转到', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('请选一个日期')
  await expect(dialog).toBeVisible()
  expect(await visible(page)).toEqual(before)
})

test('go-to-date：自定义区间把可见范围设成起、止（止不写时刻是当天结束）', async ({ page }) => {
  await openChart(page, { timeframe: 'H1' })
  await page.getByRole('button', { name: '转到' }).click()
  const dialog = page.getByRole('dialog', { name: '转到日期' })
  await dialog.getByRole('button', { name: '自定义区间' }).click()
  await fillDateTime(dialog, '起的日期', '2026-08-10')
  await fillDateTime(dialog, '起的时刻', '06:00')
  await fillDateTime(dialog, '止的日期', '2026-08-12')
  await dialog.getByRole('button', { name: '显示这一段' }).click()
  await expect(dialog).toHaveCount(0)

  // 补上了 8 月的历史；首尾正好是 8 月 10 日 06:00 那根和 8 月 12 日 23:00 那根。
  expect(await visible(page)).toEqual({ from: Date.UTC(2026, 7, 10, 6), to: Date.UTC(2026, 7, 12, 23) })
})

test('go-to-date：自定义区间起在止之后不接受', async ({ page }) => {
  await openChart(page, { timeframe: 'H1' })
  await page.getByRole('button', { name: '转到' }).click()
  const dialog = page.getByRole('dialog', { name: '转到日期' })
  await dialog.getByRole('button', { name: '自定义区间' }).click()
  await fillDateTime(dialog, '起的日期', '2026-09-20')
  await fillDateTime(dialog, '止的日期', '2026-09-10')
  await dialog.getByRole('button', { name: '显示这一段' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('起要在止之前')
})

test('go-to-date：区间快捷键同时改周期和可见范围', async ({ page }) => {
  await openChart(page, { timeframe: 'H1' })
  const rangeBar = page.getByRole('group', { name: '区间' })
  const last = async () => (await bars(page)).at(-1)!

  // 5D：5 分钟线，最新一根往回 5 天。
  await rangeBar.getByRole('button', { name: '5D' }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'M5' })
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe((await last()) - 5 * DAY)
  expect((await visible(page))!.to).toBe(await last())

  // 1D：1 分钟线，往回 1 天。
  await rangeBar.getByRole('button', { name: '1D' }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'M1' })
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe((await last()) - DAY)

  // YTD：日线，今年 1 月 1 日起。
  await rangeBar.getByRole('button', { name: 'YTD' }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'D' })
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe(Date.UTC(2026, 0, 1))

  // 1Y：日线（TradingView 的 1Y 是 1 day intervals），一年前（按日历）起，到最新一根。YTD 也是日线，周期不变，范围直接换。
  await rangeBar.getByRole('button', { name: '1Y' }).click()
  const daily = new Date(await last())
  const yearAgo = Date.UTC(daily.getUTCFullYear() - 1, daily.getUTCMonth(), daily.getUTCDate())
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe(yearAgo)
  expect(await timeframe(page)).toMatchObject({ value: 'D' })
  expect((await visible(page))!.to).toBe(await last())

  // 5Y：周线，周期从日线换成周线，范围 5 年（数据源没有那么早，从第一根起）。
  await rangeBar.getByRole('button', { name: '5Y' }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'W' })
  await expect
    .poll(async () => {
      const first = (await bars(page))[0]
      return first < yearAgo - 100 * DAY && (await visible(page))!.from === first
    })
    .toBe(true)

  // All：月线，从第一根（模拟行情的 2024-01）到最新一根。
  await rangeBar.getByRole('button', { name: 'All' }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'MN' })
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe(Date.UTC(2024, 0, 1))
  expect((await visible(page))!.to).toBe(await last())
})

test('go-to-date：区间比数据源有的还长时写说明', async ({ page }) => {
  await openChart(page, { timeframe: 'D' })
  await page.getByRole('group', { name: '区间' }).getByRole('button', { name: '5Y' }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'W' })
  await expect(page.locator('.kc-chart-badges')).toContainText('数据源最早只到 周一 2024-01-01', { timeout: 15_000 })
  expect((await visible(page))!.from).toBe((await bars(page))[0])
})

test('go-to-date：宽面板区间条是一排按钮，没有下拉', async ({ page }) => {
  await openChart(page, { timeframe: 'D' })
  const rangeBar = page.getByRole('group', { name: '区间' })
  await expect(rangeBar.getByRole('button', { name: '1Y' })).toBeVisible()
  await expect(rangeBar.getByRole('combobox')).toHaveCount(0)
})

test('go-to-date：窄面板区间收成下拉，「转到」始终看得见、点得到；选一个区间周期和范围照样变', async ({ page }) => {
  await openChart(page, { timeframe: 'H1' }, 320)
  const rangeBar = page.getByRole('group', { name: '区间' })
  const select = rangeBar.getByRole('combobox', { name: '区间' })

  // 一排按钮收起来了（不在页面上）；下拉在，还没点过区间写「区间」。
  await expect(rangeBar.getByRole('button', { name: '1Y' })).toHaveCount(0)
  await expect(select).toBeVisible()
  await expect(select).toHaveText('区间')

  // 「转到」真的落在条里：整个按钮在条的范围内，它中心那个点点到的就是它（不是被截掉、盖住或要滚才看得见）。
  const goTo = rangeBar.getByRole('button', { name: '转到' })
  await expect(goTo).toBeVisible()
  const placed = await page.evaluate(() => {
    const bar = document.querySelector('.kc-range-bar')!.getBoundingClientRect()
    const button = [...document.querySelectorAll<HTMLElement>('.kc-range-goto')].at(0)!
    const box = button.getBoundingClientRect()
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return {
      inside: box.left >= bar.left && box.right <= bar.right && box.width > 0,
      hit: hit === button || button.contains(hit),
    }
  })
  expect(placed).toEqual({ inside: true, hit: true })
  await goTo.click()
  await expect(page.getByRole('dialog', { name: '转到日期' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '转到日期' })).toHaveCount(0)

  // 从下拉里选 YTD：周期变日线，从今年 1 月 1 日起；触发器写最近点的区间。
  await select.click()
  await page.getByRole('option', { name: /^YTD/ }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'D' })
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe(Date.UTC(2026, 0, 1))
  await expect(select).toHaveText(/^YTD/)

  // 同一个区间再选一次：范围回到那一段（换了视图以后能一键回来）。
  await page.evaluate(() => window.panelHarness.chart()!.setVisibleLogicalRange({ from: 200, to: 260 }))
  expect((await visible(page))!.from).not.toBe(Date.UTC(2026, 0, 1))
  await select.click()
  await page.getByRole('option', { name: /^YTD/ }).click()
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe(Date.UTC(2026, 0, 1))

  // 5Y：周线。
  await select.click()
  await page.getByRole('option', { name: /^5Y/ }).click()
  await expect.poll(() => timeframe(page)).toMatchObject({ value: 'W' })
  await expect(select).toHaveText(/^5Y/)
})

test('go-to-date：窄面板下拉选一个新区间只应用一次（鼠标选中后的 click 不再补报一次）', async ({ page }) => {
  await openChart(page, { timeframe: 'D' }, 320)
  const select = page.getByRole('group', { name: '区间' }).getByRole('combobox', { name: '区间' })
  await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const original = chart.setVisibleLogicalRange.bind(chart)
    ;(window as unknown as { rangeCalls: number }).rangeCalls = 0
    chart.setVisibleLogicalRange = (range) => {
      ;(window as unknown as { rangeCalls: number }).rangeCalls++
      return original(range)
    }
  })
  await select.click()
  await page.getByRole('option', { name: /^YTD/ }).click()
  await expect.poll(async () => (await visible(page))?.from, { timeout: 15_000 }).toBe(Date.UTC(2026, 0, 1))
  // browser-practice-allow fixed-wait: 证明跳转之后 500 ms 内没有再发第二次 setVisibleRange（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => (window as unknown as { rangeCalls: number }).rangeCalls)).toBe(1)
})
