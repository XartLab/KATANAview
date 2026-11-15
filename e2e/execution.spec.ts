// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// Execution Gateway 与回放撮合（#252，决策记录 0006、0016）：真页面里经 window.katana 提交待确认订单，人接受后进 Gateway，
// 回放播放（模拟市场按回放时刻放逐笔成交）到成交，交易表、仓位表里看到成交与持仓。
// 模拟行情是时间的纯函数，限价怎么挑、成交该落在哪里，都从同一份逐笔里算出来对。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const QTY = '0.01'

const grid = (page: Page) => page.getByRole('grid')
const dataRows = (page: Page) =>
  grid(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })

/** 开回放（×10），开回放账户，挑一个起点价之下的限价（会被后面的逐笔穿过）。 */
async function prepare(page: Page, scope: 'single' | 'all' = 'all') {
  await page.evaluate(
    ([start, scope]) => window.panelHarness.replay(start as number, 10, 'harness', scope as 'single' | 'all'),
    [START, scope] as const,
  )
  const account = await page.evaluate(async () => {
    const opened = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!opened.ok) throw new Error(opened.message)
    return opened.id!
  })
  const prints = await page.evaluate(
    ([symbol, start]) =>
      window.panelHarness.simTrades(symbol as string, (start as number) + 1, (start as number) + 300_000),
    [SIM1, START],
  )
  const first = prints[0].price
  const low = Math.min(...prints.map((p) => p.price))
  // 限价 = 这五分钟里最低价 + 一个最小价位（0.1）：最低那一笔一定穿过它；起点价在它上面，所以一开始是挂着等
  const limit = (Math.round(low * 10) / 10 + 0.1).toFixed(1)
  const through = prints.find((p) => p.price < Number(limit))!
  expect(first).toBeGreaterThan(Number(limit))
  return { account, limit, through }
}

/** Agent 提交待确认的限价买单，人接受。返回订单号。 */
async function agentSubmitsAndHumanAccepts(page: Page, account: string, limit: string) {
  const submitted = await page.evaluate(
    async ([id, price]) =>
      (await window.agent!.execution.submit(
        { account: id, instrument: 'SIM1USDT-PERP.SIM', side: 'buy', type: 'limit', qty: '0.01', price },
        'e2e：回踩买入',
      )) as { ok: boolean; id?: string },
    [account, limit],
  )
  expect(submitted).toMatchObject({ ok: true })
  // 待确认的不在订单里，Agent 自己也接受不了（接口里没有）
  expect(await page.evaluate((id) => window.agent!.execution.orders({ account: id }), account)).toEqual([])
  expect(await page.evaluate(() => window.agent!.execution.status())).toEqual({ locked: false, pending: 1 })
  expect(await page.evaluate(() => Object.keys(window.agent!.execution).sort())).toEqual([
    'orders',
    'positions',
    'status',
    'submit',
  ])
  const accepted = await page.evaluate(
    (id) => window.panelHarness.execution.acceptPending(id),
    (submitted as { id: string }).id,
  )
  expect(accepted).toMatchObject({ ok: true })
}

const orders = (page: Page, account: string) =>
  page.evaluate(
    (id) => window.agent!.execution.orders({ account: id }) as { state: string; filledQty: string; price: string }[],
    account,
  )

// 回放范围两种都要成交：回放账户接的是这一段回放自己的数据源，不管是全部图表还是只有发起的那张图在回放。
for (const scope of ['all', 'single'] as const) {
  test(`execution-replay-limit-fill-${scope}: Agent 提交 → 人接受 → 回放播放到成交 → 交易表里有这笔成交`, async ({
    page,
  }) => {
    await openPanel(page, { kind: 'trades', symbol: null, width: 900, height: 260 })
    const { account, limit, through } = await prepare(page, scope)
    await agentSubmitsAndHumanAccepts(page, account, limit)

    // 回放还没走：挂着，没有成交
    expect(await orders(page, account)).toMatchObject([{ state: 'working', filledQty: '0', price: limit }])
    await expect(page.getByText('还没有成交')).toBeVisible()

    // 墙上过 24 秒，×10 走 240 秒：最低价那一笔已经放过了
    await setTime(page, FIXED_TIME + 24_000)
    await expect.poll(async () => (await orders(page, account))[0]?.state, { timeout: 30_000 }).toBe('filled')
    expect(await orders(page, account)).toMatchObject([{ filledQty: QTY }])

    // 成交写进了台账：买、数量、价格不比限价差，时间在回放起点之后、不晚于第一笔穿过限价的逐笔
    const trades = (await page.evaluate(
      (id) => window.agent!.ledger.read({ kind: 'trades', account: id }),
      account,
    )) as { side: string; qty: string; price: string; time: number; fees: { amount: string }[] }[]
    expect(trades.length).toBeGreaterThanOrEqual(1)
    expect(trades.every((t) => t.side === 'buy')).toBe(true)
    expect(trades.reduce((sum, t) => sum + Number(t.qty), 0)).toBeCloseTo(Number(QTY), 8)
    for (const t of trades) {
      expect(Number(t.price)).toBeLessThanOrEqual(Number(limit))
      expect(t.time).toBeGreaterThan(START)
      expect(t.time).toBeLessThanOrEqual(through.time + 1)
      // 手续费 = 价格 × 数量 × 万四
      expect(Number(t.fees[0].amount)).toBeCloseTo(Number(t.price) * Number(t.qty) * 0.0004, 8)
    }

    // 交易表里能看到：账户、买入、数量、价格
    await expect(dataRows(page)).toHaveCount(trades.length)
    const cells = (await dataRows(page).last().getByRole('gridcell').allInnerTexts()).map((c) =>
      c.replace(/\s+/g, ' ').trim(),
    )
    // 账户格是名字加账户牌（#1459：实盘 / 模拟 / 回放写在名字旁边，不混）。
    expect(cells.slice(0, 3)).toEqual(['回放账户 回放', 'SIM1USDT.P', '买入'])
  })
}

test('execution-replay-position: 成交后仓位簿里有多头仓位，有回放到的最新价就有浮盈；平仓经 Gateway', async ({
  page,
}) => {
  await openPanel(page, {
    kind: 'positions',
    symbol: null,
    width: 1100,
    height: 260,
    settings: { view: 'symbolAccount' },
  })
  const { account, limit } = await prepare(page)
  await agentSubmitsAndHumanAccepts(page, account, limit)
  await setTime(page, FIXED_TIME + 24_000)
  await expect.poll(async () => (await orders(page, account))[0]?.state, { timeout: 30_000 }).toBe('filled')

  // 品种分组行加一个账户子行：回放账户带 SIM 标，持仓是成交的数量
  const tree = page.getByRole('treegrid')
  const rows = tree.getByRole('row').filter({ has: page.getByRole('gridcell') })
  await expect(rows).toHaveCount(2)
  const cells = (await rows.nth(1).getByRole('gridcell').allInnerTexts()).map((c) => c.replace(/\s+/g, ' ').trim())
  expect(cells.slice(0, 2)).toEqual(['A 回放账户 回放', `多 ${QTY}`])
  const position = (await page.evaluate((id) => window.agent!.execution.positions(id), account)) as {
    qty: string
    last: string | null
    unrealized: { currency: string; amount: string } | null
  }[]
  expect(position).toMatchObject([{ qty: QTY, unrealized: { currency: 'USDT' } }])
  expect(position[0].last).not.toBeNull()

  // 人经 Gateway 平仓：市价卖，下一批回放成交就成交，仓位清零
  const closed = await page.evaluate((id) => window.panelHarness.execution.close(id, 'SIM1USDT-PERP.SIM'), account)
  expect(closed).toMatchObject({ ok: true })
  await setTime(page, FIXED_TIME + 30_000)
  await expect
    .poll(async () => (await page.evaluate((id) => window.agent!.execution.positions(id), account)) as unknown[], {
      timeout: 30_000,
    })
    .toMatchObject([{ qty: '0' }])
})

test('execution-lock: 锁上以后 Agent 提交不了、人接受不了、也下不了单；解锁后恢复', async ({ page }) => {
  await openPanel(page, { kind: 'orders', symbol: null, width: 900, height: 220 })
  const { account, limit } = await prepare(page)
  await page.evaluate(() => window.panelHarness.execution.setLocked(true))
  expect(await page.evaluate(() => window.agent!.execution.status())).toEqual({ locked: true, pending: 0 })
  const request = { account, instrument: SIM1, side: 'buy', type: 'limit', qty: QTY, price: limit } as const
  expect(
    await page.evaluate(
      async (r) => (await window.agent!.execution.submit(r)) as { ok: boolean; code?: string },
      request,
    ),
  ).toMatchObject({
    ok: false,
    code: 'locked',
  })
  expect(await page.evaluate((r) => window.panelHarness.execution.place(r), request)).toMatchObject({
    ok: false,
    code: 'locked',
  })
  expect(await orders(page, account)).toEqual([])
  await page.evaluate(() => window.panelHarness.execution.setLocked(false))
  expect(await page.evaluate((r) => window.panelHarness.execution.place(r), request)).toMatchObject({ ok: true })
  // 订单表里两行：解锁后下的这张挂单，和锁上时被拒的那一次（订单表把被拒的意图也列出来，标「已拒绝」，#2010）。
  // 被拒的不进台账（上面 orders 断言过是空的），所以台账里只有一张。
  await expect(dataRows(page)).toHaveCount(2)
  const states = await Promise.all(
    (await dataRows(page).all()).map(async (row) => (await row.getByRole('gridcell').allInnerTexts())[0].trim()),
  )
  expect(states.sort()).toEqual(['已拒绝', '挂单'])
  expect(await orders(page, account)).toHaveLength(1)
})
