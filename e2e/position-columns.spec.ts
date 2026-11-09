// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 仓位簿的方向 / 止盈止损 / 浮盈 % 三类列（#1732 第一批）：真页面里，手工账户「主账户」多头持有 SIM1 3 张、空头持有 BTC 3 张。
// 断言用户看到的：仓位格的文字与颜色，不是元素在不在。

const DAY = Date.UTC(2026, 9, 7)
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
})
