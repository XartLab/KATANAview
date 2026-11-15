// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames, matches, near, remember, scan } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'
import { waitFrames } from './settle'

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
  const account = await page.evaluate(async () => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '图上交易',
      instrument: 'SIM1USDT-PERP.SIM',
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
        window.panelHarness.execution.place({
          account: id,
          instrument: 'SIM1USDT-PERP.SIM',
          side: 'buy',
          type: 'limit',
          qty: '1',
          price: String(price),
        }),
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

  test('chart-trade-one-tap: 点仓位线上的 ✕：一键交易关着先弹确认（取消不平），打开后直接平仓', async ({ page }) => {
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

  test('chart-fill-marker-click: 成交箭头点得中：点一下打开这笔单的追踪；箭头外的空处点不中', async ({ page }) => {
    const account = await openTradingChart(page)
    await page.getByRole('button', { name: /^买 / }).click()
    await setTime(page, FIXED_TIME + 130_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '1' })
    await frames(page)
    // 买入箭头在成交那根最低价的下方：箭头尖在柱低点下几像素，身子往下
    const buyAt = await page.evaluate(async (id) => {
      const chart = window.panelHarness.chart()!
      const fills = (await window.panelHarness.ledgerQuery({ kind: 'trades', account: id })) as {
        time: number
        side: string
      }[]
      const trade = fills.find((item) => item.side === 'buy')
      const bar = trade ? [...chart.mainSeries().bars()].reverse().find((item) => item.time <= trade.time) : undefined
      return trade && bar ? { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.low)! } : null
    }, account)
    expect(buyAt).not.toBeNull()
    const box = await chartBox(page)
    const on = { x: buyAt!.x, y: buyAt!.y + 12 }
    // 先用像素证明那里真画着买蓝的箭头，再证明命中测试跟画出来的位置对得上
    const fillBlue = near('#3c86d8', true)
    const arrowBox = { x0: on.x - 6, x1: on.x + 6, y0: on.y - 4, y1: on.y + 4 }
    await expect
      .poll(async () => (await scan(page, 0, arrowBox, fillBlue)).hits + (await scan(page, 1, arrowBox, fillBlue)).hits)
      .toBeGreaterThan(5)
    await expect.poll(async () => await hitAt(page, on.x, on.y)).toMatch(/^fill:/)
    expect(await hitAt(page, on.x + 80, on.y)).toBeNull()
    expect(await hitAt(page, on.x, on.y + 45)).toBeNull()
    // 点空处不开追踪
    await page.mouse.click(box.x + on.x + 80, box.y + on.y)
    await expect(page.getByRole('dialog', { name: '订单追踪' })).toBeHidden()
    // 点箭头：打开追踪，时间线里有意图与网关
    await page.mouse.click(box.x + on.x, box.y + on.y)
    const trace = page.getByRole('dialog', { name: '订单追踪' })
    await expect(trace).toBeVisible()
    await expect(trace.getByTestId('order-trace-head')).toContainText('SIM1')
    await expect(trace.getByRole('list', { name: '追踪时间线' }).locator('li[data-stage="gate"]')).toContainText('放行')
  })

  test('chart-trade-position: 左上角买入 → 仓位线 → 往外拖出止盈 → 右键平仓；成交箭头画在图上', async ({ page }) => {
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

    // 成交箭头是买蓝（照 TradingView 的 Executions，不是涨色绿）：回放账户的买入在这根柱最低价下方有蓝色的像素（不压在 K 线上）
    const fillBlue = near('#3c86d8', true)
    const buyAt = await page.evaluate(async (id) => {
      const chart = window.panelHarness.chart()!
      const fills = (await window.panelHarness.ledgerQuery({ kind: 'trades', account: id })) as {
        time: number
        price: string
        side: string
      }[]
      const trade = fills.find((item) => item.side === 'buy')
      const bar = trade ? [...chart.mainSeries().bars()].reverse().find((item) => item.time <= trade.time) : undefined
      return trade && bar ? { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.low)! } : null
    }, account)
    expect(buyAt).not.toBeNull()
    const arrowBox = { x0: buyAt!.x - 9, x1: buyAt!.x + 9, y0: buyAt!.y, y1: buyAt!.y + 22 }
    await expect
      .poll(async () => (await scan(page, 0, arrowBox, fillBlue)).hits + (await scan(page, 1, arrowBox, fillBlue)).hits)
      .toBeGreaterThan(10)

    // 成交箭头：把它清掉画布就不一样（清之前记下画布）
    await expect
      .poll(
        async () => {
          await remember(page, 'with-markers')
          await waitFrames(page, 9)
          return matches(page, 'with-markers', [0])
        },
        { message: '画布先要静下来（价格轴的范围在缓动）' },
      )
      .toBe(true)
    await page.evaluate(() => window.panelHarness.chart()!.setFillMarkers([]))
    await frames(page)
    expect(await matches(page, 'with-markers', [0])).toBe(false)

    // 往上拖出止盈：松手先是草稿（一键交易关着，#1732 F6），点持仓线上的「确认」后台账里多一张「保护单：止盈」
    await page.mouse.move(box.x + PLOT_X, box.y + y)
    await page.mouse.down()
    await page.mouse.move(box.x + PLOT_X, box.y + y - 20, { steps: 4 })
    await page.mouse.move(box.x + PLOT_X, box.y + y - 50, { steps: 4 })
    await page.mouse.up()
    const confirmAt = () =>
      page.evaluate((py) => {
        const chart = window.panelHarness.chart()!
        const xs: number[] = []
        for (let x = 0; x < chart.element.clientWidth; x += 1)
          if (chart.hitAt(x, py) === 'trade:position:confirm') xs.push(x)
        return xs.length > 0 ? xs[Math.floor(xs.length / 2)] : null
      }, y)
    await expect.poll(confirmAt).not.toBeNull()
    expect(await working(page, account)).toEqual([])
    await page.mouse.click(box.x + (await confirmAt())!, box.y + y)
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

  test('chart-position-line: 标签贴右、⇅ 反手受一键交易管、TP / SL 只占位、盈亏能切成跳数与百分比', async ({
    page,
  }) => {
    const account = await openTradingChart(page)
    await page.getByRole('button', { name: /^买 / }).click()
    await setTime(page, FIXED_TIME + 130_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '1' })
    const entry = Number((await position(page, account))!.avgPrice)
    await frames(page)
    const box = await chartBox(page)
    const y = await yOf(page, entry)
    const lines = page.getByRole('list', { name: '图上的交易线' })

    // 默认金额：千分位、带币种（回放里最新价就是回放到的价）
    await expect(lines.getByRole('listitem').first()).toHaveText(/^多 1 [−+]?[\d,]+\.\d{2,} USDT$/)

    // 标签条贴右侧价格轴：✕ 在窗格最右边十几像素里；⇅ 在它左边
    const xs = (id: string) =>
      page.evaluate(
        ([py, suffix]) => {
          const chart = window.panelHarness.chart()!
          const out: number[] = []
          for (let x = 0; x < chart.element.clientWidth; x += 1)
            if (chart.hitAt(x, py as number)?.endsWith(suffix as string)) out.push(x)
          return out
        },
        [y, id] as const,
      )
    await expect.poll(async () => (await xs(':close')).length).toBeGreaterThan(0)
    const width = await page.evaluate(() => window.panelHarness.chart()!.element.clientWidth)
    const close = await xs(':close')
    const reverse = await xs(':reverse')
    expect(reverse.length).toBeGreaterThan(8)
    expect(close.at(-1)!).toBeGreaterThan(width - 140)
    expect(reverse.at(-1)!).toBeLessThan(close[0])

    // TP、SL 两个虚线占位块：在 ⇅ 和标签条之间，点不中（不能点、不能拖）
    const gap = await page.evaluate(
      ([py, from, to]) => {
        const chart = window.panelHarness.chart()!
        let nulls = 0
        for (let x = from as number; x < (to as number); x += 1) if (chart.hitAt(x, py as number) === null) nulls += 1
        return nulls
      },
      [y, reverse.at(-1)! + 1, close[0]] as const,
    )
    expect(gap).toBeGreaterThan(30)

    // 盈亏单位：跳数、百分比
    await page.evaluate(() => window.panelHarness.settings({ positionPnl: 'ticks' }))
    await expect(lines.getByRole('listitem').first()).toHaveText(/^多 1 [−+]?[\d,]+(\.\d)? 跳$/)
    await page.evaluate(() => window.panelHarness.settings({ positionPnl: 'percent' }))
    await expect(lines.getByRole('listitem').first()).toHaveText(/^多 1 [−+]?[\d,]+\.\d{2}%$/)
    await page.evaluate(() => window.panelHarness.settings({ positionPnl: 'money' }))

    // ⇅：一键交易关着先弹反手的确认（取消不动），打开后直接反手
    // 盈亏文字的宽度会随价变，标签条是贴右排的，⇅ 的位置跟着挪：每次点之前现量
    const clickReverse = async () => {
      const now = await xs(':reverse')
      expect(now.length).toBeGreaterThan(8)
      await page.mouse.click(box.x + now[Math.floor(now.length / 2)], box.y + y)
    }
    const confirm = page.getByRole('dialog', { name: /反手/ })
    await expect(async () => {
      if (!(await confirm.isVisible())) await clickReverse()
      await expect(confirm).toBeVisible({ timeout: 1500 })
    }).toPass({ timeout: 15_000 })
    await confirm.getByRole('button', { name: '取消' }).click()
    expect(await position(page, account)).toMatchObject({ qty: '1' })
    await page.evaluate(() => window.panelHarness.setOneTap(true))
    await clickReverse()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await setTime(page, FIXED_TIME + 140_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '-1' })

    // 设置里关掉反手按钮：⇅ 没了（✕ 还在）
    await page.evaluate(() => window.panelHarness.settings({ reverseButton: false }))
    await frames(page)
    const short = Number((await position(page, account))!.avgPrice)
    const yShort = await yOf(page, short)
    await expect(lines.getByRole('listitem').first()).toHaveText(/^空 1 /)
    await expect
      .poll(() =>
        page.evaluate((py) => {
          const chart = window.panelHarness.chart()!
          let found = 0
          for (let px = 0; px < chart.element.clientWidth; px += 1)
            if (chart.hitAt(px, py)?.endsWith(':reverse')) found += 1
          return found
        }, yShort),
      )
      .toBe(0)
  })

  test('chart-position-readonly: 手工账户的仓位平时也画线，只读（没有 ✕ 和 ⇅）；仓位账户可以指定；回放时不画', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1100, height: 760 })
    await openPanel(page, { kind: 'chart', symbol: SIM1, settings: { timeframe: 'M1' }, width: 1000, height: 420 })
    await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
      timeout: 20_000,
    })
    await frames(page)
    // 在最新价下面一点记两个手工账户的多头（早的账户 2 手，后建的 3 手）
    const base = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().at(-1)!.close)
    const entry = Number((base - 3).toFixed(1))
    await page.evaluate(
      async ({ ref, price }) => {
        const h = window.panelHarness
        await h.ledgerAction({
          type: 'instrument.upsert',
          spec: { ref, kind: 'linear', base: 'SIM1', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' },
        })
        for (const [name, qty] of [
          ['早的账户', '2'],
          ['后的账户', '3'],
        ] as const) {
          const made = (await h.ledgerAction({ type: 'account.create', name, currency: 'USDT' })) as { id: string }
          await h.ledgerAction({
            type: 'trade.add',
            account: made.id,
            trades: [{ instrument: ref, side: 'buy', qty, price, time: Date.UTC(2026, 9, 7) }],
          })
        }
      },
      { ref: SIM1, price: String(entry) },
    )
    const lines = page.getByRole('list', { name: '图上的交易线' })
    // 自动：建账最早的账户；测试台的台账时钟是固定的，两个账户建账时间相同，规则退到按 id 小的那个（建账先后在 position-lines.test.ts 里测）。
    // 现价是实时价，盈亏写满、带币种和千分位
    const firstQty = await page.evaluate(() => {
      const accounts = window.panelHarness.ledger.queryAll({ kind: 'accounts' }) as { id: string; name: string }[]
      const first = [...accounts].sort((a, b) => (a.id < b.id ? -1 : 1))[0]
      return first.name === '早的账户' ? '2' : '3'
    })
    await expect(lines.getByRole('listitem')).toHaveCount(1)
    await expect(lines.getByRole('listitem').first()).toHaveText(
      new RegExp(`^多 ${firstQty} [−+]?[\\d,]+\\.\\d{2,} USDT$`),
      {
        timeout: 20_000,
      },
    )
    await frames(page)
    // 图例里的数字逐位滚动时，用户（和 innerText、复制）读到的仍是完整的一份：不是「1069⁷⁷.4」那样旧字叠新字
    const readLegend = () =>
      page.evaluate(() => {
        const rows: Record<string, string> = {}
        for (const kv of document.querySelectorAll('.kc-legend-row.is-symbol .kc-legend-kv')) {
          const label = kv.querySelector('i')?.textContent
          const roll = kv.querySelector<HTMLElement>('.k-roll')
          if (label && roll) rows[label] = roll.innerText
        }
        return rows
      })
    for (let i = 0; i < 30; i++) {
      const rows = await readLegend()
      expect(rows['收']).toMatch(/^[\d,]+\.\d+$/)
      expect(rows['涨跌']).toMatch(/^[+\-−]?[\d,]+(\.\d+)?\([+\-−]?[\d.]+%\)$/)
      await waitFrames(page, 2)
    }
    // 只读：线上点不出 ✕ 和 ⇅，拖不动
    const y = await yOf(page, entry)
    const hits = await page.evaluate((py) => {
      const chart = window.panelHarness.chart()!
      const seen = new Set<string>()
      for (let x = 0; x < chart.element.clientWidth; x += 1) seen.add(String(chart.hitAt(x, py)))
      return [...seen]
    }, y)
    expect(hits).toEqual(['null'])

    // 指定账户：画后建的那个（3 手）
    const accountId = await page.evaluate(
      () =>
        (window.panelHarness.ledger.queryAll({ kind: 'accounts' }) as { id: string; name: string }[]).find(
          (account) => account.name === '后的账户',
        )?.id ?? null,
    )
    expect(accountId).not.toBeNull()
    await page.evaluate((id) => window.panelHarness.settings({ positionAccount: id! }), accountId)
    await expect(lines.getByRole('listitem').first()).toHaveText(/^多 3 /)
    // 指定的账户没有这个品种的持仓：什么也不画（不悄悄换成别的账户）
    await page.evaluate(() => window.panelHarness.settings({ positionAccount: 'no-such-account' }))
    await expect(lines.getByRole('listitem')).toHaveCount(0)
    await page.evaluate(() => window.panelHarness.settings({ positionAccount: 'auto' }))
    await expect(lines.getByRole('listitem')).toHaveCount(1)

    // 回放跟着这张图时不画手工账户的线（现价是回放时刻的，对不上实时的）
    await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
    await expect(lines.getByRole('listitem')).toHaveCount(0)
  })
})
