import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 数据窗口（#197）：图右侧停靠的一栏读数。测试台里模拟行情，时间固定在 03:00 UTC（今天的柱从 0 点起，没有空档），页面时区 UTC。
// 断言的都是用户看得到的：数据窗口里的字、跟图例同一根柱上的字是不是一样、图的宽度在开关后变没变；
// 十字线用真实的鼠标移，指标用真实的指标库对话框加，不拿图表引擎的内部当答案（柱的开高低收取自引擎的柱，按图的价格精度写成字，当独立的参照）。

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const pad = (value: number) => String(value).padStart(2, '0')
/** 一根柱的日期（年-月-日 星期）和时刻（时:分），拼起来是十字线标签的样子；页面时区是 UTC。 */
const stampDate = (time: number) => {
  const at = new Date(time)
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ${WEEKDAYS[at.getUTCDay()]}`
}
const stampClock = (time: number) => {
  const at = new Date(time)
  return `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`
}

type Layer = { id: string; ref: string; hidden: boolean }

async function openChart(
  page: Page,
  settings: Record<string, unknown> = {},
  { layers = [] as Layer[], connect = true, width = 640 } = {},
) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width,
    height: 360,
    settings: { timeframe: 'M5', showDataWindow: true, ...settings },
    layers,
    connect,
    // 03:03:30：最新一根（03:00 的 5 分钟柱）已经走了几分钟，开高低收各不相同，对不上的话看得出来。
    time: FIXED_TIME + 210_000,
  })
  if (connect) {
    await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 30, undefined, {
      timeout: 20_000,
    })
  }
  await page.evaluate(() => window.panelHarness.settle())
}

/** 数据窗口顶上那组（日期、时间、开盘、最高、最低、收盘、涨跌、成交量）：标签 → 字。 */
const windowRows = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.kc-data-window .kc-dw-body > .kc-dw-rows .kc-dw-row')].map((row) => [
        row.querySelector('dt')!.textContent!,
        row.querySelector('dd')!.textContent!,
      ]),
    ),
  )

/** 数据窗口里那根柱的日期和时刻拼成十字线标签的样子。 */
const windowStamp = async (page: Page) => {
  const rows = await windowRows(page)
  return `${rows['日期']} ${rows['时间']}`
}

/** 图例品种行里的读数：标签（开、高、低、收、涨跌、量）→ 字（滚动的数字只取新的那一份）。 */
const legendRows = (page: Page) =>
  page.evaluate(() => {
    const rows: Record<string, string> = {}
    for (const kv of document.querySelectorAll('.kc-legend-row.is-symbol .kc-legend-kv')) {
      const copy = kv.cloneNode(true) as HTMLElement
      const label = copy.querySelector('i')!.textContent!
      copy.querySelector('i')!.remove()
      copy.querySelectorAll('.k-roll-out').forEach((node) => node.remove())
      rows[label] = copy.textContent!
    }
    return rows
  })

/** 数据窗口跟图例读的是同一根柱：六项逐项对。 */
async function expectSameAsLegend(page: Page) {
  const win = await windowRows(page)
  const legend = await legendRows(page)
  expect({
    开盘: win['开盘'],
    最高: win['最高'],
    最低: win['最低'],
    收盘: win['收盘'],
    涨跌: win['涨跌'],
    成交量: win['成交量'],
  }).toEqual({
    开盘: legend['开'],
    最高: legend['高'],
    最低: legend['低'],
    收盘: legend['收'],
    涨跌: legend['涨跌'],
    成交量: legend['量'],
  })
  return win
}

/** 从右数第 back 根柱：开盘时间、按图的价格精度写好的开高低收，和鼠标要去的位置（十字线层画布左上角 + 柱的 x、收盘价的 y）。 */
const barAt = (page: Page, back: number) =>
  page.evaluate((back) => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - back]
    const precision = chart.options().precision!
    const overlay = chart.element.querySelectorAll('canvas')[1].getBoundingClientRect()
    return {
      time: bar.time,
      open: bar.open.toFixed(precision),
      high: bar.high.toFixed(precision),
      low: bar.low.toFixed(precision),
      close: bar.close.toFixed(precision),
      x: overlay.left + chart.timeToCoordinate(bar.time)!,
      y: overlay.top + chart.priceToCoordinate(bar.close)!,
    }
  }, back)

/** 鼠标移到图上，等数据窗口换到那一根（鼠标事件在页面的下一帧才处理）。 */
async function hover(page: Page, back: number) {
  const bar = await barAt(page, back)
  await page.mouse.move(bar.x, bar.y)
  await expect.poll(() => windowStamp(page), { timeout: 10_000 }).toBe(`${stampDate(bar.time)} ${stampClock(bar.time)}`)
  await expect(page.locator('.kc-dw-tag')).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settle())
  return bar
}

/** 鼠标离开图（落在面板外），十字线没了、读数回到最新一根。 */
async function leave(page: Page) {
  await page.mouse.move(670, 350)
  await expect(page.locator('.kc-dw-tag')).toHaveText('最新')
  await page.evaluate(() => window.panelHarness.settle())
}

test('chart-data-window: 十字线不在图上时读最新一根，跟图例一致', async ({ page }) => {
  await openChart(page)
  const box = await page.locator('.kc-data-window').boundingBox()
  expect(box!.width).toBeGreaterThan(150)
  expect(box!.height).toBeGreaterThan(200)
  await expect(page.locator('.kc-dw-tag')).toHaveText('最新')
  const last = await barAt(page, 1)
  const win = await expectSameAsLegend(page)
  expect(win).toMatchObject({
    日期: stampDate(last.time),
    时间: stampClock(last.time),
    开盘: last.open,
    最高: last.high,
    最低: last.low,
    收盘: last.close,
  })
  expect(win['涨跌']).toMatch(/^[+-]\d+\.\d+ \([+-]\d+\.\d\d%\)$/)
  expect(win['成交量']).toMatch(/^\d/)
})

test('chart-data-window: 十字线移到哪一根就读哪一根，移开回到最新', async ({ page }) => {
  await openChart(page)
  const bar = await hover(page, 12)
  const win = await expectSameAsLegend(page)
  expect(win).toMatchObject({
    日期: stampDate(bar.time),
    时间: stampClock(bar.time),
    开盘: bar.open,
    最高: bar.high,
    最低: bar.low,
    收盘: bar.close,
  })
  const other = await hover(page, 25)
  expect(other.time).not.toBe(bar.time)
  expect(await expectSameAsLegend(page)).toMatchObject({ 时间: stampClock(other.time), 收盘: other.close })
  await leave(page)
  const last = await barAt(page, 1)
  expect(await expectSameAsLegend(page)).toMatchObject({ 时间: stampClock(last.time), 收盘: last.close })
})

test('chart-data-window: 改价格精度，光标不动数据窗口也跟着换写法', async ({ page }) => {
  await openChart(page, { precision: '3' })
  expect((await windowRows(page))['收盘']).toMatch(/^\d+\.\d{3}$/)
  await page.evaluate(() => window.panelHarness.settings({ precision: '1' }))
  await expect.poll(async () => (await windowRows(page))['收盘']).toMatch(/^\d+\.\d$/)
  expect(await expectSameAsLegend(page)).toBeTruthy()
})

/** 在图上右键，打开菜单。 */
async function openMenu(page: Page) {
  await page.locator('.kc-chart-plot').click({ button: 'right', position: { x: 200, y: 150 } })
  await expect(page.getByRole('menu', { name: '图表菜单' })).toBeVisible()
}

test('chart-data-window: 加一个指标后多出它的值（副图的、多条线的都在），值跟图例一致', async ({ page }) => {
  await openChart(page, {}, { layers: [{ id: 'b1', ref: 'bollinger', hidden: false }] })
  // 开始只有布林带一节，三条线；它的值就是图例里那一行写的。
  await expect(page.locator('.kc-dw-section')).toHaveCount(1)
  const boll = page.locator('.kc-dw-section[aria-label="BB 20 2 收盘"]')
  await expect(boll.locator('dt')).toHaveText(['上轨', '中轨', '下轨'])
  const legendBoll = page.locator('.kc-legend-row', { hasText: 'BB 20 2 收盘' }).locator('.kc-legend-kv')
  const values = await boll.locator('dd').allTextContents()
  expect(values).toEqual(await legendBoll.allTextContents())
  for (const value of values) expect(value).toMatch(/^\d+\.\d+$/)

  // 右键菜单 › 添加指标…，在指标库里搜 RSI、回车添加（RSI 画在自己的副图里）。
  await openMenu(page)
  await page.getByRole('menuitem', { name: /添加指标/ }).click()
  await page.getByRole('textbox', { name: '搜索指标' }).fill('RSI')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.kc-dw-section')).toHaveCount(2)
  const rsi = page.locator('.kc-dw-section[aria-label="RSI 14 收盘"]')
  await expect(rsi.locator('dt')).toHaveText(['RSI'])
  const pane = page.locator('.kc-legend.is-pane .kc-legend-kv')
  await expect(rsi.locator('dd')).toHaveText(/^\d+\.\d\d$/)
  expect(await rsi.locator('dd').textContent()).toBe(await pane.textContent())

  // 十字线移到更早的一根：副图图例变了，数据窗口里 RSI 跟着变，仍然一样。
  const before = await rsi.locator('dd').textContent()
  await hover(page, 20)
  await expect.poll(() => rsi.locator('dd').textContent()).not.toBe(before)
  expect(await rsi.locator('dd').textContent()).toBe(await pane.textContent())
  expect(await boll.locator('dd').allTextContents()).toEqual(await legendBoll.allTextContents())
})

test('chart-data-window: 开关——右键菜单打开、关闭按钮收起，图的宽度跟着变', async ({ page }) => {
  await openChart(page, { showDataWindow: false })
  await expect(page.locator('.kc-data-window')).toHaveCount(0)
  const width = () => page.evaluate(() => window.panelHarness.chart()!.element.getBoundingClientRect().width)
  // 绘图区只在数据窗口开着时裁剪（图例太长不盖到数据窗口上）；关着时跟没有这一栏之前一样，什么都不裁。
  const plotOverflow = () => page.evaluate(() => getComputedStyle(document.querySelector('.kc-chart-plot')!).overflow)
  const full = await width()
  expect(await plotOverflow()).toBe('visible')

  await openMenu(page)
  const item = page.getByRole('menuitemcheckbox', { name: /数据窗口/ })
  await expect(item).toHaveAttribute('aria-checked', 'false')
  await item.click()
  await expect(page.locator('.kc-data-window')).toBeVisible()
  await expect.poll(width).toBeLessThan(full - 150)
  expect(await plotOverflow()).toBe('hidden')
  // 设置存下了：动作经 ctx.dispatch 发出，不走旁路。
  expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
    type: 'set',
    key: 'showDataWindow',
    value: true,
  })

  await openMenu(page)
  await expect(page.getByRole('menuitemcheckbox', { name: /数据窗口/ })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: '关闭数据窗口' }).click()
  await expect(page.locator('.kc-data-window')).toHaveCount(0)
  await expect.poll(width).toBe(full)
  expect(await plotOverflow()).toBe('visible')
})

test('chart-data-window: 没连接时每一项是「—」，不放样本数', async ({ page }) => {
  await openChart(page, {}, { layers: [{ id: 'b1', ref: 'bollinger', hidden: false }], connect: false })
  const win = await windowRows(page)
  expect(Object.values(win).every((text) => text === '—')).toBe(true)
  expect(Object.keys(win)).toEqual(['日期', '时间', '开盘', '最高', '最低', '收盘', '涨跌', '成交量'])
  await expect(page.locator('.kc-dw-tag')).toHaveCount(0)
  await expect(page.locator('.kc-dw-section[aria-label="BB 20 2 收盘"] .kc-dw-note')).toHaveText('—')
})

/** 数据窗口顶上那组里每一行的值有没有被截掉：写出来的字比盒子宽（scrollWidth > clientWidth）就是被省略号截了。 */
const truncatedRows = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.kc-data-window .kc-dw-body > .kc-dw-rows .kc-dw-row')]
      .filter((row) => {
        const value = row.querySelector('dd')!
        return value.scrollWidth > value.clientWidth
      })
      .map((row) => row.querySelector('dt')!.textContent),
  )

test('chart-data-window: 窄到最窄 176px，日期和时间也完整可读，不被截掉', async ({ page }) => {
  // 面板 400 宽，数据窗口取最窄的 176px。时间单独一行，「时:分」不会被前面的日期挤掉。
  await openChart(page, {}, { width: 400 })
  const box = await page.locator('.kc-data-window').boundingBox()
  expect(Math.round(box!.width)).toBe(176)
  const last = await barAt(page, 1)
  const win = await windowRows(page)
  expect(win['日期']).toBe(stampDate(last.time))
  expect(win['时间']).toBe(stampClock(last.time))
  expect(await truncatedRows(page)).toEqual([])
  // 看得见：时间那一行的值整个落在数据窗口里。
  const time = await page.locator('.kc-data-window .kc-dw-row', { hasText: '时间' }).locator('dd').boundingBox()
  expect(time!.width).toBeGreaterThan(20)
  expect(time!.x + time!.width).toBeLessThanOrEqual(box!.x + box!.width)
})

test('chart-data-window: 日线只有日期一行，没有时间', async ({ page }) => {
  await openChart(page, { timeframe: 'D' })
  const win = await windowRows(page)
  expect(Object.keys(win)).toEqual(['日期', '开盘', '最高', '最低', '收盘', '涨跌', '成交量'])
  const last = await barAt(page, 1)
  expect(win['日期']).toBe(stampDate(last.time))
})
