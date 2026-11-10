// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { paneScan } from './pane-pixels'
import { SIM1, openPanel } from './support'

// 盘口上的持仓（#1732 F8，照 ATAS Smart DOM 的 Price 列持仓标记与 PNL & Orders 列）：手工账户「主账户」在 SIM1 上多头 3 张，
// 均价取开盘那一刻的买一。价格列在均价那一档描一圈持仓色（蓝）的框、写「多 3」；「盈亏」列（默认收起，这里打开）在均价上方写涨色、下方写跌色。
// 行在 Worker 里画到转出去的画布上，页面读不了它的像素：截图解码后按列头的横向范围数（pane-pixels.ts）。

test.use({ viewport: { width: 1400, height: 700 } })

const rows = (page: Page) => page.locator('.kc-dom-rows')
const bestBid = async (page: Page) => {
  const text = (await rows(page).getAttribute('aria-description')) ?? ''
  const described =
    text ||
    (await rows(page).evaluate((el) => {
      const id = el.getAttribute('aria-describedby')
      return id ? (document.getElementById(id)?.textContent ?? '') : ''
    }))
  return Number(/买一 ([\d,.]+)/.exec(described)![1].replaceAll(',', ''))
}
/** 列头这一列在行区里的横向范围（CSS 像素，原点在行区左上）。 */
const span = async (page: Page, name: string) => {
  const box = (await rows(page).boundingBox())!
  const head = (await page.locator('.kc-dom-head > span', { hasText: new RegExp(`^${name}$`) }).boundingBox())!
  return { x0: head.x - box.x + 3, x1: head.x - box.x + head.width - 3, height: box.height }
}

async function seed(page: Page, price: number) {
  await page.evaluate(
    async ({ ref, price }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as {
        id: string
      }
      await h.ledgerAction({
        type: 'instrument.upsert',
        spec: {
          ref,
          kind: 'linear',
          base: 'SIM1',
          quote: 'USDT',
          tickSize: '0.1',
          contractSize: '1',
          qtyStep: '0.001',
        },
      })
      await h.ledgerAction({
        type: 'trade.add',
        account: made.id,
        trades: [{ instrument: ref, side: 'buy', qty: '3', price: String(price), time: Date.UTC(2026, 9, 7) }],
      })
    },
    { ref: SIM1, price },
  )
}

test('dom-position: 价格列在均价那一档标持仓（蓝框）；盈亏列均价上方涨色、下方跌色', async ({ page }) => {
  await openPanel(page, {
    kind: 'dom',
    symbol: SIM1,
    width: 1400,
    height: 700,
    columns: [{ id: 'pnl', visible: true, width: 100 }],
  })
  await expect(rows(page)).toHaveAccessibleDescription(/买一 /, { timeout: 10_000 })
  const price = await span(page, '价格')
  const pnl = await span(page, '盈亏')
  const canvas = '.kc-dom-rows canvas'
  const blueIn = async () =>
    (await paneScan(page, 'blue', { selector: canvas, box: { x0: price.x0, x1: price.x1, y0: 0, y1: price.height } }))
      .hits
  // 还没有持仓：价格列里没有蓝框，盈亏列空着
  expect(await blueIn()).toBe(0)
  const inkPnl = async (rule: 'up' | 'down') =>
    paneScan(page, rule, { selector: canvas, box: { x0: pnl.x0, x1: pnl.x1, y0: 0, y1: pnl.height } })
  expect((await inkPnl('up')).hits + (await inkPnl('down')).hits).toBe(0)

  await seed(page, await bestBid(page))
  // 持仓标记：价格列里出现一圈蓝（框加「多 3」）
  await expect.poll(blueIn, { timeout: 10_000 }).toBeGreaterThan(40)
  const marker = await paneScan(page, 'blue', {
    selector: canvas,
    box: { x0: price.x0, x1: price.x1, y0: 0, y1: price.height },
  })
  // 盈亏列：多头在均价上方的档是涨色，下方是跌色
  await expect.poll(async () => (await inkPnl('up')).hits, { timeout: 10_000 }).toBeGreaterThan(20)
  const up = await inkPnl('up')
  const down = await inkPnl('down')
  expect(down.hits).toBeGreaterThan(20)
  expect(up.cy).toBeLessThan(marker.cy)
  expect(down.cy).toBeGreaterThan(marker.cy)
})
