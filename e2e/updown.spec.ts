// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openChart, steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 涨跌颜色（#456、决策记录 0019）：「设置 › 外观」里的全局设置，红涨绿跌时所有面板和图表一起换。断言用户看得到的东西：
// 画布上一根上涨 K 线实体中心的像素颜色、报价涨跌幅文字的算出来的颜色、图表选项里的涨跌色；错误提示的红不变。

const setUpDown = (page: Page, updown: 'intl' | 'cn') =>
  page.evaluate((next) => window.panelHarness.setAppearance({ updown: next }), updown)

const rootVar = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

/** 最近一根收涨的 K 线（不是最后一根，它还在走）实体正中的像素 [r, g, b]。 */
async function risingBodyPixel(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars
      .slice(0, -1)
      .reverse()
      .find((item) => item.close > item.open)!
    const x = chart.timeToCoordinate(bar.time)!
    const y = chart.priceToCoordinate((bar.open + bar.close) / 2)!
    const canvas = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]!
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const [r, g, b] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
    return [r!, g!, b!]
  })
}

const isRed = ([r, g, b]: number[]) => r! > 180 && g! < 120 && b! < 120
const isGreen = ([r, g, b]: number[]) => g! > 150 && r! < 140 && b! < 140

test('updown: 红涨绿跌下，上涨 K 线实体是红的、成交量柱跟着换，换回来又是绿的', async ({ page }) => {
  await openChart(page)
  expect(await rootVar(page, '--pnl-up')).toBe('#5bd36b')
  expect(isGreen(await risingBodyPixel(page))).toBe(true)

  await setUpDown(page, 'cn')
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.updown)).toBe('cn')
  expect(await rootVar(page, '--pnl-up')).toBe('#ff5a5a')
  expect(await rootVar(page, '--pnl-down')).toBe('#5bd36b')
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().colors.up)).toBe('#ff5a5a')
  await steady(page)
  expect(isRed(await risingBodyPixel(page))).toBe(true)
  const colors = await page.evaluate(() => window.panelHarness.chart()!.options().colors)
  expect(colors.down).toBe('#5bd36b')
  expect(colors.volumeUp).toBe('rgba(255,90,90,0.28)')
  expect(colors.volumeDown).toBe('rgba(91,211,107,0.28)')

  await setUpDown(page, 'intl')
  await steady(page)
  expect(isGreen(await risingBodyPixel(page))).toBe(true)
})

test('updown: Graphite 下红涨绿跌用 Graphite 自己的红绿；错误提示的红在两种设置下都不变', async ({ page }) => {
  await openChart(page)
  await page.evaluate(() => window.panelHarness.setAppearance({ theme: 'graphite', updown: 'cn' }))
  expect(await rootVar(page, '--pnl-up')).toBe('#f2607c')
  expect(await rootVar(page, '--pnl-down')).toBe('#5fae8c')
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().colors.up)).toBe('#f2607c')

  // 错误色（--signal-red）两种设置下是同一个：放一条聊天错误提示读它算出来的颜色。
  const errorColor = () =>
    page.evaluate(() => {
      const el = document.createElement('div')
      el.className = 'kc-chat-error'
      document.body.append(el)
      const color = getComputedStyle(el).color
      el.remove()
      return color
    })
  const cn = await errorColor()
  await setUpDown(page, 'intl')
  expect(await errorColor()).toBe(cn)
  expect(cn).toBe('rgb(242, 96, 124)')
})

test('updown: 报价涨跌幅的文字颜色跟着换', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1400, height: 600, toolbar: true })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  const change = page.locator('.kc-quote-change.is-up, .kc-quote-change.is-down').first()
  await expect(change).toBeVisible()
  const tone = (await change.getAttribute('class'))!.includes('is-up') ? 'up' : 'down'
  const intl = await change.evaluate((el) => getComputedStyle(el).color)
  await setUpDown(page, 'cn')
  const cn = await change.evaluate((el) => getComputedStyle(el).color)
  // 涨的那一边在国际约定里是绿、红涨绿跌里是红；跌的反过来。
  expect(intl).toBe(tone === 'up' ? 'rgb(91, 211, 107)' : 'rgb(255, 90, 90)')
  expect(cn).toBe(tone === 'up' ? 'rgb(255, 90, 90)' : 'rgb(91, 211, 107)')
})
