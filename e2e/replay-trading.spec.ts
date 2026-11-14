// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 回放交易（#253）：真页面里在回放交易面板设好初始资金与佣金、开始回放交易，在下单面板下限价单，回放播放到成交，平仓，
// 结束回放交易，弹出结果；结果里的数字对着台账里的成交手算。模拟行情是时间的纯函数，价格从同一份逐笔里读。
// 手算：数量 0.01 全部平掉，成交可能分几笔（一笔逐笔的量只有一份，量大了分几笔吃），所以按成交求和：
// 净盈亏 = Σ卖出（价 × 量）− Σ买入（价 × 量）− 0.0004 × Σ全部成交额；权益 = 10000 + 净盈亏。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const CASH = 10_000
const RATE = 0.0004
const QTY = '0.01'

type TradeRow = { side: 'buy' | 'sell'; qty: string; price: string; time: number; fees: { amount: string }[] }

/** 页面上的金额文字 → 数字（千分位、减号、正号、币种去掉）。 */
const numberOf = (text: string): number => Number(text.replace(/[+,\sA-Za-z]/g, '').replace('−', '-'))

/** 金额按计价币种（USDT 2 位）写出来，和手算差不超过半分（#336）。 */
const expectCents = (actual: number, expected: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.005 + 1e-9)

/** 挑一个起点价之下的限价：from 之后五分钟里最低价 + 一个最小价位（0.1），后面的逐笔会穿过它。 */
async function limitPrice(page: Page, from = START) {
  const prints = await page.evaluate(
    ([symbol, start]) =>
      window.panelHarness.simTrades(symbol as string, (start as number) + 1, (start as number) + 300_000),
    [SIM1, from] as const,
  )
  const low = Math.min(...prints.map((p) => p.price))
  const limit = (Math.round(low * 10) / 10 + 0.1).toFixed(1)
  expect(prints[0].price).toBeGreaterThan(Number(limit))
  return limit
}

const startReplay = (page: Page, start = START) =>
  page.evaluate((s) => window.panelHarness.replay(s, 10, 'harness', 'all'), start)

const orders = (page: Page, account: string) =>
  page.evaluate(
    (id) => window.agent!.execution.orders({ account: id }) as { state: string; filledQty: string; price: string }[],
    account,
  )
const netQty = (page: Page, account: string) =>
  page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account)
const accountsOf = (page: Page) =>
  page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'accounts' })) as Promise<
    { id: string; source: string; currency: string; replay: Record<string, unknown> }[]
  >
const tradesOf = async (page: Page, account: string): Promise<TradeRow[]> => {
  const rows = (await page.evaluate(
    (id) => window.panelHarness.ledgerQuery({ kind: 'trades', account: id }),
    account,
  )) as TradeRow[]
  return rows.sort((a, b) => a.time - b.time)
}

/** 经 Gateway 开一个回放账户，市价买 0.01，回放走到成交，再市价平掉。返回账户号。 */
async function roundTrip(page: Page, name: string) {
  const opened = await page.evaluate(async (n) => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: n,
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  }, name)
  await page.evaluate(
    ([id, qty]) =>
      window.panelHarness.execution.place({
        account: id,
        instrument: 'SIM1USDT-PERP.SIM',
        side: 'buy',
        type: 'market',
        qty,
      }),
    [opened, QTY],
  )
  await setTime(page, FIXED_TIME + 24_000)
  await expect.poll(() => netQty(page, opened), { timeout: 30_000 }).toBe(QTY)
  await page.evaluate((id) => window.panelHarness.execution.close(id, 'SIM1USDT-PERP.SIM'), opened)
  await setTime(page, FIXED_TIME + 30_000)
  await expect.poll(() => netQty(page, opened), { timeout: 30_000 }).toBe('0')
  return opened
}

test.describe('回放交易面板与下单面板', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 780 })
  })

  test('replay-trading-flow: 设初始资金与佣金 → 限价单 → 播放到成交 → 平仓 → 结束 → 结果弹窗的数字对上手算', async ({
    page,
  }) => {
    await openPanel(page, {
      kind: 'replayTrading',
      width: 900,
      height: 700,
      settings: { cash: CASH, commissionPercent: 0.04 },
      peer: { kind: 'orderTicket', settings: {} },
    })
    const pane = page.locator('#pane')
    const ticket = page.locator('#pane2')

    // 没在回放：两个面板都说怎么开始，不画假数据
    await expect(pane.getByRole('heading', { name: '没有在回放' })).toBeVisible()
    await expect(ticket.getByRole('heading', { name: '没有在回放' })).toBeVisible()

    // 开始回放：先设账户（币种是品种的计价币），点「开始回放交易」才开账户
    await startReplay(page)
    await expect(pane.getByRole('heading', { name: '开始回放交易' })).toBeVisible()
    await expect(ticket.getByRole('heading', { name: '还没有回放账户' })).toBeVisible()
    expect(await accountsOf(page)).toEqual([])
    await pane.getByRole('button', { name: '开始回放交易' }).click()
    // 开账户经 Gateway 是异步的：等面板换成账户概览（用户看到开好了）再查台账，点完立刻查会早于账户落账。
    await expect(pane.getByRole('button', { name: '概览', exact: true })).toBeVisible()
    const accounts = await accountsOf(page)
    expect(accounts).toHaveLength(1)
    expect(accounts[0]).toMatchObject({
      source: 'replay',
      currency: 'USDT',
      replay: { instrument: SIM1, start: START, cash: '10000', commissionRate: '0.0004', endedAt: null },
    })
    const account = accounts[0].id
    await expect(pane.getByRole('button', { name: '概览', exact: true })).toBeVisible()
    await expect(pane).toContainText('初始资金')

    // 下单面板：限价单，数量留空（默认 1）
    const limit = await limitPrice(page)
    await ticket.getByRole('button', { name: '限价', exact: true }).click()
    await ticket.getByLabel('限价', { exact: true }).fill(limit)
    // 数量留空是品种的默认数量（1）；这里填小一点，免得一笔逐笔的量不够分
    await expect(ticket.getByLabel('数量', { exact: true })).toHaveAttribute('placeholder', '1')
    await ticket.getByLabel('数量', { exact: true }).fill(QTY)
    // 方向默认买入；提交钮先弹确认框（一键交易默认关）
    await ticket.getByRole('button', { name: /^买入 SIM1/ }).click()
    await page
      .getByRole('dialog', { name: /^确认买入/ })
      .getByRole('button', { name: '买入', exact: true })
      .click()
    await expect(ticket).toContainText(`已提交：买 ${QTY} · 限价 @${limit}`)
    expect(await orders(page, account)).toMatchObject([{ state: 'working', filledQty: '0', price: limit }])

    // 回放播放到成交：持仓出现在面板头上，有最新价
    await setTime(page, FIXED_TIME + 24_000)
    await expect.poll(async () => (await orders(page, account))[0]?.state, { timeout: 30_000 }).toBe('filled')
    await expect(pane.getByText(/仓位\s*多 0\.01/)).toBeVisible()

    // 平仓：面板上的按钮经 Gateway 市价平
    await pane.getByRole('button', { name: '平仓', exact: true }).click()
    // 一键交易关着（默认）：先弹确认
    await page.getByRole('dialog', { name: '平仓' }).getByRole('button', { name: '平仓', exact: true }).click()
    await setTime(page, FIXED_TIME + 30_000)
    await expect.poll(() => netQty(page, account), { timeout: 30_000 }).toBe('0')
    const fills = await tradesOf(page, account)
    const amount = (side: 'buy' | 'sell') =>
      fills.filter((t) => t.side === side).reduce((sum, t) => sum + Number(t.price) * Number(t.qty), 0)
    const quantity = (side: 'buy' | 'sell') =>
      fills.filter((t) => t.side === side).reduce((sum, t) => sum + Number(t.qty), 0)
    const net = amount('sell') - amount('buy') - RATE * (amount('sell') + amount('buy'))
    expect(quantity('buy')).toBeCloseTo(0.01, 10)
    expect(quantity('sell')).toBeCloseTo(0.01, 10)

    // 概览的数字对上手算
    const value = (scope: Locator, id: string) => scope.locator(`[data-card="${id}"] .v`)
    expectCents(numberOf(await value(pane, 'net').innerText()), net)
    expectCents(numberOf(await value(pane, 'equity').innerText()), CASH + net)
    // 位数是看得见的：金额照计价币种（USDT 2 位）、带千分位（#336）；币种在数字下面的小字里
    expect(await value(pane, 'net').innerText()).toMatch(/^[+−]?[\d,]+\.\d{2}$/)
    await expect(pane.locator('[data-card="net"] .n')).toContainText('USDT')
    await expect(pane.locator('[data-card="trades"] .v')).toHaveText('1')
    // 照组件卡 PerformanceReport：一行六格，每格是 LCD 读数窗（DM Mono 的数字、点阵标签）
    const cells = pane.locator('.kc-rt-kpi-row .k-lcd')
    await expect(cells).toHaveCount(6)
    expect(await cells.locator('.t').allInnerTexts()).toEqual(['NET', 'EQUITY', 'MAX DD', 'WIN', 'PF', 'TRADES'])
    for (const font of await cells.locator('.v').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontFamily)))
      expect(font).toMatch(/DM Mono/)
    for (const font of await cells.locator('.t').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontFamily)))
      expect(font).toMatch(/Doto/)
    // 点阵字体真的加载了（Doto 自托管在 design/fonts），标签不是回退字体
    expect(await page.evaluate(async () => (await document.fonts.load('9px Doto', 'NET')).length)).toBeGreaterThan(0)
    // 点阵字不加字距（readability.md §3），标签是 9px
    for (const look of await cells
      .locator('.t')
      .evaluateAll((els) => els.map((el) => [getComputedStyle(el).letterSpacing, getComputedStyle(el).fontSize]))) {
      expect(look[0]).toMatch(/^(normal|0px)$/)
      expect(look[1]).toBe('9px')
    }
    // 曲线标题一行：只写名字加图例，口径在悬停提示里
    const head = pane.locator('.k-eq-legend')
    await expect(head.locator('.k-eq-title')).toHaveText('权益曲线')
    await expect(head.locator('.k-eq-title')).toHaveAttribute('title', /初始资金 \+ 已平净盈亏.*横轴是回放时间/)
    expect(await head.innerText()).not.toMatch(/初始资金|横轴/)
    const rowHeight = await head.evaluate((el) => el.getBoundingClientRect().height)
    expect(rowHeight).toBeLessThan(24)
    // 标签是 ink-300（辅助层，readability.md §2：对 bg-300 约 5:1），不是装饰色 ink-400；对格子底色的对比度 ≥ 4.5:1
    const contrasts = await cells.evaluateAll((els) => {
      const channels = (color: string) =>
        color
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number)
      const luminance = (color: string) => {
        const [r, g, b] = channels(color).map((v) => {
          const c = v / 255
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const ratio = (a: string, b: string) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
      }
      const root = getComputedStyle(document.documentElement)
      return els.map((el) => {
        const tag = getComputedStyle(el.querySelector('.t')!).color
        const note = getComputedStyle(el.querySelector('.n')!).color
        const bg = getComputedStyle(el).backgroundColor
        return {
          tag,
          note,
          bg,
          tagRatio: ratio(tag, bg),
          noteRatio: ratio(note, bg),
          ink300: root.getPropertyValue('--ink-300').trim(),
        }
      })
    })
    for (const item of contrasts) {
      expect(item.tag).toBe(item.note) // 同是 ink-300
      expect(item.tagRatio).toBeGreaterThanOrEqual(4.5)
      expect(item.noteRatio).toBeGreaterThanOrEqual(4.5)
    }
    console.log('KPI 标签对比度', contrasts[0].tag, 'on', contrasts[0].bg, contrasts[0].tagRatio.toFixed(2))
    // 六格同一行：顶边相同，数字一行写完（不折行、不被挤断）
    const boxes = await cells.evaluateAll((els) =>
      els.map((el) => {
        const value = el.querySelector('.v')!
        return { top: Math.round(el.getBoundingClientRect().top), clipped: value.scrollWidth > value.clientWidth }
      }),
    )
    expect(new Set(boxes.map((box) => box.top)).size).toBe(1)
    expect(boxes.some((box) => box.clipped)).toBe(false)
    // 涨跌色只给净盈亏与最大回撤（PerformanceReport 的规则）：其余格的数字是中性色
    const colors = await pane
      .locator('.kc-rt-kpi-row .k-lcd')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el.querySelector('.v')!).color))
    const neutral = colors[1]
    expect([colors[1], colors[3], colors[5]].every((color) => color === neutral)).toBe(true)
    if (net > 0) {
      // 只有盈利笔、没有亏损单：盈亏比没有数，写「—」（暗色）和「无亏损单」，不写 ∞
      await expect(value(pane, 'profit-factor')).toHaveText('—')
      await expect(pane.locator('[data-card="profit-factor"] .n')).toHaveText('无亏损单')
      expect(colors[4]).not.toBe(neutral)
      expect(colors[0]).not.toBe(neutral)
      // 最大回撤为 0 也写成金额：「0.00」，中性色
      await expect(value(pane, 'drawdown')).toHaveText('0.00')
      expect(colors[2]).toBe(neutral)
    }
    await expect(value(pane, 'win-rate')).toHaveText(net > 0 ? '100.0%' : '0.0%')

    // 绩效页：净盈亏三列（全部 / 多头 / 空头），这一笔是多头
    await pane.getByRole('button', { name: '绩效', exact: true }).click()
    const netRow = pane.locator('[data-metric="net"] [data-type="number"]')
    expectCents(numberOf(await netRow.nth(0).innerText()), net)
    expectCents(numberOf(await netRow.nth(1).innerText()), net)
    expect(numberOf(await netRow.nth(2).innerText())).toBe(0)
    // 表格行照组件卡（PerformanceReport 的月度表、TradeStats）：数字等宽靠右、首列 ink-300 靠左、行间 hairline；
    // 涨跌色只给带正负的金额，胜率这类数字是 ink-100；表格里的数字不是 LCD
    const look = await pane.getByRole('table', { name: '绩效', exact: true }).evaluate((table) => {
      const css = (el: Element) => getComputedStyle(el)
      const cell = (metric: string, column: number) =>
        table.querySelectorAll(`[data-metric="${metric}"] [data-type="number"]`)[column - 1]
      return {
        numberFont: css(cell('net', 1)).fontFamily,
        numberAlign: css(cell('net', 1)).textAlign,
        labelAlign: css(table.querySelector('[data-metric="net"] [role="rowheader"]')!).textAlign,
        labelColor: css(table.querySelector('[data-metric="net"] [role="rowheader"]')!).color,
        rowBorder: css(cell('net', 1)).borderBottomWidth,
        plain: css(cell('profit-factor', 1)).color,
        signed: css(cell('net', 1)).color,
        lcd: table.querySelectorAll('.k-lcd').length,
      }
    })
    expect(look.numberFont).toMatch(/mono|Mono/)
    expect(look.numberAlign).toBe('right')
    expect(look.labelAlign).toBe('left')
    expect(look.rowBorder).toBe('1px')
    expect(look.lcd).toBe(0)
    if (net > 0) expect(look.signed).not.toBe(look.plain)
    // 交易分析页：顶上一行 TradeStats 的六格读数（LCD），只有期望与最大亏损用涨跌色，笔数不足 30 标「样本少」
    await pane.getByRole('button', { name: '交易分析', exact: true }).click()
    const analysis = pane.locator('.kc-rt-kpi-row .k-lcd')
    await expect(analysis).toHaveCount(6)
    expect(await analysis.locator('.t').allInnerTexts()).toEqual([
      'TRADES',
      'WIN RATE',
      'PROFIT FACTOR',
      'EXPECTANCY',
      'AVG HOLD',
      'MAX LOSS',
    ])
    await expect(pane.locator('[data-card="trades"] .n')).toContainText('样本少')
    // 读数窗的数字里不放汉字（typography.md：LCD 不放汉字），汉字只在小字里
    for (const text of await analysis.locator('.v').allInnerTexts()) expect(text).not.toMatch(/[\u4e00-\u9fff]/)
    for (const font of await analysis
      .locator('.v')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).fontFamily)))
      expect(font).toMatch(/DM Mono/)
    await pane.getByRole('button', { name: '绩效', exact: true }).click()
    const performance = page.waitForEvent('download')
    await pane.getByRole('button', { name: '导出绩效' }).click()
    expect((await performance).suggestedFilename()).toBe('replay-performance.csv')

    // 交易列表：和交易日志同一批行
    await pane.getByRole('button', { name: '交易列表', exact: true }).click()
    await expect(page.getByRole('grid', { name: '交易列表' }).getByRole('row').nth(1)).toBeVisible()
    const list = page.waitForEvent('download')
    await pane.getByRole('button', { name: '导出交易列表' }).click()
    expect((await list).suggestedFilename()).toBe('replay-trades.csv')

    // 结束回放交易：弹出结果
    await pane.getByRole('button', { name: '结束回放交易' }).click()
    await pane.getByRole('button', { name: '确认结束？' }).click()
    const dialog = page.getByRole('dialog', { name: '回放交易结果' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('这次回放交易已经结束')
    await expect(dialog).toContainText('笔平仓')
    expectCents(numberOf(await dialog.locator('[data-card="net"] .v').innerText()), net)
    expectCents(numberOf(await dialog.locator('[data-card="equity"] .v').innerText()), CASH + net)
    expect((await accountsOf(page))[0].replay.endedAt).not.toBeNull()

    // 在交易日志里打开：把账户号交给外壳（应用里是控制器的 openInJournal），弹窗关掉，记录还在
    await dialog.getByRole('button', { name: '在交易日志里打开' }).click()
    await expect(dialog).toBeHidden()
    expect(await page.evaluate(() => window.panelHarness.openedJournal)).toEqual([account])
    expect(await tradesOf(page, account)).toHaveLength(fills.length)
  })

  test('replay-trading-curve: 权益曲线照组件卡 EquityCurve——回撤面是点阵纹理不是实色，末点橙色发光只标最终值，横轴是回放时间，提示窗写「第 n 笔 · 回放时刻」', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'replayTrading', width: 900, height: 700, settings: { cash: CASH } })
    const pane = page.locator('#pane')
    await startReplay(page)
    const id = await page.evaluate(async () => {
      const result = await window.panelHarness.execution.openReplayAccount({
        name: '看曲线',
        instrument: 'SIM1USDT-PERP.SIM',
        currency: 'USDT',
        initialCash: '10000',
        commissionRate: '0.0004',
      })
      if (!result.ok) throw new Error(result.message)
      return result.id!
    })
    // 四次开平：多、空交替，各占一个回放时间窗，累计出几笔有涨有跌的平仓
    const sides = ['buy', 'sell', 'buy', 'sell'] as const
    for (const [index, side] of sides.entries()) {
      const at = FIXED_TIME + index * 40_000
      await setTime(page, at + 20_000)
      await page.evaluate(
        ([account, direction]) =>
          window.panelHarness.execution.place({
            account,
            instrument: 'SIM1USDT-PERP.SIM',
            side: direction,
            type: 'market',
            qty: '0.01',
          }),
        [id, side] as const,
      )
      await setTime(page, at + 24_000)
      await expect.poll(() => netQty(page, id), { timeout: 30_000 }).not.toBe('0')
      await page.evaluate((account) => window.panelHarness.execution.close(account, 'SIM1USDT-PERP.SIM'), id)
      await setTime(page, at + 30_000)
      await expect.poll(() => netQty(page, id), { timeout: 30_000 }).toBe('0')
    }
    const curve = pane.locator('.k-eq')
    await expect(curve).toBeVisible()
    const shape = await curve.evaluate((root) => {
      const style = (selector: string) => getComputedStyle(root.querySelector(selector)!)
      const dd = root.querySelector('.k-eq-dd')
      const fill = dd?.getAttribute('fill') ?? ''
      const pattern = root.querySelector(fill.replace(/^url\(#(.*)\)$/, '#$1') || 'none')
      return {
        ends: root.querySelectorAll('.k-eq-end').length,
        endFill: style('.k-eq-end').fill,
        endGlow: style('.k-eq-end').filter,
        endLabels: [...root.querySelectorAll('.k-eq-end-label')].map((el) => el.textContent),
        line: { stroke: style('.k-eq-line').stroke, width: style('.k-eq-line').strokeWidth },
        ddFill: fill,
        patternTile: pattern?.querySelector('rect') ? getComputedStyle(pattern.querySelector('rect')!).fill : null,
        tile: pattern ? [pattern.getAttribute('width'), pattern.querySelector('rect')?.getAttribute('width')] : null,
        ddBox: dd ? (dd as SVGGraphicsElement).getBBox().height : 0,
        ticks: [...root.querySelectorAll('.k-eq-axis text')].map((el) => el.textContent),
      }
    })
    // 末点：signal-orange（#ff6a1f）+ 发光，旁边只标最终值，这是图上唯一的数值标签
    expect(shape.ends).toBe(1)
    expect(shape.endFill).toBe('rgb(255, 106, 31)')
    expect(shape.endGlow).toContain('drop-shadow')
    expect(shape.endLabels).toHaveLength(1)
    expect(shape.endLabels[0]).toBe(await pane.locator('[data-card="equity"] .v').innerText())
    expect(shape.line.width).toBe('2px')
    expect(shape.line.stroke).not.toBe(shape.endFill)
    // 回撤面：点阵纹理（4px 实 2px 空），填充是 pattern 不是实色
    expect(shape.ddFill).toMatch(/^url\(#.+\)$/)
    expect(shape.tile).toEqual(['6', '4'])
    expect(shape.patternTile).not.toBe('none')
    expect(shape.ddBox).toBeGreaterThan(2)
    // 横轴刻度是回放时间（#725）：钟点（05:00、05:00:30 这样），不是第几笔的整数序号；纵轴的 0 线标签不算
    const xTicks = shape.ticks.filter((text) => /\d{2}:\d{2}/.test(text ?? ''))
    expect(xTicks.length).toBeGreaterThan(1)
    expect(shape.ticks.filter((text) => /^\d+$/.test(text ?? '') && text !== '0')).toEqual([])
    // 指针在曲线上走一遍：提示窗写第几笔与带日期的回放时刻、权益、回撤
    const hit = curve.locator('.k-eq-hit')
    const box = (await hit.boundingBox())!
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2)
    const tip = curve.locator('.k-eq-tip')
    await expect(tip).toBeVisible()
    await expect(tip.locator('.k-eq-tip-title')).toHaveText(/^(起点|第 \d+ 笔) · \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    await expect(tip).toContainText('权益')
    await expect(tip).toContainText('回撤')
    expect(
      await tip
        .locator('b')
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily),
    ).toMatch(/DM Mono/)
    await page.mouse.move(box.x + box.width * 0.95, box.y + box.height / 2)
    await expect(tip.locator('.k-eq-tip-title')).toContainText(`第 ${sides.length} 笔`)
    await page.mouse.move(box.x - 40, box.y - 40)
    await expect(tip).toHaveCount(0)
  })

  test('replay-trading-delete: 结果弹窗里「删除这次记录」要点两下，账户连同成交一起删掉', async ({ page }) => {
    await openPanel(page, { kind: 'replayTrading', width: 900, height: 600 })
    await startReplay(page)
    const account = await roundTrip(page, '要删的')
    await page.evaluate((id) => window.panelHarness.execution.finishReplayAccount(id), account)
    const dialog = page.getByRole('dialog', { name: '回放交易结果' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '删除这次记录' }).click()
    // 第一下只是问一句，记录还在
    await expect(dialog.getByRole('button', { name: '确认删除？' })).toBeVisible()
    expect(await accountsOf(page)).toHaveLength(1)
    await dialog.getByRole('button', { name: '确认删除？' }).click()
    await expect(dialog).toBeHidden()
    expect(await accountsOf(page)).toEqual([])
    expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))).toEqual([])
  })

  test('replay-trading-resume: 退出回放留着账户和挂单；下一段回放里继续，挂单接回来，播放到成交', async ({ page }) => {
    await openPanel(page, { kind: 'replayTrading', width: 900, height: 600 })
    await startReplay(page)
    const resumedAt = START + 10_000
    const limit = await limitPrice(page, resumedAt)
    const account = await page.evaluate(async () => {
      const result = await window.panelHarness.execution.openReplayAccount({
        name: '要继续的',
        instrument: 'SIM1USDT-PERP.SIM',
        currency: 'USDT',
        initialCash: '10000',
      })
      if (!result.ok) throw new Error(result.message)
      return result.id!
    })
    const placed = await page.evaluate(
      ([id, price]) =>
        window.panelHarness.execution.place({
          account: id,
          instrument: 'SIM1USDT-PERP.SIM',
          side: 'buy',
          type: 'limit',
          qty: '0.01',
          price,
        }),
      [account, limit],
    )
    expect(placed).toMatchObject({ ok: true })

    // 退出回放：弹窗说可以继续，账户暂停着，挂单还在台账里
    await page.evaluate(() => window.panelHarness.replay(null))
    const dialog = page.getByRole('dialog', { name: '回放交易结果' })
    await expect(dialog).toContainText('你退出了回放')
    await dialog.getByRole('button', { name: '关闭', exact: true }).first().click()
    await expect(dialog).toBeHidden()
    const pane = page.locator('#pane')
    await expect(pane.getByRole('heading', { name: '没有在回放' })).toBeVisible()
    await expect(pane.getByText('暂停着的回放交易（1）')).toBeVisible()
    expect(await orders(page, account)).toMatchObject([{ state: 'working' }])

    // 没在回放时「继续」按不了；开始一段新回放（起点之后）才能继续
    await expect(pane.getByRole('button', { name: '继续', exact: true })).toBeDisabled()
    await startReplay(page, resumedAt)
    await pane.getByRole('button', { name: '继续', exact: true }).click()
    await expect(pane.getByRole('button', { name: '概览', exact: true })).toBeVisible()
    expect((await accountsOf(page))[0].replay.endedAt).toBeNull()

    // 接回的挂单照常撮合
    await setTime(page, FIXED_TIME + 24_000)
    await expect.poll(async () => (await orders(page, account))[0]?.state, { timeout: 30_000 }).toBe('filled')
    await expect.poll(() => netQty(page, account), { timeout: 30_000 }).toBe(QTY)
  })

  test('replay-trading-journal-source: 交易日志按来源筛出回放交易，手工账户的成交筛掉', async ({ page }) => {
    await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 600, settings: { page: 'journal' } })
    await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
    await startReplay(page)
    await roundTrip(page, '回放一')
    await page.evaluate(async () => {
      const act = window.panelHarness.ledgerAction
      const manual = (await act({ type: 'account.create', name: '手工', currency: 'USDT' })) as { id: string }
      await act({
        type: 'instrument.upsert',
        spec: {
          ref: 'BTCUSDT.BINANCE',
          kind: 'linear',
          base: 'BTC',
          quote: 'USDT',
          tickSize: '0.01',
          contractSize: '1',
          qtyStep: '0.001',
        },
      })
      const trade = (side: 'buy' | 'sell', price: string, time: number) => ({
        instrument: 'BTCUSDT.BINANCE',
        side,
        qty: '1',
        price,
        time,
      })
      await act({
        type: 'trade.add',
        account: manual.id,
        trades: [trade('buy', '100', Date.UTC(2026, 9, 5, 10)), trade('sell', '110', Date.UTC(2026, 9, 5, 11))],
      })
    })
    const rows = page
      .getByRole('grid', { name: '日志表' })
      .getByRole('row')
      .filter({ has: page.getByRole('gridcell') })
    // 回放那笔市价单可能分几笔成交，日志里就有几行；手工账户的 1 行是另外加的
    await expect(rows.filter({ hasText: '手工' })).toHaveCount(1)
    const total = await rows.count()
    expect(total).toBeGreaterThanOrEqual(2)
    await page.getByRole('combobox', { name: '来源' }).click()
    await page.getByRole('option', { name: '回放' }).click()
    await expect(rows).toHaveCount(total - 1)
    await expect(rows.filter({ hasText: '手工' })).toHaveCount(0)
    await expect(rows.first()).toContainText('回放一')
    await expect(rows.first()).toContainText('SIM1USDT.P')
  })

  test('replay-trading-kpi-narrow: 最窄的面板里 KPI 格不重叠，数字与小字都在自己的格子里', async ({ page }) => {
    await openPanel(page, { kind: 'replayTrading', width: 320, height: 640, settings: { cash: CASH } })
    await startReplay(page)
    const pane = page.locator('#pane')
    await pane.getByRole('button', { name: '开始回放交易' }).click()
    const cells = pane.locator('.kc-rt-kpi-row .k-lcd')
    await expect(cells).toHaveCount(6)
    const look = await cells.evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect()
        const texts = [...el.querySelectorAll<HTMLElement>('.v, .n')]
        return {
          rect: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
          clipped: texts.filter((text) => text.scrollWidth > text.clientWidth).map((text) => text.textContent),
        }
      }),
    )
    for (const cell of look) expect(cell.clipped, `${cell.clipped}`).toEqual([])
    for (const [i, a] of look.entries())
      for (const b of look.slice(i + 1)) {
        const apart =
          a.rect.right <= b.rect.left + 0.5 ||
          b.rect.right <= a.rect.left + 0.5 ||
          a.rect.bottom <= b.rect.top + 0.5 ||
          b.rect.bottom <= a.rect.top + 0.5
        expect(apart).toBe(true)
      }
  })

  for (const width of [300, 340]) {
    test(`replay-trading-narrow-${width}: 窄面板里开账户的表单不截断数字：初始资金的整个数看得全，整个表单不横向溢出`, async ({
      page,
    }) => {
      await openPanel(page, {
        kind: 'replayTrading',
        width,
        height: 640,
        settings: { cash: 123_456_789, commissionPercent: 0.04, commissionPerUnit: 0.5, slippageTicks: 12 },
      })
      await startReplay(page)
      const form = page.locator('#pane').getByRole('region', { name: '开始回放交易' })
      await expect(form).toBeVisible()
      // 用户看到的：每个数字框里的数字（值 + 单位）整个在框里，没有被截
      for (const label of ['初始资金', '佣金比例', '每单位佣金', '滑点']) {
        const box = await form.getByLabel(label, { exact: true }).evaluate((input: HTMLInputElement) => ({
          value: input.value,
          clipped: input.scrollWidth - input.clientWidth,
        }))
        expect(box.clipped, `${label}「${box.value}」被截了 ${box.clipped}px`).toBeLessThanOrEqual(0)
      }
      // 整个表单不横向溢出，也没有控件探出面板的右边
      const overflow = await page.locator('#pane').evaluate((pane) => {
        const edge = pane.getBoundingClientRect().right
        const setup = pane.querySelector<HTMLElement>('.kc-rt-setup')!
        const out = [...setup.querySelectorAll<HTMLElement>('.k-num, button')].filter(
          (item) => item.getBoundingClientRect().right > edge + 0.5,
        )
        return { scroll: setup.scrollWidth - setup.clientWidth, out: out.length }
      })
      expect(overflow).toEqual({ scroll: 0, out: 0 })
    })
  }
})
