// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 联动可见（Precision Instrument §3「多面板联动」，#1934）：要明确告诉用户哪些视图共享同一个时间、品种或价格位置：
// 面板头显示联动组号块（link-*），共享的游标在组内所有面板同时出现、同色，不在组里的面板不出现。
// 测试台并排两张图（harness 与 harness2），同组 A、同品种；用真实的鼠标在第一张里移动，读第二张十字线层画布上的像素。
// 前两条是现在已经做到的（组内出现、别组不出现，同 chart-group-sync.spec.ts 的看法但读像素颜色）；
// 「共享游标与组色同色」现在没做到（十字线用图表自己的十字线颜色，不是组色），按 test.fail 记着，开了跟踪票（见 PR），
// 做到之后这条会「意外通过」而让 test.fail 变红，到时去掉 test.fail。

const A = 'harness'
const B = 'harness2'

async function openPair(page: Page, peerGroup: string | null) {
  await page.setViewportSize({ width: 900, height: 360 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    width: 420,
    height: 300,
    settings: { timeframe: 'M1' },
    peer: { settings: { timeframe: 'M5' }, group: peerGroup },
    sync: { crosshair: true, time: true },
  })
  await page.waitForFunction(
    ([a, b]) => [a, b].every((id) => (window.panelHarness.chart(id)?.mainSeries().bars().length ?? 0) > 40),
    [A, B],
    { timeout: 20_000 },
  )
  await page.evaluate(() => window.panelHarness.settle())
}

/** 在 A 里把鼠标移到从右数第 20 根的收盘价上。 */
async function hoverA(page: Page) {
  const at = await page.evaluate((id) => {
    const chart = window.panelHarness.chart(id)!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 20]!
    const overlay = chart.element.querySelectorAll('canvas')[1]!.getBoundingClientRect()
    return { x: overlay.left + chart.timeToCoordinate(bar.time)!, y: overlay.top + chart.priceToCoordinate(bar.close)! }
  }, A)
  await page.mouse.move(at.x, at.y)
  // 鼠标事件在下一帧才被处理：先等 A 自己的十字线画出来。
  await expect.poll(() => cursor(page, A).then((c) => c.pixels)).toBeGreaterThan(0)
  await page.evaluate(() => window.panelHarness.settle())
}

/** id 那张图十字线层（第二张画布）上不透明的像素数，和其中恰好是 match（rgb 字符串）的像素数。 */
const cursor = (page: Page, id: string, match = '') =>
  page.evaluate(
    ([id, match]) => {
      const canvas = window.panelHarness.chart(id)!.element.querySelectorAll('canvas')[1]!
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let matching = 0
      let pixels = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3]! < 200) continue
        pixels++
        if (`rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})` === match) matching++
      }
      return { pixels, matching }
    },
    [id, match] as const,
  )

/** 把 CSS 变量解析成 rgb(...) 字符串（经一个真的元素算出来，不自己解析）。 */
const resolved = (page: Page, token: string) =>
  page.evaluate((token) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${token})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)

test('同组：在一张图里移动游标，另一张图出现游标', async ({ page }) => {
  await openPair(page, 'A')
  expect((await cursor(page, B)).pixels).toBe(0)
  await hoverA(page)
  await expect.poll(() => cursor(page, B).then((c) => c.pixels)).toBeGreaterThan(100)
})

test('别组与不联动的图：不出现游标', async ({ page }) => {
  for (const group of ['B', null]) {
    await openPair(page, group)
    await hoverA(page)
    expect((await cursor(page, A)).pixels).toBeGreaterThan(100)
    expect((await cursor(page, B)).pixels).toBe(0)
  }
})

test('面板头的联动组号块：组 A 用 link-a 的颜色，组 B 用 link-b，两个颜色分得开', async ({ page }) => {
  const led = async (group: string) => {
    await openPanel(page, { kind: 'dom', symbol: SIM1, group, toolbar: true, width: 700, height: 300 })
    const block = page.locator('.kc-tool-group .k-led')
    await expect(block).toBeVisible()
    return block.evaluate((el) => getComputedStyle(el).backgroundColor)
  }
  const a = await led('A')
  const b = await led('B')
  expect(a).toBe(await resolved(page, '--link-a'))
  expect(b).toBe(await resolved(page, '--link-b'))
  expect(a).not.toBe(b)
})

// 现在没做到：共享的游标在另一张图上用的是图表自己的十字线颜色，不是联动组色（link-a）。
test.fail('同组另一张图上出现的游标与联动组的颜色相同', async ({ page }) => {
  await openPair(page, 'A')
  await hoverA(page)
  await expect.poll(() => cursor(page, B).then((c) => c.pixels)).toBeGreaterThan(100)
  expect((await cursor(page, B, await resolved(page, '--link-a'))).matching).toBeGreaterThan(50)
})
