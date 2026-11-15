// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 图例下面的买卖条（#352 评审）：价格写法跟价格轴一样、字体与头上、图例是同一种（界面字体加 tabular-nums，不是等宽字体族）、
// 点了「买」「卖」以后按钮不留橙色描边（描边只给键盘焦点）。断言的是浏览器算出来的字体、描边与按钮上的字。

const HOUR = 3_600_000

async function openTradeBar(page: Page) {
  await page.setViewportSize({ width: 1100, height: 760 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, settings: { timeframe: 'M1' }, width: 1000, height: 420 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), FIXED_TIME - HOUR)
  await page.evaluate(async () => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '买卖条',
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!result.ok) throw new Error(result.message)
  })
  await setTime(page, FIXED_TIME + 120_000)
  await expect(page.getByRole('button', { name: /^买 / })).toBeEnabled({ timeout: 30_000 })
  await frames(page)
}

test('chart-trade-bar-price: 按钮上的价就是价格轴的写法（按图的精度、不带千分位）', async ({ page }) => {
  await openTradeBar(page)
  const text = (await page.getByRole('button', { name: /^买 / }).textContent()) ?? ''
  expect(text).toMatch(/^买 \d+\.\d+$/)
  expect(text).not.toContain(',')
  const axis = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const precision = chart.options().precision ?? 1
    return chart.mainSeries().bars().at(-1)!.close.toFixed(precision)
  })
  expect(text).toBe(`买 ${axis}`)
  await expect(page.getByRole('button', { name: /^卖 / })).toHaveText(`卖 ${axis}`)
})

test('chart-trade-bar-font: 价格与数量框是界面字体加 tabular-nums，不是等宽字体族', async ({ page }) => {
  await openTradeBar(page)
  const style = (locator: ReturnType<Page['locator']>) =>
    locator.evaluate((element) => {
      const css = getComputedStyle(element)
      return { family: css.fontFamily, numeric: css.fontVariantNumeric }
    })
  const reference = await page
    .locator('.kc-legend-row.is-symbol')
    .first()
    .evaluate((element) => getComputedStyle(element).fontFamily)
  const sell = await style(page.getByRole('button', { name: /^卖 / }))
  const qty = await style(page.getByRole('textbox', { name: '数量' }))
  const buy = await style(page.getByRole('button', { name: /^买 / }))
  for (const item of [sell, qty, buy]) {
    expect(item.numeric).toContain('tabular-nums')
    expect(item.family).toBe(reference)
  }
})

test('chart-trade-bar-focus: 鼠标点了「买」以后按钮没有描边；Tab 到它才有（键盘焦点）', async ({ page }) => {
  await openTradeBar(page)
  const buy = page.getByRole('button', { name: /^买 / })
  const outline = () =>
    buy.evaluate((element) => ({
      style: getComputedStyle(element).outlineStyle,
      width: getComputedStyle(element).outlineWidth,
    }))
  await buy.click()
  await expect(buy).toBeFocused()
  expect((await outline()).style).toBe('none')
  await page.getByRole('textbox', { name: '数量' }).focus()
  await page.keyboard.press('Tab')
  await expect(buy).toBeFocused()
  expect((await outline()).style).not.toBe('none')
})

test('chart-trade-bar-qty-ring: Tab 到数量框是全局焦点环（2px，--focus-ring），不是只调边框（#471）', async ({
  page,
}) => {
  await openTradeBar(page)
  const qty = page.getByRole('textbox', { name: '数量' })
  for (let i = 0; i < 80 && !(await qty.evaluate((element) => element === document.activeElement)); i += 1)
    await page.keyboard.press('Tab')
  await expect(qty).toBeFocused()
  const ring = await page.evaluate(() => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--focus-ring)'
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
  expect(
    await qty.evaluate((element) => {
      const css = getComputedStyle(element)
      return { color: css.outlineColor, width: css.outlineWidth, style: css.outlineStyle }
    }),
  ).toEqual({ color: ring, width: '2px', style: 'solid' })
})
