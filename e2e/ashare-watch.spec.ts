// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM_INSTRUMENTS } from '../packages/market/src/sim/index.ts'
import { FIXED_TIME as FIXED, openPanel, setTime } from './support'

// A 股异动事件源（#2236，接注意力路由 #2209）：测试车道里有可拨的时钟与模拟的 A 股异动（605990 在 10:15 封涨停、10:30 打开、10:45 封回）。
// 开着收件箱，车道从 10:00 一段一段拨到 10:46，依次出现 涨停 → 炸板 → 回封 三条，每条写明推送的渠道与原因；开头那一轮只记基线、不补发之前的异动。

/** 北京时间的那一刻（毫秒）；2026-10-22 是周四、交易日。 */
const beijing = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

test('拨时钟喂涨停、炸板、回封：收件箱依次出现三条，每条带渠道与原因', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 收件箱存在本机服务里：把页面里的「找服务」交给收件箱（桌面壳那条路），指向这条车道。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  await openPanel(page, { kind: 'inbox', symbol: null, width: 720, height: 640, time: beijing('10:00') })
  const list = page.getByRole('list', { name: '收件箱' })

  // 基线：10:00 之前已有的异动不补发，收件箱里没有 A 股异动。
  await expect(list.getByRole('button', { name: /涨停|炸板|回封/ })).toHaveCount(0)

  await setTime(page, beijing('10:16'))
  await expect(list.getByRole('button', { name: /涨停：/ })).toHaveCount(1, { timeout: 30_000 })
  await setTime(page, beijing('10:31'))
  await expect(list.getByRole('button', { name: /炸板：/ })).toHaveCount(1, { timeout: 30_000 })
  await setTime(page, beijing('10:46'))
  await expect(list.getByRole('button', { name: /回封：/ })).toHaveCount(1, { timeout: 30_000 })

  // 点开回封那条：来源写 A 股异动，正文里有渠道与原因。
  await list.getByRole('button', { name: /回封：/ }).click()
  const doc = page.getByRole('article', { name: /回封：/ })
  await expect(doc).toContainText('推送：')
  await expect(doc).toContainText('不推送（与持仓无关）')
  await expect(list).toContainText('A 股异动')
  expect(errors).toEqual([])
})

// 多股分时（#2236）：12 个品种的自选列表一屏全看见（每格有名字、现价和今日分时线），点一格、同一联动组里的图表换到那只。
test('多股分时：12 只自选一屏全在，点一格图表跟着切', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 取模拟行情的前 10 个品种；后两只是目录里认不出的代码（自选里本来就可能有）：格子照样占位、只写代码，不画线、不编数。
  const known = SIM_INSTRUMENTS.slice(0, 10).map((item) => item.ref)
  const refs = [...known, '600000.XSHG', '000001.XSHE']
  const watchlists = [{ id: 'w-12', name: '十二只', items: refs.map((ref) => ({ type: 'symbol', ref })), sort: null }]
  await page.setViewportSize({ width: 1500, height: 800 })
  await openPanel(page, {
    kind: 'multiMinute',
    symbol: refs[0]!,
    group: 'A',
    width: 760,
    height: 700,
    time: FIXED,
    watchlists,
    settings: { list: 'w-12' },
    peer: { kind: 'chart', symbol: refs[0]!, settings: {} },
  })
  const region = page.getByRole('region', { name: '多股分时：十二只' })
  const cells = region.getByRole('button')
  await expect(cells).toHaveCount(12)
  // 12 格都在可见区里：不滚动，每格有可见的尺寸、整个落在面板内。
  const frame = (await region.boundingBox())!
  for (const cell of await cells.all()) {
    await expect(cell).toBeVisible()
    const box = (await cell.boundingBox())!
    expect(box.width).toBeGreaterThan(60)
    expect(box.height).toBeGreaterThan(60)
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height + 1)
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 1)
  }
  // 认得的 10 只，分时线都画出来了（有数据才有折线）。
  await expect
    .poll(() => region.locator('svg.kc-mini-intraday polyline').count(), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(known.length)

  // 旁边同组的图表一开始是第一只；点第六格（模拟深主板 004998），图表换成它（图的读屏名写着当前品种）。
  const chart = page.locator('#pane2')
  await expect(chart.getByRole('group', { name: 'SIM1USDT.P 图表' })).toBeVisible()
  await cells.nth(5).click()
  await expect(chart.getByRole('group', { name: '004998 图表' })).toBeVisible()
  await expect(chart.getByRole('group', { name: 'SIM1USDT.P 图表' })).toHaveCount(0)
  await expect(cells.nth(5)).toHaveClass(/is-current/)
  await page.screenshot({ path: testInfo.outputPath('multi-minute-12.png') })
  expect(errors).toEqual([])
})

// ETF 前复权与价格精度（#2693，TSP I06 / W20）：模拟 ETF 589990（最小价位 0.001，2026-08-17 一拆二并派 0.02）与模拟沪主板 605990。
// 自选与个股详情里 ETF 三位小数、股票两位；ETF 日 K 点 ADJ 切到前复权，拆分之前的柱按比例变了（拆分前收盘约是拆分后的两倍，
// 前复权后接得上），底栏写「前复权 · 因子 2026-08-17」。
const ETF = '589990.XSHG'
const STOCK = '605990.XSHG'
const decimalsOf = (text: string) => text.replace(/[^\d.]/g, '').split('.')[1]?.length ?? 0

test('ETF 三位、股票两位；ETF 日 K 切前复权带方式与因子日期', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 图要宽过 600px，复权标注才在底栏上（窄了只留在 ADJ 的提示里，见 symbol.css）。
  await page.setViewportSize({ width: 1600, height: 800 })
  const watchlists = [
    { id: 'w-etf', name: 'ETF与股票', items: [ETF, STOCK].map((ref) => ({ type: 'symbol', ref })), sort: null },
  ]
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    width: 760,
    height: 700,
    watchlists,
    settings: { list: 'w-etf' },
    peer: { kind: 'chart', symbol: ETF, settings: { timeframe: 'D' } },
  })
  const watch = page.locator('#pane')
  for (const [code, places] of [
    ['589990', 3],
    ['605990', 2],
  ] as const) {
    const price = watch.getByRole('row').filter({ hasText: code }).getByRole('gridcell').nth(1)
    await expect(price).toHaveText(/\d+\.\d+/, { timeout: 30_000 })
    expect(decimalsOf(await price.innerText()), `${code} 自选现价`).toBe(places)
  }

  const chart = page.locator('#pane2')
  await page.waitForFunction(
    () => (window.panelHarness.chart('harness2')?.mainSeries().bars().length ?? 0) > 0,
    undefined,
    {
      timeout: 30_000,
    },
  )
  const splitDay = Date.parse('2026-08-17T00:00:00Z')
  /** 拆分前最后一根的收盘 ÷ 拆分那根的开盘：不复权约 2，前复权约 1。 */
  const gap = () =>
    page.evaluate((split) => {
      const bars = window.panelHarness.chart('harness2')!.mainSeries().bars()
      const at = bars.findIndex((bar) => bar.time >= split)
      return at > 0 ? bars[at - 1].close / bars[at].open : null
    }, splitDay)
  expect(await gap()).toBeGreaterThan(1.8)
  await expect(chart.getByTestId('chart-adjust-note')).toHaveCount(0)
  await chart.getByRole('button', { name: '复权' }).click()
  const note = chart.getByTestId('chart-adjust-note')
  await expect(note).toBeVisible()
  await expect(note).toHaveText('前复权 · 因子 2026-08-17')
  await expect.poll(gap, { timeout: 15_000 }).toBeLessThan(1.1)
  await page.screenshot({ path: testInfo.outputPath('etf-forward-adjust.png') })
  expect(errors).toEqual([])
})

test('个股详情：ETF 现价与五档三位，股票两位（两个面板不联动，各看各的）', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1000, height: 900 })
  await openPanel(page, {
    kind: 'symbolDetails',
    symbol: ETF,
    width: 460,
    height: 860,
    peer: { kind: 'symbolDetails', symbol: STOCK, group: null },
  })
  for (const [pane, places] of [
    ['#pane', 3],
    ['#pane2', 2],
  ] as const) {
    const price = page.locator(pane).getByTestId('sd-price')
    await expect(price).toHaveText(/\d+\.\d+/, { timeout: 30_000 })
    expect(decimalsOf(await price.innerText()), `${pane} 现价`).toBe(places)
    // 五档的价位跟现价同一精度。
    const depth = page.locator(pane).locator('[data-testid="sd-depth"][data-state="ready"]')
    const level = depth.locator('.kc-sd-book-price').first()
    await expect(level).toHaveText(/\d+\.\d+/, { timeout: 30_000 })
    expect(decimalsOf(await level.innerText()), `${pane} 五档`).toBe(places)
    await expect(page.locator(pane).getByTestId('sd-volume')).toBeVisible({ timeout: 30_000 })
  }
  // ETF 3 个月绩效跨过 08-17 的一拆二：按前复权的日 K 算，不是不复权的「约 −45%」假跌（模拟 ETF 的年化波动 30%，三个月的涨跌远小于 30%）。
  const quarter = page.locator('#pane [data-period="3M"] .kc-sd-cell-value')
  await expect(quarter).toHaveText(/^[+-−]?\d+\.\d+%$/, { timeout: 30_000 })
  expect(Math.abs(Number((await quarter.innerText()).replace('−', '-').replace('%', '')))).toBeLessThan(30)
  await page.screenshot({ path: testInfo.outputPath('details-etf-stock.png') })
})
