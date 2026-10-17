// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames, matches, remember } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 图上的回放交易（#253）：回放跟着这张图走、开一个回放账户后，图上画委托线与持仓线（标签条、✕）、成交箭头；拖线改价、
// 点 ✕ 撤单、从持仓线拖出止盈、右键平仓、左上角买卖条与「+」菜单下单，都经 Execution Gateway，断言落在台账与图上用户看到的东西
// （点中了哪条线：图表接口的 hitAt；成交箭头：清掉它后画布不一样）。模拟行情是时间的纯函数；往前拨墙上时间就是让回放往前走。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const PLOT_X = 300

type OrderRow = { id: string; state: string; price: string | null; stopPrice: string | null; comment: string }

const orders = (page: Page, account: string) =>
  page.evaluate((id) => window.agent!.execution.orders({ account: id }) as OrderRow[], account)
const working = async (page: Page, account: string) =>
  (await orders(page, account)).filter((order) => order.state === 'working')
const position = (page: Page, account: string) =>
  page.evaluate(
    (id) =>
      (window.agent!.execution.positions(id) as { qty: string; avgPrice: string | null }[]).find(
        (row) => row.qty !== '0',
      ) ?? null,
    account,
  )

/** 开一张图、让回放跟着它、开回放账户，把回放往前走二十分钟。 */
async function openTradingChart(page: Page) {
  await page.setViewportSize({ width: 1100, height: 760 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings: { timeframe: 'M1' },
    width: 1000,
    height: 420,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(() => {
    const result = window.panelHarness.execution.openReplayAccount({
      name: '图上交易',
      instrument: 'SIM1USDT.P@sim',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  })
  await setTime(page, FIXED_TIME + 120_000)
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) >= 15, undefined, {
    timeout: 30_000,
  })
  await expect(page.getByRole('button', { name: /^买 / })).toBeEnabled({ timeout: 30_000 })
  await frames(page)
  return account
}

/** 比最新价高一截的价（取最近二十根里最高价与最新收盘的中间，再高半个价位，在现价上方又在画面里）。 */
const priceAbove = (page: Page) =>
  page.evaluate(() => {
    const bars = window.panelHarness.chart()!.mainSeries().bars().slice(-20)
    const close = bars.at(-1)!.close
    const high = Math.max(...bars.map((bar) => bar.high))
    return Number(Math.max((close + high) / 2, close + 0.5).toFixed(1))
  })

/** 比最新价低一截的限价（取最近二十根里最低价与最新收盘的中间，再低半个价位，保证不会立刻成交）。 */
const limitBelow = (page: Page) =>
  page.evaluate(() => {
    const bars = window.panelHarness.chart()!.mainSeries().bars().slice(-20)
    const close = bars.at(-1)!.close
    const low = Math.min(...bars.map((bar) => bar.low))
    return Number(Math.min((close + low) / 2, close - 0.5).toFixed(1))
  })

const chartBox = async (page: Page) => (await page.locator('.kc-live-chart').boundingBox())!
const yOf = (page: Page, price: number) =>
  page.evaluate((p) => window.panelHarness.chart()!.priceToCoordinate(p)!, price)
const hitAt = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => window.panelHarness.chart()!.hitAt(px, py), [x, y] as const)

/** 在这条线（y）上找 ✕：沿 x 扫，第一个命中 id 以 :close 结尾的点。 */
const closeX = (page: Page, y: number) =>
  page.evaluate((py) => {
    const chart = window.panelHarness.chart()!
    for (let x = 0; x < chart.element.clientWidth; x += 2) if (chart.hitAt(x, py)?.endsWith(':close')) return x
    return null
  }, y)

test.describe('图上的回放交易', () => {
  test('chart-trade-order-line: 限价单画成带标签的虚线，拖线改价、点 ✕ 撤单', async ({ page }) => {
    const account = await openTradingChart(page)
    const limit = await limitBelow(page)
    await page.evaluate(
      ([id, price]) =>
        window.panelHarness.execution.place(
          { account: id, instrument: 'SIM1USDT.P@sim', side: 'buy', type: 'limit', qty: '1', price: String(price) },
          'ui',
        ),
      [account, limit] as const,
    )
    const [order] = await orders(page, account)
    expect(order).toMatchObject({ state: 'working', price: String(limit) })
    await frames(page)

    // 线画在委托价上，点中它认出的是这张委托
    const box = await chartBox(page)
    const y = await yOf(page, limit)
    await expect.poll(async () => await hitAt(page, PLOT_X, y)).toBe(`trade:order:${order.id}:price`)
    expect(await hitAt(page, PLOT_X, y - 60)).toBeNull()

    // 拖线：往下拖 30px，松手后委托价降到拖到的价
    await page.mouse.move(box.x + PLOT_X, box.y + y)
    await page.mouse.down()
    await page.mouse.move(box.x + PLOT_X, box.y + y + 15, { steps: 4 })
    await page.mouse.move(box.x + PLOT_X, box.y + y + 30, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => Number((await orders(page, account))[0].price)).toBeLessThan(limit)
    const moved = Number((await orders(page, account))[0].price)
    expect(moved).toBeCloseTo(
      await page.evaluate((py) => window.panelHarness.chart()!.coordinateToPrice(py)!, y + 30),
      0,
    )
    await frames(page)
    const y2 = await yOf(page, moved)
    await expect.poll(async () => await hitAt(page, PLOT_X, y2)).toBe(`trade:order:${order.id}:price`)

    // ✕：点标签条里的 ✕，委托撤掉，线没了
    const x = await closeX(page, y2)
    expect(x).not.toBeNull()
    await page.mouse.click(box.x + x!, box.y + y2)
    await expect.poll(async () => (await orders(page, account))[0].state).toBe('canceled')
    await frames(page)
    expect(await hitAt(page, PLOT_X, y2)).toBeNull()
  })

  test('chart-trade-one-tap: 点持仓线上的 ✕：一键交易关着先弹确认（取消不平），打开后直接平仓', async ({ page }) => {
    const account = await openTradingChart(page)
    await page.getByRole('button', { name: /^买 / }).click()
    await setTime(page, FIXED_TIME + 130_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '1' })
    const entry = Number((await position(page, account))!.avgPrice)
    await frames(page)
    const box = await chartBox(page)
    const y = await yOf(page, entry)
    await expect.poll(() => closeX(page, y)).not.toBeNull()
    const x = (await closeX(page, y))!

    // 关着（默认）：弹确认，取消什么也不平
    await page.mouse.click(box.x + x, box.y + y)
    const confirm = page.getByRole('dialog', { name: '平仓' })
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText('图上交易')
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(confirm).toBeHidden()
    expect(await position(page, account)).toMatchObject({ qty: '1' })

    // 打开一键交易：同一下点击直接平仓，不弹确认
    await page.evaluate(() => window.panelHarness.setOneTap(true))
    await page.mouse.click(box.x + x, box.y + y)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await setTime(page, FIXED_TIME + 140_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toBeNull()
  })

  test('chart-trade-bar-switch: 设置 › 状态栏的「买 / 卖按钮」管左上角那一条显示不显示', async ({ page }) => {
    await openTradingChart(page)
    const buy = page.getByRole('button', { name: /^买 / })
    const sell = page.getByRole('button', { name: /^卖 / })
    await expect(buy).toBeVisible()
    await expect(sell).toBeVisible()
    await page.evaluate(() => window.panelHarness.settings({ legendTradeButtons: false }))
    await expect(buy).toHaveCount(0)
    await expect(sell).toHaveCount(0)
    await expect(page.locator('.kc-legend-row.is-trade')).toHaveCount(0)
    await page.evaluate(() => window.panelHarness.settings({ legendTradeButtons: true }))
    await expect(buy).toBeEnabled()
    await expect(sell).toBeEnabled()
  })

  test('chart-trade-position: 左上角买入 → 持仓线 → 往外拖出止盈 → 右键平仓；成交箭头画在图上', async ({ page }) => {
    const account = await openTradingChart(page)
    await page.getByRole('button', { name: /^买 / }).click()
    await setTime(page, FIXED_TIME + 130_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '1' })
    const held = (await position(page, account))!
    const entry = Number(held.avgPrice)
    await frames(page)

    // 持仓线在开仓均价上
    const box = await chartBox(page)
    const y = await yOf(page, entry)
    await expect.poll(async () => await hitAt(page, PLOT_X, y)).toBe('trade:position')

    // 成交箭头：把它清掉画布就不一样（清之前记下画布）
    await expect
      .poll(
        async () => {
          await remember(page, 'with-markers')
          await page.waitForTimeout(150)
          return matches(page, 'with-markers', [0])
        },
        { message: '画布先要静下来（价格轴的范围在缓动）' },
      )
      .toBe(true)
    await page.evaluate(() => window.panelHarness.chart()!.setFillMarkers([]))
    await frames(page)
    expect(await matches(page, 'with-markers', [0])).toBe(false)

    // 往上拖出止盈：松手在拖到的价，台账里多一张「保护单：止盈」
    await page.mouse.move(box.x + PLOT_X, box.y + y)
    await page.mouse.down()
    await page.mouse.move(box.x + PLOT_X, box.y + y - 20, { steps: 4 })
    await page.mouse.move(box.x + PLOT_X, box.y + y - 50, { steps: 4 })
    await page.mouse.up()
    await expect.poll(() => working(page, account)).toMatchObject([{ comment: '保护单：止盈' }])
    const tp = (await working(page, account))[0]
    expect(Number(tp.price)).toBeGreaterThan(entry)
    await frames(page)
    const tpY = await yOf(page, Number(tp.price))
    await expect.poll(async () => await hitAt(page, PLOT_X, tpY)).toBe(`trade:order:${tp.id}:price`)
    // 持仓线仍在原处（拖出的是新线，不是搬线）
    expect(await hitAt(page, PLOT_X, y)).toBe('trade:position')

    // 右键持仓线：菜单里平仓，持仓没了、止盈跟着撤
    await page.mouse.click(box.x + PLOT_X, box.y + y, { button: 'right' })
    await expect(page.getByRole('menuitem', { name: '反手' })).toBeVisible()
    await page.getByRole('menuitem', { name: '平仓' }).click()
    // 一键交易关着（默认）：先弹确认，和仓位簿是同一个框
    await page.getByRole('dialog', { name: '平仓' }).getByRole('button', { name: '平仓', exact: true }).click()
    await setTime(page, FIXED_TIME + 140_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toBeNull()
    await expect.poll(() => working(page, account)).toEqual([])
  })

  test('chart-trade-plus: 「+」菜单与右键菜单在指针那一价挂限价单、止损单，买卖方向随价在现价的哪一边', async ({
    page,
  }) => {
    const account = await openTradingChart(page)
    const box = await chartBox(page)
    const limit = await limitBelow(page)
    const y = await yOf(page, limit)
    await page.mouse.move(box.x + PLOT_X, box.y + y)
    const plus = page.getByRole('button', { name: /在 .* 下单/ })
    await expect(plus).toBeVisible()
    await plus.click()
    // 现价下方：买入限价、卖出止损（没有卖出限价、买入止损）。
    await expect(page.getByRole('menuitem', { name: /^卖出 1 @ .* 止损$/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /^卖出 1 @ .* 限价$/ })).toHaveCount(0)
    await page.getByRole('menuitem', { name: /^买入 1 @ .* 限价$/ }).click()
    await expect.poll(() => orders(page, account)).toMatchObject([{ state: 'working' }])
    const placed = Number((await orders(page, account))[0].price)
    expect(placed).toBeCloseTo(limit, 0)

    // 右键现价上方：平铺在菜单里的是卖出限价、买入止损；点买入止损，台账里多一张止损单。
    const above = await priceAbove(page)
    await page.mouse.click(box.x + PLOT_X, box.y + (await yOf(page, above)), { button: 'right' })
    await expect(page.getByRole('menuitem', { name: /^买入 1 @ .* 限价$/ })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: /^卖出 1 @ .* 限价$/ })).toBeVisible()
    await page.getByRole('menuitem', { name: /^买入 1 @ .* 止损$/ }).click()
    await expect.poll(async () => (await orders(page, account)).length).toBe(2)
    expect((await orders(page, account))[1]).toMatchObject({ stopPrice: expect.any(String), state: 'working' })
  })
})
