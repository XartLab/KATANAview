// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './support'

// 矮账户面板里的交易日志与账户各页（默认布局 1600×900，图表下面的账户面板约 230 像素高，去掉标题条正文约 200）：
// 筛选并进一个「筛选」按钮、页签占一排、行用紧的一档，至少 4 笔交易整行露出，净盈亏在第一屏；账户的其他页签主要内容也看得到。
// 高面板（最大化）还是原来的样子：筛选一排摊开。断言的是算出来的可见矩形，不是元素在不在。

const BTC = 'BTCUSDT-PERP.BINANCE'
const ETH = 'ETHUSDT-PERP.BINANCE'
const T0 = Date.UTC(2026, 9, 1)
const HOUR = 3_600_000

/** 一个模拟账户、两个品种、六笔来回（一笔 = 开一张平一张）、两个没平的仓位、三张挂单、三张已成交的委托。 */
async function seed(page: Page) {
  // 模拟账户的成交与委托是场所写的，界面入口不收：认领一个适配器入口来写（同单测里 ledger.claimAdapter 的用法）
  const act = (action: Record<string, unknown>) =>
    page.evaluate((a) => {
      const w = window as unknown as { e2eAdapter?: (action: never) => { ok: boolean; id?: string } }
      w.e2eAdapter ??= window.panelHarness.ledger.claimAdapter('e2e-compact') as never
      return w.e2eAdapter!(a as never)
    }, action)
  const spec = (ref: string, base: string) => ({
    type: 'instrument.upsert',
    spec: { ref, kind: 'linear', base, quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0.001' },
  })
  await act(spec(BTC, 'BTC'))
  await act(spec(ETH, 'ETH'))
  const made = await act({ type: 'account.create', name: '练习', currency: 'USDT', source: 'sim' })
  const account = made.id!
  const fee = [{ kind: 'commission', amount: '0.5', currency: 'USDT' }]
  const trips: [string, 'buy' | 'sell', string, string, string][] = [
    [BTC, 'buy', '0.1', '60000', '60500'],
    [ETH, 'buy', '1', '3000', '3050'],
    [BTC, 'sell', '0.2', '61000', '60800'],
    [ETH, 'buy', '2', '3100', '3080'],
    [BTC, 'buy', '0.1', '59000', '59900'],
    [BTC, 'buy', '0.3', '60000', '59000'],
  ]
  const closed = trips.flatMap(([instrument, side, qty, enter, leave], n) => {
    const out = side === 'buy' ? 'sell' : 'buy'
    return [
      { instrument, side, qty, price: enter, time: T0 + n * 6 * HOUR, fees: fee },
      { instrument, side: out, qty, price: leave, time: T0 + n * 6 * HOUR + HOUR, fees: fee },
    ]
  })
  const open = (instrument: string, qty: string, price: string, n: number) => ({
    instrument,
    side: 'buy' as const,
    qty,
    price,
    time: T0 + (40 + n) * HOUR,
    fees: fee,
  })
  const trades = [...closed, open(BTC, '0.5', '60000', 0), open(ETH, '3', '3000', 1)]
  expect((await act({ type: 'trade.add', account, trades })).ok).toBe(true)
  const order = (instrument: string, price: string, state: string, n: number) => ({
    instrument,
    side: 'buy',
    type: 'limit',
    qty: '0.1',
    price,
    state,
    createdAt: T0 + (50 + n) * HOUR,
    ...(state === 'filled' ? { filledQty: '0.1', avgPrice: price, endedAt: T0 + (51 + n) * HOUR } : {}),
  })
  const orders = [
    order(BTC, '58000', 'working', 0),
    order(BTC, '57000', 'working', 1),
    order(ETH, '2900', 'working', 2),
    order(BTC, '59000', 'filled', 3),
    order(ETH, '3100', 'filled', 4),
    order(BTC, '59500', 'filled', 5),
  ]
  expect((await act({ type: 'order.add', account, orders })).ok).toBe(true)
}

async function open(page: Page, width: number, height: number, settings: Record<string, unknown> = {}) {
  await openPanel(page, {
    kind: 'accounts',
    symbol: null,
    width,
    height,
    settings: { accountTab: 'journal', ...settings },
  })
  await seed(page)
}

/** 元素被各级滚动容器裁剪以后还露在外面的那一块，和它自己的大小。 */
const visibleBox = (target: Locator) =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect()
    let left = box.left
    let top = box.top
    let right = box.right
    let bottom = box.bottom
    for (let node = el.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
      const clip = node.getBoundingClientRect()
      left = Math.max(left, clip.left)
      top = Math.max(top, clip.top)
      right = Math.min(right, clip.left + node.clientWidth)
      bottom = Math.min(bottom, clip.top + node.clientHeight)
    }
    return {
      width: box.width,
      height: box.height,
      shownWidth: Math.max(0, right - left),
      shownHeight: Math.max(0, bottom - top),
    }
  })

/** 整个露在可视区里（没被滚动区裁掉一块）；表的行比面板宽、本来就要横滚，只看竖向（axis: 'y'）。 */
async function isWhole(target: Locator, axis: 'both' | 'y' = 'both') {
  const box = await visibleBox(target)
  const tall = box.height > 0 && box.shownHeight >= box.height - 1
  return axis === 'y' ? tall : tall && box.width > 0 && box.shownWidth >= box.width - 1
}

/** 表的数据行（有格子的行）里整行露出的有几行；表头粘在上面，盖住的部分不算露出。 */
async function wholeRows(grid: Locator) {
  const rows = grid.getByRole('row').filter({ has: grid.page().getByRole('gridcell') })
  const head = await grid.getByRole('columnheader').first().boundingBox()
  let whole = 0
  for (const row of await rows.all()) {
    const box = await row.boundingBox()
    if (head && box && box.y < head.y + head.height - 1) continue
    if (await isWhole(row, 'y')) whole += 1
  }
  return whole
}

const accountOf = (page: Page) => page.locator('.kc-account-panel')
const BTC_CELL = (page: Page) => page.getByRole('gridcell', { name: 'BTCUSDT.P' })

test.describe('矮账户面板（正文约 200 高）', () => {
  test('交易日志：至少 4 笔整行露出，净盈亏在第一屏，筛选并成一个按钮且能用能清掉', async ({ page }) => {
    await open(page, 1135, 198)
    const journal = accountOf(page)
    const table = journal.getByRole('treegrid', { name: /^交易表/ })
    await expect(table).toBeVisible()
    await expect.poll(() => wholeRows(table)).toBeGreaterThanOrEqual(4)

    // 净盈亏列头与第一行的格子整个在可视区里，不用横滚
    expect(await isWhole(journal.getByRole('columnheader', { name: /净盈亏/ }))).toBe(true)
    expect(await isWhole(table.getByRole('gridcell').nth(3))).toBe(true)

    // 一个账户：没有「账户」列；列序先看钱
    const heads = (await journal.getByRole('columnheader').allInnerTexts()).map((text) => text.replace(/[\s▲▼]+/g, ''))
    expect(heads.slice(0, 5)).toEqual(['品种', '方向', '数量', '净盈亏', '进场时间'])
    expect(heads).not.toContain('账户')

    // 页签一排，右边一个「筛选」按钮；底部那句提示收成「?」
    const filter = journal.getByRole('button', { name: /^筛选/ })
    await expect(filter).toBeVisible()
    await expect(journal.getByRole('group', { name: '过滤' })).toBeHidden()
    await expect(journal.getByText('点一笔展开它的委托')).toBeHidden()
    await expect(journal.getByRole('note')).toHaveAttribute('title', /点一笔展开它的委托/)
    const tabs = await journal.getByRole('group', { name: '页' }).boundingBox()
    const button = await filter.boundingBox()
    expect(Math.abs(tabs!.y + tabs!.height / 2 - (button!.y + button!.height / 2))).toBeLessThan(10)

    // 弹层里有时间、品种、剧本（账户固定在这个账户，来源不出现）；选一个品种，按钮上写 1，表里只剩它
    await filter.click()
    const pop = page.getByRole('dialog', { name: '筛选' })
    for (const label of ['时段', '品种', '剧本']) await expect(pop.getByRole('combobox', { name: label })).toBeVisible()
    await pop.getByRole('combobox', { name: '品种' }).click()
    await page.getByRole('option', { name: 'ETHUSDT.P' }).click()
    await expect(filter).toContainText('1')
    await expect(pop).toBeVisible()
    await expect(BTC_CELL(page)).toHaveCount(0)

    // 一键清掉
    await pop.getByRole('button', { name: '清除筛选' }).click()
    await expect(filter).not.toContainText('1')
    await expect(pop.getByRole('button', { name: '清除筛选' })).toBeDisabled()
    await expect(BTC_CELL(page).first()).toBeVisible()
  })

  test('其他页签：成交、全部委托、当前委托、仓位、资产、统计，主要内容都看得到', async ({ page }) => {
    await open(page, 1135, 198, { accountTab: 'fills' })
    const panel = accountOf(page)
    await expect.poll(() => wholeRows(panel.getByRole('treegrid', { name: /^账户成交/ }))).toBeGreaterThanOrEqual(4)

    await panel.getByRole('tab', { name: '全部委托' }).click()
    await expect.poll(() => wholeRows(panel.getByRole('grid', { name: '订单表' }))).toBeGreaterThanOrEqual(4)

    // 当前委托：「N 张委托」那一行在矮面板里不画（页签上已经有数），三张挂单整行露出
    await panel.getByRole('tab', { name: /^当前委托/ }).click()
    await expect(panel.getByText('3 张委托')).toBeHidden()
    const working = panel.getByRole('row').filter({ has: page.getByText('挂单', { exact: true }) })
    await expect(working).toHaveCount(3)
    for (const row of await working.all()) expect(await isWhole(row, 'y')).toBe(true)

    await panel.getByRole('tab', { name: /^仓位/ }).click()
    const positions = panel.getByRole('row').filter({ hasText: /(BTC|ETH)USDT\.P/ })
    await expect(positions).toHaveCount(2)
    for (const row of await positions.all()) expect(await isWhole(row, 'y')).toBe(true)

    await panel.getByRole('tab', { name: '资产' }).click()
    expect(await isWhole(panel.getByText('总权益').first())).toBe(true)

    // 统计页：卡片压矮压窄，六张都整个露在外面
    await panel.getByRole('tab', { name: '交易日志' }).click()
    await panel.getByRole('button', { name: '统计', exact: true }).click()
    const cards = panel.locator('.kc-jr-card')
    await expect(cards).toHaveCount(6)
    for (const card of await cards.all()) expect(await isWhole(card)).toBe(true)
  })

  test('窄格仓位保留品种与平仓操作', async ({ page }, info) => {
    await openPanel(page, { kind: 'positions', symbol: null, width: 460, height: 240 })
    await seed(page)
    const panel = page.locator('.kc-pb-bar').locator('..')
    const row = panel.getByRole('row').filter({ hasText: 'BTC' }).first()
    await expect(row).toBeVisible()
    await panel.screenshot({ path: info.outputPath('positions-460.png') })
    expect(await isWhole(row.locator('[data-col="instrument"]'))).toBe(true)
    expect(await isWhole(row.getByRole('button', { name: /^平掉这一组/ }).first())).toBe(true)
  })

  test('460 宽：页签与筛选按钮一排放得下、互不盖住，4 行整行露出', async ({ page }) => {
    await open(page, 460, 198)
    const journal = accountOf(page)
    const table = journal.getByRole('treegrid', { name: /^交易表/ })
    await expect.poll(() => wholeRows(table)).toBeGreaterThanOrEqual(4)
    const tabs = await journal.getByRole('group', { name: '页' }).boundingBox()
    const button = await journal.getByRole('button', { name: /^筛选/ }).boundingBox()
    expect(tabs!.x + tabs!.width).toBeLessThanOrEqual(button!.x + 1)
  })

  test('成交页能切到成交质量', async ({ page }) => {
    await open(page, 1120, 460)
    const journal = accountOf(page)
    await journal.getByRole('group', { name: '页' }).getByRole('button', { name: '成交', exact: true }).click()
    await journal.getByRole('button', { name: '成交质量', exact: true }).click()
    await expect(journal.getByRole('columnheader', { name: /比中间价/ })).toBeVisible()
  })

  test('最大化：筛选一排摊开，没有「筛选」按钮，提示还在', async ({ page }) => {
    await open(page, 1600, 760)
    const journal = accountOf(page)
    await expect(journal.getByRole('group', { name: '过滤' })).toBeVisible()
    await expect(journal.getByRole('button', { name: /^筛选/ })).toBeHidden()
    await expect(journal.getByText('点一笔展开它的委托')).toBeVisible()
  })

  test('宽 1120：净盈亏在第一屏内', async ({ page }) => {
    await open(page, 1120, 460)
    expect(await isWhole(accountOf(page).getByRole('columnheader', { name: /净盈亏/ }))).toBe(true)
  })
})
