// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, expectPanel, openPanel, setTime } from './support'

// 仓位簿（#333，PositionBook 卡）：真页面里，手工账户「主账户」持有 SIM1 一手，回放账户「回放账户」经 Gateway 市价买进 0.01、
// 另挂一张买 0.02 的限价单（价格远在现价下面，不会成交）。五种视角、聚合行与子行的数字、在途列、SIM 标、页脚，都按用户看到的断言。
// 价格是模拟行情的时间函数，会随回放走：数字之间的关系（聚合 = 子行之和、在途不并进持仓）比具体数值更要紧。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const DAY = Date.UTC(2026, 9, 7)
const FLIGHT = '0.02'

const spec = {
  ref: SIM1,
  kind: 'linear' as const,
  base: 'SIM1',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
}

async function seed(page: Page) {
  // 手工账户：SIM1 买 1 @100
  await page.evaluate(
    async ({ spec, time }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as {
        id: string
      }
      await h.ledgerAction({ type: 'instrument.upsert', spec })
      await h.ledgerAction({
        type: 'trade.add',
        account: made.id,
        trades: [{ instrument: spec.ref, side: 'buy', qty: '1', price: '100', time }],
      })
    },
    { spec, time: DAY },
  )
  // 回放账户：市价买 0.01，等成交，再挂一张远低于现价的限价买单（在途）
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(async () => {
    const opened = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument: 'SIM1USDT.P@sim',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!opened.ok) throw new Error(opened.message)
    return opened.id!
  })
  await page.evaluate(
    (id) =>
      window.panelHarness.execution.place({
        account: id,
        instrument: 'SIM1USDT.P@sim',
        side: 'buy',
        type: 'market',
        qty: '0.01',
      }),
    account,
  )
  await setTime(page, FIXED_TIME + 24_000)
  await expect
    .poll(
      () => page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account),
      { timeout: 30_000 },
    )
    .toBe('0.01')
  const prints = await page.evaluate(
    ([symbol, start]) =>
      window.panelHarness.simTrades(symbol as string, (start as number) + 1, (start as number) + 300_000),
    [SIM1, START] as const,
  )
  const far = (Math.round(prints[0].price * 0.8 * 10) / 10).toFixed(1)
  const placed = await page.evaluate(
    ([id, price, qty]) =>
      window.panelHarness.execution.place({
        account: id,
        instrument: 'SIM1USDT.P@sim',
        side: 'buy',
        type: 'limit',
        qty,
        price,
      }),
    [account, far, FLIGHT],
  )
  expect(placed).toMatchObject({ ok: true })
}

const tree = (page: Page) => page.getByRole('treegrid')
const rows = (page: Page) =>
  tree(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const clean = (texts: string[]) => texts.map((text) => text.replace(/\s+/g, ' ').trim())
// 分组行第一格前面的 ▸ ▾ 是展开状态的记号，去掉；展开与否看行的 aria-expanded
const cells = async (row: Locator) =>
  clean(await row.getByRole('gridcell').allInnerTexts()).map((text) => text.replace(/^[▸▾] /, ''))
const num = (text: string) => Number(text.replace(/[^\d.-]/g, ''))
// 列：0 代码 · 名称，1 持仓 / 可卖，2 在途，3 均价，4 现价，5 浮盈，6 市值，7 权重
const COL = { name: 0, size: 1, inflight: 2, avg: 3, last: 4, pnl: 5, mv: 6, weight: 7 }

const pick = (page: Page, view: string) =>
  page.getByRole('group', { name: '视角' }).getByRole('button', { name: view, exact: true })

test.describe('仓位簿', () => {
  test.beforeEach(async ({ page }) => {
    await openPanel(page, { kind: 'positions', symbol: null, group: 'A', width: 1300, height: 380 })
    await seed(page)
    // 回放账户的成交与挂单都进了台账：等仓位簿里出现两个账户
    await expect(page.getByRole('group', { name: '视角' })).toBeVisible()
  })

  test('position-book-symbol: 品种视角：一个品种一行，×2 账户；在途单独一列、不和持仓相加；展开是两个账户', async ({
    page,
  }) => {
    await expect(tree(page)).toHaveAccessibleName(/按品种/)
    await expect(pick(page, '品种')).toHaveAttribute('aria-pressed', 'true')
    await expect(rows(page)).toHaveCount(1)
    const head = await cells(rows(page).first())
    // 持仓 1 + 0.01；在途 +0.02 单独一列，不是 1.03
    expect(head[COL.name]).toContain('SIM1USDT.P')
    expect(head[COL.name]).toContain('×2 账户')
    expect(head[COL.name]).toContain('含模拟')
    expect(head[COL.size]).toBe('1.010')
    expect(head[COL.inflight]).toBe('+0.020')
    await expect(rows(page).first()).toHaveAttribute('aria-expanded', 'false')

    // 点分组行展开：两个账户子行，回放账户带 SIM 标，手工账户没有
    await rows(page).first().click()
    await expect(rows(page)).toHaveCount(3)
    await expect(rows(page).first()).toHaveAttribute('aria-expanded', 'true')
    const manual = await cells(rows(page).nth(1))
    const replay = await cells(rows(page).nth(2))
    expect(manual[COL.name]).toBe('A 主账户')
    expect(replay[COL.name]).toBe('B 回放账户 SIM')
    expect([manual[COL.size], manual[COL.inflight]]).toEqual(['1.000', ''])
    expect([replay[COL.size], replay[COL.inflight]]).toEqual(['0.010', '+0.020'])
    // 点分组行同时让联动的图换到这个品种
    expect(await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'symbol'))).toEqual([
      { type: 'symbol', symbol: SIM1 },
    ])

    // 聚合行的数字等于子行之和：数量、浮盈、市值；均价按数量加权
    const [h, a, b] = [head, manual, replay]
    const expanded = await cells(rows(page).first())
    expect(num(expanded[COL.size])).toBeCloseTo(num(a[COL.size]) + num(b[COL.size]), 8)
    expect(num(expanded[COL.pnl])).toBeCloseTo(num(a[COL.pnl]) + num(b[COL.pnl]), 6)
    expect(num(expanded[COL.mv])).toBeCloseTo(num(a[COL.mv]) + num(b[COL.mv]), 6)
    const avg = (1 * num(a[COL.avg]) + 0.01 * num(b[COL.avg])) / 1.01
    expect(num(h[COL.avg])).toBeCloseTo(avg, 1)
    // 浮盈是用实时价算的，带估算标（每行一个，不逐格重复）；权重 100%（同币种、只有一个品种）
    expect(expanded[COL.pnl]).toContain('估算')
    // 位数是看得见的：现价、均价按品种精度（最多 3 位），金额按 USDT 的 2 位，不是 8 位小数
    const places = (text: string) => text.replace(/[^\d.,-].*$/, '').split('.')[1]?.length ?? 0
    expect(places(h[COL.last])).toBeLessThanOrEqual(1)
    expect(places(h[COL.avg])).toBeLessThanOrEqual(3)
    for (const text of [expanded[COL.pnl], expanded[COL.mv], a[COL.pnl], b[COL.mv]]) expect(places(text)).toBe(2)
    expect(expanded[COL.mv]).toContain('名义')
    expect(expanded[COL.weight]).toBe('100.0%')
    await expect(page.locator('.kc-pb-foot')).toContainText('1 品种 · 2 行')
    await expect(page.locator('.kc-pb-foot')).toContainText('视角 品种')
    await expect(page.locator('.kc-pb-foot')).toContainText('估算')
    // 点叶行也换图；再点分组行折叠
    await rows(page).first().click()
    await expect(rows(page)).toHaveCount(1)
  })

  test('position-book-views: 切视角：账户 / 策略 / 资产类别 / 品种×账户；总盈亏不变；切换记在面板设置里', async ({
    page,
  }) => {
    const pnlOf = async (row: Locator) => num((await cells(row))[COL.pnl])
    await pick(page, '品种×账户').click()
    // 品种×账户默认全展开
    await expect(rows(page)).toHaveCount(3)
    const total = await pnlOf(rows(page).first())
    expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
      type: 'set',
      key: 'view',
      value: 'symbolAccount',
    })

    await pick(page, '账户').click()
    await expect(tree(page)).toHaveAccessibleName(/按账户/)
    await expect(rows(page)).toHaveCount(2)
    const accounts = await Promise.all([0, 1].map((i) => cells(rows(page).nth(i))))
    expect(accounts.map((c) => c[COL.name])).toEqual(['A 主账户 ×1 品种', 'B 回放账户 ×1 品种 SIM'])
    // 不同品种的数量加不得：账户行的持仓列写持仓数，没有均价、现价
    expect(accounts.map((c) => c[COL.size])).toEqual(['1 持仓', '1 持仓'])
    expect(accounts.map((c) => [c[COL.avg], c[COL.last]])).toEqual([
      ['', ''],
      ['', ''],
    ])
    expect(num(accounts[0][COL.pnl]) + num(accounts[1][COL.pnl])).toBeCloseTo(total, 6)
    // 账户行展开是它的持仓，第一列是品种；回放账户的子行也带 SIM 标
    await rows(page).nth(1).click()
    await expect(rows(page)).toHaveCount(3)
    expect((await cells(rows(page).nth(2)))[COL.name]).toContain('SIM1USDT.P')
    expect((await cells(rows(page).nth(2)))[COL.name]).toContain('SIM')

    // 策略：台账里没有策略，都归「未归属」
    await pick(page, '策略').click()
    await expect(rows(page)).toHaveCount(1)
    expect((await cells(rows(page).first()))[COL.name]).toContain('未归属')
    expect((await cells(rows(page).first()))[COL.name]).toContain('×2 账户')
    expect(await pnlOf(rows(page).first())).toBeCloseTo(total, 6)

    // 资产类别：模拟品种在目录里是加密货币
    await pick(page, '资产类别').click()
    await expect(rows(page)).toHaveCount(1)
    expect((await cells(rows(page).first()))[COL.name]).toContain('加密货币')
    expect((await cells(rows(page).first()))[COL.weight]).toBe('100.0%')
    await expect(page.locator('.kc-pb-foot')).toContainText('视角 资产类别')
  })

  test('position-book-chrome: 账户短码与 SIM 标不可缺；展开全部 / 折叠全部；浮盈列头排序；没有在途的行不画虚线', async ({
    page,
  }) => {
    // 视角条右边：仓位所在的账户，回放账户带 SIM
    const set = page.getByLabel('仓位所在的账户')
    await expect(set).toContainText('A')
    await expect(set.locator('.kc-pb-set-item').nth(1)).toContainText('B')
    await expect(set.locator('.kc-pb-set-item').nth(1)).toContainText('SIM')

    // 右键空白处：展开全部 / 折叠全部
    await rows(page).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '展开全部' }).click()
    await expect(rows(page)).toHaveCount(3)
    await rows(page).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '折叠全部' }).click()
    await expect(rows(page)).toHaveCount(1)

    // 在途格有虚线框；没有在途的子行那一格是空的
    await pick(page, '品种×账户').click()
    await expect(rows(page).nth(2).locator('.kc-pb-flight')).toHaveText('+0.020')
    await expect(rows(page).nth(1).locator('.kc-pb-flight')).toHaveCount(0)
    const dashed = await rows(page)
      .nth(2)
      .locator('.kc-pb-flight')
      .evaluate((el) => getComputedStyle(el).outlineStyle)
    expect(dashed).toBe('dashed')

    // 列头排序只在分组层：升序、降序，子行跟着
    const head = tree(page).getByRole('columnheader', { name: /浮盈/ })
    await head.getByRole('button').click()
    await expect(head).toHaveAttribute('aria-sort', 'ascending')
    await expect(rows(page)).toHaveCount(3)
    expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
      type: 'set',
      key: 'sort',
      value: 'openPnl:asc',
    })
    await expectPanel(page, 'position-book.png')
  })
})
