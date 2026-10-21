// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// TPO 图型（#106）：模拟行情 03:00 UTC，30 分钟柱一根一块，价位合并 10（1 美元一档）、每行 25 档。今天（UTC 日）的轮廓从 0 点那根起往右排。
// 在页面里照 ATAS 的规矩自己算 POC：每根柱在它高低之间的每一行记一个 TPO，最多的那行；并列取离轮廓中间最近的，再一样取高的。

const SETTINGS = { chartType: 'tpo', timeframe: 'M30', priceMerge: '10', tpoAutoRows: false, tpoRows: 25 }

/** 今天的轮廓：第一根柱的序号、POC 那行的中线价与那行的块（柱的序号，时间先后）。 */
const today = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const day = Math.floor(bars[bars.length - 1].time / 86_400_000)
    const from = bars.findIndex((bar) => Math.floor(bar.time / 86_400_000) === day)
    const step = 25
    const rows = new Map<number, number[]>()
    for (let index = from; index < bars.length; index++) {
      for (
        let key = Math.floor(Math.round(bars[index].low) / step);
        key <= Math.floor(Math.round(bars[index].high) / step);
        key++
      )
        rows.set(key, [...(rows.get(key) ?? []), index])
    }
    const keys = [...rows.keys()].sort((a, b) => a - b)
    const middle = (keys[0] + keys[keys.length - 1]) / 2
    let poc = keys[0]
    for (const key of keys) {
      const count = rows.get(key)!.length
      const best = rows.get(poc)!.length
      if (
        count > best ||
        (count === best &&
          (Math.abs(key - middle) < Math.abs(poc - middle) ||
            (Math.abs(key - middle) === Math.abs(poc - middle) && key > poc)))
      )
        poc = key
    }
    const top = keys[keys.length - 1]
    return {
      from,
      price: poc * step + (step - 1) / 2,
      bars: rows.get(poc)!,
      top: { price: top * step + (step - 1) / 2, bars: rows.get(top)! },
    }
  })

/** 这一行（价 price）在 x 处（CSS 像素）左右 3、上下 5 个像素里有没有字母的颜色（蓝紫一类，跟背景、强调色分得开）。 */
const lettered = (page: Page, price: number, x: number) =>
  page.evaluate(
    ({ price, x }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const y = chart.priceToCoordinate(price)!
      const data = canvas
        .getContext('2d')!
        .getImageData(
          Math.round((x - 3) * scale),
          Math.round((y - 5) * scale),
          Math.round(6 * scale),
          Math.round(10 * scale),
        ).data
      // 价值区外的字母淡一些（透明度 0.45），蓝的那一分量仍比红的高出一截。
      for (let at = 0; at < data.length; at += 4) if (data[at + 2] > data[at] + 40) return true
      return false
    },
    { price, x },
  )

test('chart-tpo', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 400, settings: SETTINGS })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const profile = await today(page)
  // POC 一条强调色的线横贯今天的柱，在 POC 那一行的中线上。
  const line = () =>
    page.evaluate(({ price, from }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const left = chart.logicalToCoordinate(from) - 4
      const width = chart.logicalToCoordinate(chart.mainSeries().bars().length - 1) - left
      const row = canvas
        .getContext('2d')!
        .getImageData(
          Math.round(left * scale),
          Math.round(chart.priceToCoordinate(price)! * scale),
          Math.round(width * scale),
          1,
        ).data
      let orange = 0
      for (let at = 0; at < row.length; at += 4)
        if (row[at] > 230 && row[at + 1] > 80 && row[at + 1] < 130 && row[at + 2] < 60) orange++
      return orange / (row.length / 4)
    }, profile)
  await expect.poll(line, { timeout: 5_000 }).toBeGreaterThan(0.3)
  // 合并：POC 那一行有几块，就从今天第一根起一个挨一个写几个字母；再往右一列没有字母。
  const xs = await page.evaluate(
    (from) => [0, 1].map((k) => window.panelHarness.chart()!.logicalToCoordinate(from + k)),
    profile.from,
  )
  const spacing = xs[1] - xs[0]
  const count = profile.bars.length
  expect(await lettered(page, profile.price, xs[0])).toBe(true)
  expect(await lettered(page, profile.price, xs[0] + (count - 1) * spacing)).toBe(true)
  expect(await lettered(page, profile.price, xs[0] + (count + 1) * spacing)).toBe(false)
  await expectPanel(page, 'chart-tpo.png')
})

test('chart-tpo-split', async ({ page }) => {
  // 拆开：每块写在它自己那根柱上。看最高那一行：只有后面几根碰到它，合并时会挤到今天第一根那一列，拆开时在碰到它的那根上。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { ...SETTINGS, tpoSplit: true },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const { from, top } = await today(page)
  expect(top.bars[0]).toBeGreaterThan(from)
  const [first, own] = await page.evaluate(
    (indexes) => indexes.map((index) => window.panelHarness.chart()!.logicalToCoordinate(index)),
    [from, top.bars[0]],
  )
  await expect.poll(() => lettered(page, top.price, own), { timeout: 5_000 }).toBe(true)
  expect(await lettered(page, top.price, first)).toBe(false)
  await expectPanel(page, 'chart-tpo-split.png')
})
