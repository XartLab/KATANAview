// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 仓位簿的方向 / 止盈止损 / 浮盈 % 三类列（#1732 第一批）：真页面里，手工账户「主账户」多头持有 SIM1 3 张、空头持有 BTC 3 张。
// 断言用户看到的：仓位格的文字与颜色，不是元素在不在。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const DAY = Date.UTC(2026, 9, 7)
const REPLAY = 'SIM1USDT-PERP.SIM'
const BTC = 'BTCUSDT-PERP.BINANCE'
const spec = (ref: string, base: string) => ({
  ref,
  kind: 'linear' as const,
  base,
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
})

async function seed(page: Page) {
  await page.evaluate(
    async ({ btc, sim1, time }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as {
        id: string
      }
      await h.ledgerAction({ type: 'instrument.upsert', spec: btc })
      await h.ledgerAction({ type: 'instrument.upsert', spec: sim1 })
      await h.ledgerAction({
        type: 'trade.add',
        account: made.id,
        trades: [
          { instrument: sim1.ref, side: 'buy', qty: '3', price: '100', time },
          { instrument: btc.ref, side: 'sell', qty: '3', price: '100', time: time + 60_000 },
        ],
      })
    },
    { btc: spec(BTC, 'BTC'), sim1: spec(SIM1, 'SIM1'), time: DAY },
  )
}

/** 回放账户「回放账户」经 Gateway 市价买进 0.01，等成交；返回账户 id 和成交附近的价。 */
async function seedReplay(page: Page) {
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(async (instrument) => {
    const opened = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument,
      currency: 'USDT',
      initialCash: '10000',
    })
    if (!opened.ok) throw new Error(opened.message)
    return opened.id!
  }, REPLAY)
  await page.evaluate(
    ([id, instrument]) =>
      window.panelHarness.execution.place({ account: id, instrument, side: 'buy', type: 'market', qty: '0.01' }),
    [account, REPLAY],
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
  return { account, price: prints[0].price }
}

const tree = (page: Page) => page.getByRole('treegrid')
const rows = (page: Page) =>
  tree(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const cell = (row: Locator, index: number) => row.getByRole('gridcell').nth(index)
/** 涨跌色 token 解出来的颜色（读 --pnl-up / --pnl-down 在页面里的实际值）。 */
const tokenColor = (page: Page, name: '--pnl-up' | '--pnl-down') =>
  page.evaluate((token) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${token})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, name)

async function open(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'positions', symbol: null, group: 'A', width: 1500, height: 380, settings })
  await seed(page)
  await expect(page.getByRole('group', { name: '视角' })).toBeVisible()
  await expect(rows(page)).toHaveCount(2)
}

test.describe('仓位簿的列', () => {
  test('position-columns-side: 仓位格写方向加数量，多头「多 3」涨色、空头「空 3」跌色', async ({ page }) => {
    await open(page)
    // 按代码排：BTC（空）在前，SIM1（多）在后
    const short = rows(page).nth(0)
    const long = rows(page).nth(1)
    await expect(short).toContainText('BTCUSDT.P')
    expect(clean(await cell(short, 1).innerText())).toBe('空 3.000')
    expect(clean(await cell(long, 1).innerText())).toBe('多 3.000')
    await expect(cell(long, 1)).toHaveCSS('color', await tokenColor(page, '--pnl-up'))
    await expect(cell(short, 1)).toHaveCSS('color', await tokenColor(page, '--pnl-down'))
  })

  test('position-columns-exits: 止盈、止损两列读持仓上的保护单；没设与手工账户写「—」；撤掉后变回「—」', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'positions', symbol: null, group: 'A', width: 1500, height: 380, settings: {} })
    await seed(page)
    const { account, price } = await seedReplay(page)
    await expect(page.getByRole('group', { name: '视角' })).toBeVisible()
    await page.getByRole('group', { name: '视角' }).getByRole('button', { name: '品种×账户', exact: true }).click()
    // 品种×账户：BTC 分组 + 它的手工账户行，SIM1 分组 + 手工账户行 + 回放账户行
    await expect(rows(page)).toHaveCount(5)
    const heads = (await tree(page).getByRole('columnheader').allInnerTexts()).map((text) => clean(text))
    const tp = heads.findIndex((text) => text.startsWith('止盈'))
    const sl = heads.findIndex((text) => text.startsWith('止损'))
    expect([tp, sl]).toEqual([6, 7])
    const replay = rows(page).nth(4)
    await expect(replay).toContainText('回放账户')
    // 没设保护单：整列是「—」
    await expect(cell(replay, tp)).toHaveText('—')
    await expect(cell(replay, sl)).toHaveText('—')

    const fmt = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    const takeProfit = Math.round(price * 1.2 * 10) / 10
    const stopLoss = Math.round(price * 0.8 * 10) / 10
    const set = await page.evaluate(
      ([id, tpPrice, slPrice]) =>
        window.panelHarness.execution.setProtection(id as string, 'SIM1USDT-PERP.SIM', {
          takeProfit: String(tpPrice),
          stopLoss: String(slPrice),
        }),
      [account, takeProfit, stopLoss] as const,
    )
    expect(set).toMatchObject({ ok: true })
    await expect(cell(replay, tp)).toHaveText(fmt(takeProfit))
    await expect(cell(replay, sl)).toHaveText(fmt(stopLoss))
    // 手工账户（台账里没有保护单）与分组行都是「—」
    for (const index of [0, 1, 2, 3]) {
      await expect(cell(rows(page).nth(index), tp)).toHaveText('—')
      await expect(cell(rows(page).nth(index), sl)).toHaveText('—')
    }
    // 撤掉止盈，止损还在
    await page.evaluate(
      ([id]) => window.panelHarness.execution.setProtection(id as string, 'SIM1USDT-PERP.SIM', { takeProfit: null }),
      [account],
    )
    await expect(cell(replay, tp)).toHaveText('—')
    await expect(cell(replay, sl)).toHaveText(fmt(stopLoss))
  })
  test('position-columns-pnl-percent: 浮盈 % 列（默认隐藏，这里打开）写价差占均价的百分比，带符号与涨跌色', async ({
    page,
  }) => {
    await openPanel(page, {
      kind: 'positions',
      symbol: null,
      group: 'A',
      width: 1500,
      height: 380,
      settings: {},
      columns: [{ id: 'openPnlPct', visible: true, width: 100 }],
    })
    await seed(page)
    await seedReplay(page)
    await expect(page.getByRole('group', { name: '视角' })).toBeVisible()
    const heads = (await tree(page).getByRole('columnheader').allInnerTexts()).map((text) => clean(text))
    const pct = heads.findIndex((text) => text.startsWith('浮盈 %'))
    expect(pct).toBeGreaterThanOrEqual(0)
    // 默认视角按品种合并：BTC（空，手工）、SIM1（多，手工 3 张均价 100 加回放 0.01）。每行百分比写成带符号的两位小数，正落涨色、负落跌色
    const up = await tokenColor(page, '--pnl-up')
    const down = await tokenColor(page, '--pnl-down')
    let seen = 0
    for (let index = 0; index < (await rows(page).count()); index++) {
      const row = rows(page).nth(index)
      const percent = clean(await cell(row, pct).innerText())
      if (percent === '—' || percent === '') continue
      seen++
      expect(percent).toMatch(/^([+−][\d,]+\.\d{2}|0\.00)%$/)
      if (percent.startsWith('+')) {
        await expect(cell(row, pct)).toHaveCSS('color', up)
      } else if (percent.startsWith('−')) {
        await expect(cell(row, pct)).toHaveCSS('color', down)
      }
    }
    expect(seen).toBeGreaterThan(0)
  })
})
