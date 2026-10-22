// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { simLiquidations } from '../packages/market/src/sim/liquidations'
import { simInstrumentByRef } from '../packages/market/src/sim/sim-market'
import { simTrades } from '../packages/market/src/sim/trades'
import { tradeRows, TRADE_TIERS } from '../src/panels/trades-liquidations/tl-model'
import { FIXED_TIME, SIM1, expectPanel, openPanel } from './support'

// 成交与强平（#131）：固定时刻 2026-10-08 03:00 UTC，SIM1 最近的成交与强平。两段的第一行按方向着色：成交买绿卖红，
// 强平反过来（多头被强平是绿行）。第一行该是什么，用同一份模拟市场在测试里算出来。

const instrument = simInstrumentByRef(SIM1)!

/** 一块画布里第 y 个 CSS 像素那一行、左边 4px 处的颜色（截图放回页面里读）。 */
async function pixel(page: Page, canvas: Locator, y: number): Promise<[number, number, number]> {
  const data = (await canvas.screenshot()).toString('base64')
  return page.evaluate(
    async ({ data, y }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const g = canvas.getContext('2d')!
      g.drawImage(image, 0, 0)
      const [r, g2, b] = g.getImageData(4 * devicePixelRatio, Math.round(y * devicePixelRatio), 1, 1).data
      return [r, g2, b] as [number, number, number]
    },
    { data, y },
  )
}
const tone = ([r, g]: [number, number, number]) => (g - r > 15 ? 'green' : r - g > 15 ? 'red' : 'none')

test('trades-liquidations', async ({ page }) => {
  await openPanel(page, { kind: 'tradesLiquidations', width: 480, height: 480 })
  const panes = page.locator('#pane .kc-flow-pane')
  await expect(panes).toHaveCount(2)
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  await expect(panes.nth(0).locator('.kc-flow-caption')).toHaveText('成交≥ $500')
  await expect(panes.nth(1).locator('.kc-flow-caption')).toHaveText('强平≥ $250')
  await page.evaluate(() => window.panelHarness.settle())
  // 最新的一单（过门槛的）与最新的一笔强平。
  const order = tradeRows(simTrades(instrument, { limit: 1000, now: FIXED_TIME }).reverse(), TRADE_TIERS)[0]
  const liquidation = simLiquidations(instrument, { limit: 1, now: FIXED_TIME })[0]
  expect(tone(await pixel(page, panes.nth(0).locator('canvas'), 12))).toBe(order.side === 'buy' ? 'green' : 'red')
  expect(tone(await pixel(page, panes.nth(1).locator('canvas'), 12))).toBe(
    liquidation.side === 'sell' ? 'green' : 'red',
  )
  await expectPanel(page, 'trades-liquidations.png')
})

test('trades-liquidations-divider', async ({ page }) => {
  // 拖两段中间的分隔条：上面那段变矮，比例存进设置；方向键也能调。
  await openPanel(page, { kind: 'tradesLiquidations', width: 480, height: 480 })
  const top = page.locator('#pane .kc-flow-pane').nth(0)
  const divider = page.getByRole('separator', { name: '成交与强平的分界' })
  const before = (await top.boundingBox())!.height
  const box = (await divider.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 4 })
  await page.mouse.up()
  const after = (await top.boundingBox())!.height
  expect(after).toBeLessThan(before - 100)
  const saved = await page.evaluate(() =>
    window.panelHarness.actions
      .filter((action) => action.type === 'set' && action.key === 'split')
      .map((action) => (action as { value: number }).value),
  )
  expect(saved).toHaveLength(1)
  expect(saved[0]).toBeLessThan(40)
  await divider.focus()
  await page.keyboard.press('ArrowDown')
  await expect(divider).toHaveAttribute('aria-valuenow', String(saved[0] + 5))
})

test('trades-liquidations-one-section', async ({ page }) => {
  // 只看强平：只有一段、没有分隔条。现货没有强平。
  await openPanel(page, { kind: 'tradesLiquidations', settings: { sections: 'liquidations' } })
  await expect(page.locator('#pane .kc-flow-pane')).toHaveCount(1)
  await expect(page.locator('#pane .kc-flow-caption')).toContainText('强平')
  await expect(page.getByRole('separator')).toHaveCount(0)
  await openPanel(page, { kind: 'tradesLiquidations', symbol: 'SIM3USDT@sim' })
  await expect(page.locator('#pane .kc-flow-pane').nth(1)).toContainText('现货没有强平')
})
