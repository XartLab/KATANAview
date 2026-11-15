// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 模拟 A 股的交易规则接到持仓与再平衡台（#461）：账户里昨天买 500、今天买 300（沪主板模拟股 605990），
// 仓位簿「持仓 / 可卖」是 800 / 500（T+1：今天买的不能卖）；再平衡台的交易清单带出涨停价、跌停价
// （昨收来自行情的 prevClose，主板 10%）。时间固定在 2026-10-08（周四）上海时间 10:30，行情是时间的纯函数。

const STOCK = '605990.XSHG'
const sh = (day: string, clock: string) => Date.parse(`${day}T${clock}:00+08:00`)
const NOW = sh('2026-10-08', '10:30')

async function seed(page: Page) {
  return page.evaluate(
    async ({ ref, yesterday, today }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: 'A股账户', currency: 'CNY' })) as {
        id: string
      }
      await h.ledgerAction({
        type: 'instrument.upsert',
        spec: { ref, kind: 'spot', base: '605990', quote: 'CNY', tickSize: '0.01', contractSize: '1', qtyStep: '1' },
      })
      await h.ledgerAction({
        type: 'trade.add',
        account: made.id,
        trades: [
          { instrument: ref, side: 'buy', qty: '500', price: '18', time: yesterday },
          { instrument: ref, side: 'buy', qty: '300', price: '18.6', time: today },
        ],
      })
      return made.id
    },
    { ref: STOCK, yesterday: sh('2026-10-07', '10:00'), today: sh('2026-10-08', '09:40') },
  )
}

const rows = (page: Page) =>
  page
    .getByRole('treegrid')
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

test('ashare-sellable-t1: 今天买入的不能卖：仓位 800，可卖 500', async ({ page }) => {
  await openPanel(page, { kind: 'positions', symbol: null, group: 'A', width: 1300, height: 380, time: NOW })
  await seed(page)
  const row = rows(page).filter({ hasText: '605990' })
  await expect(row).toHaveCount(1)
  const size = clean(await row.getByRole('gridcell').nth(1).innerText())
  expect(size).toMatch(/^多\s*800\s*\/\s*500$/)
})

test('ashare-rebalance-price-limit: 再平衡台的交易清单带涨停价、跌停价（昨收来自行情）', async ({ page }) => {
  await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1700, height: 380, time: NOW })
  const id = await seed(page)
  const made = await page.evaluate(
    (args) => window.panelHarness.target({ type: 'create', name: '核心', accountIds: [args.id], mode: 'qty' }),
    { id },
  )
  const target = (made as { id: string }).id
  await page.evaluate(
    (args) => window.panelHarness.target({ type: 'setItem', id: args.target, instrument: args.ref, value: '1000' }),
    { target, ref: STOCK },
  )
  const row = rows(page).filter({ hasText: '605990' })
  const sentence = row.getByRole('gridcell').nth(9)
  await expect(sentence).toContainText(/涨停 [\d,.]+ 跌停 [\d,.]+/, { timeout: 20_000 })
  const text = clean(await sentence.innerText())
  const found = text.match(/@ ([\d,.]+) .*涨停 ([\d,.]+) 跌停 ([\d,.]+)/)!
  const [price, up, down] = found.slice(1).map((part) => Number(part.replace(/,/g, '')))
  // 主板 ±10%：上下限的比是 11 : 9，现价夹在中间
  expect(up / down).toBeGreaterThan(1.2)
  expect(up / down).toBeLessThan(1.25)
  expect(down).toBeLessThan(price)
  expect(price).toBeLessThan(up)
})
