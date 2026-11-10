// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { computeStudy, studyDef } from '../packages/chart/src/studies/registry'
import type { StudyInputs } from '../packages/chart/src/studies/types'
import { SIM1, openPanel } from './support'

// 标准枢轴点（#676）：模拟行情的 15 分钟图上加「标准枢轴点」，按日分段。看用户看到的：一天里，P、R1、S1 那三行在两根柱之间的
// 空隙里是枢轴线的橙色；在设置栏把算法换成 Camarilla 以后，R1、S1 挪到新的价位（新价位那行是橙色，旧价位那行不再是）。
// 价位用包里的 computeStudy 对着页面里同一份 K 线算，只证明「线画出来了、画在价位上、跟着算法走」；公式对不对由 pivot-points.test.ts 手算值管。

const COLOR = [0xfb, 0x8c, 0x00]

/**
 * 一个算法下 P、R1、S1 在图上的样子：价格与要取样的 K 线序号（这一段里、看得见的那几根之间的空隙）。
 * 枢轴线不参与价格轴的自动缩放，所以挑一段 P、R1、S1 都在画面里、看得见的部分最长的；给了 start 就用那一段（换算法后对同一段）。
 */
async function levels(page: Page, inputs: StudyInputs, start?: number) {
  const bars = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars())
  const lines = computeStudy(studyDef('pivots')!, bars, inputs).marks!.lines!
  const view = await page.evaluate(
    (prices) => {
      const chart = window.panelHarness.chart()!
      const main = chart.panes().find((pane) => pane.id === 'main')!
      return {
        range: chart.visibleLogicalRange()!,
        height: main.height,
        ys: prices.map((price) => chart.priceToCoordinate(price)!),
      }
    },
    lines.map((line) => line.price),
  )
  const from = Math.ceil(view.range.from) + 2
  const to = Math.min(bars.length - 2, Math.floor(view.range.to) - 2)
  const periods = [...new Set(lines.map((line) => line.from))].flatMap((first) => {
    const own = lines.map((line, k) => ({ line, y: view.ys[k] })).filter(({ line }) => line.from === first)
    const pick = (name: string) => own.find(({ line }) => line.text?.startsWith(`${name} `))!
    const main = ['P', 'R1', 'S1'].map(pick)
    const a = Math.max(first + 1, from)
    const b = Math.min((own[0].line.to ?? bars.length - 1) - 1, to)
    const inView = main.every(({ y }) => y > 10 && y < view.height - 10)
    if (b - a < 8 || (start === undefined ? !inView : first !== start)) return []
    return [
      {
        start: first,
        span: b - a,
        indexes: [0, 1, 2, 3, 4].map((k) => a + Math.round(((b - a) * k) / 4)),
        P: main[0].line.price,
        R1: main[1].line.price,
        S1: main[2].line.price,
        all: own.map(({ line }) => line.price),
      },
    ]
  })
  expect(periods.length, '要有一段 P、R1、S1 都在画面里').toBeGreaterThan(0)
  return periods.sort((x, y) => y.span - x.span)[0]
}

/** price 那一行、indexes 每根右边的空隙里，有几个点是枢轴线的橙色（上下各看 2 像素，线是 1 像素宽）。 */
const hits = (page: Page, price: number, indexes: number[]) =>
  page.evaluate(
    ({ price, indexes, color }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const y = chart.priceToCoordinate(price)!
      return indexes.filter((index) => {
        const x = (chart.logicalToCoordinate(index)! + chart.logicalToCoordinate(index + 1)!) / 2
        const box = g.getImageData(Math.round(x * scale), Math.round((y - 2) * scale), 1, Math.round(5 * scale)).data
        for (let p = 0; p < box.length; p += 4)
          if (Math.max(...[0, 1, 2].map((c) => Math.abs(box[p + c] - color[c]))) < 40) return true
        return false
      }).length
    },
    { price, indexes, color: COLOR },
  )

test('indicator-pivot-points：P、R1、S1 画在价位上，换算法后挪到新价位', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    toolbar: true,
    settingsWindow: true,
    settings: { timeframe: 'M15' },
    layers: [{ id: 'pv', ref: 'pivots', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
    timeout: 20_000,
  })
  const traditional = await levels(page, {})
  for (const name of ['P', 'R1', 'S1'] as const)
    await expect
      .poll(() => hits(page, traditional[name], traditional.indexes), { message: name, timeout: 5_000 })
      .toBeGreaterThanOrEqual(4)

  // 在设置栏把算法换成 Camarilla（跟用户一样经图层设置改参数）。
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await page.locator('.kc-dock-object.is-menu').click()
  await page
    .getByRole('menu', { name: /设置对象/ })
    .getByRole('menuitemcheckbox', { name: '标准枢轴点' })
    .click()
  await page.locator('.kc-dock').getByRole('combobox', { name: '算法' }).click()
  await page.getByRole('option', { name: 'Camarilla' }).click()

  const camarilla = await levels(page, { type: 'camarilla' }, traditional.start)
  expect(camarilla.P).toBeCloseTo(traditional.P, 6)
  for (const name of ['R1', 'S1'] as const) {
    const moved = await page.evaluate(
      ({ a, b }) =>
        Math.abs(
          window.panelHarness.chart()!.priceToCoordinate(a)! - window.panelHarness.chart()!.priceToCoordinate(b)!,
        ),
      { a: traditional[name], b: camarilla[name] },
    )
    expect(moved, `${name} 换算法后要挪开`).toBeGreaterThan(8)
    await expect
      .poll(() => hits(page, camarilla[name], camarilla.indexes), { message: `新的 ${name}`, timeout: 5_000 })
      .toBeGreaterThanOrEqual(4)
    // 旧价位碰巧跟 Camarilla 别的级别挨着（4 像素内）时那行本来就有线，不看。
    const nearest = await page.evaluate(
      ({ old, all }) => {
        const chart = window.panelHarness.chart()!
        const y = chart.priceToCoordinate(old)!
        return Math.min(...all.map((price) => Math.abs(chart.priceToCoordinate(price)! - y)))
      },
      { old: traditional[name], all: camarilla.all },
    )
    if (nearest > 4)
      expect(await hits(page, traditional[name], camarilla.indexes), `旧的 ${name} 那行不再有线`).toBeLessThanOrEqual(1)
  }
})
