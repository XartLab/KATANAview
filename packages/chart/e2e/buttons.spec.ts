// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open, waitFrames, span, stable } from './support'

// 图上的按钮（照 TradingView 的 Canvas › Buttons）：导航按钮（图下方居中：缩小、放大、向左滚、向右滚、重置）与窗格按钮
// （每个副图右上角：上移、下移、折叠、最大化）。显示方式总是 / 悬停 / 隐藏。在 1.75 倍（用户屏幕）跑。
// 断言用户看到的：算出来的透明度、真实点击后可见范围 / 窗格高度的变化、画布上副图线条的像素。
// 测试台默认不挂按钮（截图稳定），每个用例自己写明显示方式。

const NAV = '[aria-label="Chart navigation"]'
const pane = (id: string) => `[data-pane="${id}"]`

const logical = (page: Page) => page.evaluate(() => window.harness.chart!.visibleLogicalRange()!)
const panes = (page: Page) => page.evaluate(() => window.harness.chart!.panes().map((item) => ({ ...item })))
const plot = async (page: Page) => (await page.locator('canvas').nth(1).boundingBox())!

/** 挂上 RSI 与 MACD 两个副图。 */
async function withPanes(page: Page, options: Parameters<typeof open>[1] = {}) {
  await open(page, options)
  await page.evaluate(async () => {
    window.harness.chart!.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'macd', type: 'macd' },
    ])
    await window.harness.frames(3)
  })
}

/** 指针移到某个窗格里（靠近右边，离按钮组远一点也在格内）。 */
async function pointAt(page: Page, id: string) {
  const box = await plot(page)
  const target = (await panes(page)).find((item) => item.id === id)!
  await page.mouse.move(box.x + 300, box.y + target.top + target.height / 2)
}

/** 主层画布上某个颜色的像素在 [top, top + height)（CSS 像素）这一段里有多少个。 */
function pixelsOf(page: Page, color: string, top: number, height: number) {
  return page.evaluate(
    ({ color, top, height }) => {
      const canvas = document.querySelectorAll('canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const from = Math.round(top * scale)
      const rows = Math.round(height * scale)
      const data = canvas.getContext('2d')!.getImageData(0, from, canvas.width, rows).data
      const want = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
      let count = 0
      for (let at = 0; at < data.length; at += 4)
        if (want.every((value, k) => Math.abs(data[at + k] - value) < 10)) count++
      return count
    },
    { color, top, height },
  )
}

const readoutColor = (page: Page, id: string) =>
  page.evaluate((id) => window.harness.chart!.studyReadout(null).find((item) => item.id === id)!.values[0].color, id)

test.describe('导航按钮', () => {
  test('四键按住连续操作，松开停在原位，导航底透出图表', async ({ page }) => {
    await open(page, { buttons: { navigation: 'always' } })
    for (const name of ['Scroll left', 'Scroll right', 'Zoom in', 'Zoom out']) {
      const direction = name === 'Scroll left' || name === 'Zoom in' ? -1 : 1
      const read = async () => {
        const range = await logical(page)
        return direction * (name.startsWith('Zoom') ? range.to - range.from : range.to)
      }
      const start = await read()
      await page.getByRole('button', { name }).hover()
      await page.mouse.down()
      await expect.poll(read).toBeGreaterThan(start)
      const mid = await read()
      await expect.poll(read).toBeGreaterThan(mid)
      await page.mouse.up()
      const end = await read()
      await waitFrames(page, 12)
      expect(await read()).toBeCloseTo(end, 3)
    }
    await expect(page.locator(NAV)).toHaveCSS('background-color', /rgba\(.*0\.86\)/)
  })

  test('悬停导航不盖住图底的标记，也不使价格轴跳动', async ({ page }) => {
    await open(page, { buttons: { navigation: 'hover' } })
    // 两层带字的成交箭头各 30px，最外侧留 4px。用录制行情的最低价量实际空间。
    const height = 2 * 30 + 4
    await page.evaluate((below) => {
      document.getElementById('chart')!.style.right = '300px'
      window.harness.chart!.attachPrimitive({ autoscaleMargins: () => ({ above: 0, below }) })
    }, height)
    const nav = page.locator(NAV)
    const box = await plot(page)
    const read = () =>
      page.evaluate(() => {
        const chart = window.harness.chart!
        const { from, to } = chart.visibleTimeRange()!
        const visible = chart
          .mainSeries()
          .bars()
          .filter((bar) => bar.time >= from && bar.time <= to)
        return chart.priceToCoordinate(Math.min(...visible.map((bar) => bar.low)))!
      })
    await page.mouse.move(box.x + box.width + 100, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '0')
    const before = await stable(page, read)
    await page.mouse.move(box.x + 200, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '1')
    const after = await stable(page, read)
    expect(after).toBeCloseTo(before)
    const top = (await nav.boundingBox())!.y
    // 使用行盒边缘判断，4px 外间距吸收价格轴缓动的亚像素余差。
    expect(box.y + after + height - 4).toBeLessThan(top)
    await page.evaluate(() => window.harness.chart!.applyOptions({ buttons: { navigation: 'hidden' } }))
    await expect(nav).toHaveCount(0)
    await expect.poll(read).toBeGreaterThan(after)
  })

  test('悬停时指针在图上才出现，移开就收起；它在图下方居中，五个都点得到', async ({ page }) => {
    await open(page, { buttons: { navigation: 'hover' } })
    // 图缩到左边 500px，右边留出一块图外的地方给指针走开。
    await page.evaluate(async () => {
      document.getElementById('chart')!.style.right = '300px'
      await window.harness.frames(3)
    })
    const nav = page.locator(NAV)
    const box = await plot(page)
    // 先把指针放到图外（浏览器启动时指针默认在左上角，会落在图上）。
    await page.mouse.move(box.x + box.width + 100, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '0')
    await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0)
    await page.mouse.move(box.x + 200, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '1')
    await expect(page.getByRole('toolbar', { name: 'Chart navigation' }).getByRole('button')).toHaveCount(5)
    for (const name of ['Zoom out', 'Zoom in', 'Scroll left', 'Scroll right', 'Reset chart view']) {
      const size = (await page.getByRole('button', { name }).boundingBox())!
      expect(size.width).toBeGreaterThan(20)
      expect(size.height).toBeGreaterThan(20)
    }
    const frame = (await nav.boundingBox())!
    // 水平居中在绘图区（图宽减价格轴），在时间轴上方 12px 左右。
    expect(frame.y + frame.height).toBeLessThanOrEqual(box.y + box.height - 28)
    expect(frame.y + frame.height).toBeGreaterThan(box.y + box.height - 28 - 24)
    expect(Math.abs(frame.x + frame.width / 2 - (box.x + (box.width - 56) / 2))).toBeLessThan(20)
    await page.mouse.move(box.x + box.width + 100, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '0')
  })

  test('悬停时指针移到按钮组上它仍可见；点过按钮后指针离开图也淡出', async ({ page }) => {
    await open(page, { buttons: { navigation: 'hover' } })
    const nav = page.locator(NAV)
    const box = await plot(page)
    await page.mouse.move(box.x + 200, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '1')
    const frame = (await nav.boundingBox())!
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2, { steps: 5 })
    // browser-practice-allow fixed-wait: 证明指针走进按钮组的过程中它 400 ms 内没有收起（负向断言），没有「没发生」的状态可等
    await page.waitForTimeout(400)
    await expect(nav).toHaveCSS('opacity', '1')
    // 点过按钮（按钮因此拿到焦点）之后指针走开，照样淡出：鼠标点出来的焦点不算「人在图上」。
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await page.mouse.move(box.x + box.width + 100, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '0')
  })

  test('显示方式「总是」一直在，「隐藏」时不在 DOM 里', async ({ page }) => {
    await open(page, { buttons: { navigation: 'always' } })
    await expect(page.locator(NAV)).toHaveCSS('opacity', '1')
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible()
    await page.evaluate(() => window.harness.chart!.applyOptions({ buttons: { navigation: 'hidden' } }))
    await expect(page.locator(NAV)).toHaveCount(0)
    await page.evaluate(() => window.harness.chart!.applyOptions({ buttons: { navigation: 'hover' } }))
    await expect(page.locator(NAV)).toHaveCount(1)
  })

  test('放大缩小改可见范围，左右滚挪可见范围，重置回到默认', async ({ page }) => {
    await open(page, { buttons: { navigation: 'always' } })
    const start = await logical(page)
    const width = (range: { from: number; to: number }) => range.to - range.from
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(async () => width(await logical(page))).toBeLessThan(width(start) * 0.9)
    await page.getByRole('button', { name: 'Zoom out' }).click()
    await page.getByRole('button', { name: 'Zoom out' }).click()
    await expect.poll(async () => width(await logical(page))).toBeGreaterThan(width(start) * 1.1)
    await page.getByRole('button', { name: 'Reset chart view' }).click()
    const reset = await stable(page, () => logical(page))
    expect(reset.from).toBeCloseTo(start.from, 1)
    expect(reset.to).toBeCloseTo(start.to, 1)
    // 向左滚：看更早的（两边的序号都变小），滚的距离是可见宽度的四分之一；向右滚回来。
    await page.getByRole('button', { name: 'Scroll left' }).click()
    const left = await stable(page, () => logical(page))
    expect(left.to).toBeLessThan(start.to)
    expect(start.to - left.to).toBeCloseTo(width(start) * 0.25, 0)
    await page.getByRole('button', { name: 'Scroll right' }).click()
    const right = await stable(page, () => logical(page))
    expect(right.to).toBeCloseTo(start.to, 0)
  })
})

test.describe('窗格按钮', () => {
  test('悬停时指针在哪一格就显示哪一格的按钮；主图没有；移开收起', async ({ page }) => {
    await withPanes(page, { buttons: { pane: 'hover' } })
    await expect(page.locator(pane('main'))).toHaveCount(0)
    await expect(page.locator(pane('rsi'))).toHaveCSS('opacity', '0')
    await pointAt(page, 'rsi')
    await expect(page.locator(pane('rsi'))).toHaveCSS('opacity', '1')
    await expect(page.locator(pane('macd'))).toHaveCSS('opacity', '0')
    await pointAt(page, 'macd')
    await expect(page.locator(pane('macd'))).toHaveCSS('opacity', '1')
    await expect(page.locator(pane('rsi'))).toHaveCSS('opacity', '0')
    await pointAt(page, 'main')
    await expect(page.locator(pane('macd'))).toHaveCSS('opacity', '0')
    // 用户看到的：四个按钮在这一格的右上角、价格轴的左边、都在格内。
    await pointAt(page, 'rsi')
    const group = (await page.locator(pane('rsi')).boundingBox())!
    const box = await plot(page)
    const rsi = (await panes(page)).find((item) => item.id === 'rsi')!
    expect(group.y).toBeGreaterThanOrEqual(box.y + rsi.top)
    expect(group.y + group.height).toBeLessThanOrEqual(box.y + rsi.top + rsi.height)
    expect(group.x + group.width).toBeLessThan(box.x + box.width - 50)
    expect(group.x + group.width).toBeGreaterThan(box.x + box.width - 80)
    await expect(page.locator(pane('rsi')).getByRole('button')).toHaveCount(4)
  })

  test('显示方式「总是」每格都在，「隐藏」时不在 DOM 里', async ({ page }) => {
    await withPanes(page, { buttons: { pane: 'always' } })
    await expect(page.locator(pane('rsi'))).toHaveCSS('opacity', '1')
    await expect(page.locator(pane('macd'))).toHaveCSS('opacity', '1')
    await page.evaluate(() => window.harness.chart!.applyOptions({ buttons: { pane: 'hidden' } }))
    await expect(page.locator('[data-pane]')).toHaveCount(0)
  })

  test('上移 / 下移：副图换位，第一个不能再上移、最后一个不能再下移；告诉宿主换了谁', async ({ page }) => {
    await withPanes(page, { buttons: { pane: 'always' } })
    await page.evaluate(() => {
      const changes: unknown[] = []
      Object.assign(window, { changes })
      window.harness.chart!.subscribePaneChanges((change) => changes.push(change))
    })
    await expect(page.locator(pane('rsi')).getByRole('button', { name: 'Move pane up' })).toBeDisabled()
    await expect(page.locator(pane('macd')).getByRole('button', { name: 'Move pane down' })).toBeDisabled()
    const before = await panes(page)
    expect(before.map((item) => item.id)).toEqual(['main', 'rsi', 'macd'])
    await page.locator(pane('macd')).getByRole('button', { name: 'Move pane up' }).click()
    const after = await panes(page)
    expect(after.map((item) => item.id)).toEqual(['main', 'macd', 'rsi'])
    expect(after[1].top).toBeLessThan(after[2].top)
    // 按钮跟着各自的格走：现在 rsi 在最后，不能再下移。
    await expect(page.locator(pane('rsi')).getByRole('button', { name: 'Move pane down' })).toBeDisabled()
    await expect(page.locator(pane('macd')).getByRole('button', { name: 'Move pane up' })).toBeDisabled()
    await page.locator(pane('macd')).getByRole('button', { name: 'Move pane down' }).click()
    expect((await panes(page)).map((item) => item.id)).toEqual(['main', 'rsi', 'macd'])
    expect(await page.evaluate(() => (window as unknown as { changes: unknown[] }).changes)).toEqual([
      { type: 'move', id: 'macd', over: 'rsi' },
      { type: 'move', id: 'macd', over: 'rsi' },
    ])
  })

  test('折叠：这一格变成细条、线条不再画，别的格分走高度；展开回到原来的高度', async ({ page }) => {
    await withPanes(page, { buttons: { pane: 'always' } })
    const color = await readoutColor(page, 'rsi')
    const before = await panes(page)
    const rsi = before[1]
    expect(await pixelsOf(page, color, rsi.top, rsi.height)).toBeGreaterThan(20)
    await page.locator(pane('rsi')).getByRole('button', { name: 'Collapse pane' }).click()
    await expect.poll(async () => (await panes(page))[1].height).toBe(28)
    const folded = await panes(page)
    expect(folded[1].collapsed).toBe(true)
    expect(folded[0].height).toBeGreaterThan(before[0].height)
    expect(folded[2].height).toBeGreaterThan(before[2].height)
    await expect.poll(() => pixelsOf(page, color, folded[1].top, folded[1].height)).toBe(0)
    await page.locator(pane('rsi')).getByRole('button', { name: 'Expand pane' }).click()
    await expect
      .poll(async () => (await panes(page)).map((item) => item.height))
      .toEqual(before.map((item) => item.height))
    const restored = await panes(page)
    await expect.poll(() => pixelsOf(page, color, restored[1].top, restored[1].height)).toBeGreaterThan(20)
  })

  test('最大化：这一格占满，其余格（含主图）收成细条；还原后各格回到原来的高度', async ({ page }) => {
    await withPanes(page, { buttons: { pane: 'always' } })
    const before = await panes(page)
    await page.locator(pane('macd')).getByRole('button', { name: 'Maximize pane' }).click()
    await expect.poll(async () => (await panes(page)).map((item) => item.collapsed)).toEqual([true, true, false])
    const maximized = await stable(page, () => panes(page))
    expect(maximized[0].height).toBe(28)
    expect(maximized[1].height).toBe(28)
    expect(maximized[2].height).toBeGreaterThan(before[2].height * 2)
    expect(maximized[2].maximized).toBe(true)
    // 收起的格上，主图的 K 线不再画（主图的涨色像素没了）。
    const up = await page.evaluate(() => window.harness.chart!.options().colors.up)
    await expect.poll(() => pixelsOf(page, up, maximized[0].top, maximized[0].height)).toBe(0)
    await page.locator(pane('macd')).getByRole('button', { name: 'Restore pane' }).click()
    await expect
      .poll(async () => (await panes(page)).map((item) => item.height))
      .toEqual(before.map((item) => item.height))
    const restored = await panes(page)
    expect(restored.some((item) => item.collapsed)).toBe(false)
    await expect.poll(() => pixelsOf(page, up, restored[0].top, restored[0].height)).toBeGreaterThan(50)
  })

  test('最大化着时点别的格的「展开」：退出最大化并展开它，其余恢复；点最大化那格的折叠：退出并折叠它', async ({
    page,
  }) => {
    await withPanes(page, { buttons: { pane: 'always' } })
    const before = await panes(page)
    await page.locator(pane('macd')).getByRole('button', { name: 'Maximize pane' }).click()
    await page.locator(pane('rsi')).getByRole('button', { name: 'Expand pane' }).click()
    await expect
      .poll(async () => (await panes(page)).map((item) => item.height))
      .toEqual(before.map((item) => item.height))
    await page.locator(pane('macd')).getByRole('button', { name: 'Maximize pane' }).click()
    await page.locator(pane('macd')).getByRole('button', { name: 'Collapse pane' }).click()
    await expect.poll(async () => (await panes(page)).map((item) => item.collapsed)).toEqual([false, false, true])
    const folded = await panes(page)
    expect(folded[2].maximized).toBe(false)
  })

  test('细条两边的分隔线拖不动；展开的格之间的照拖', async ({ page }) => {
    await withPanes(page, { buttons: { pane: 'hidden' } })
    const box = await plot(page)
    const drag = async (index: number) => {
      const list = await panes(page)
      const y = box.y + list[index].top + list[index].height + 0.5
      await page.mouse.move(box.x + 200, y)
      await page.mouse.down()
      await page.mouse.move(box.x + 200, y + 30, { steps: 5 })
      await page.mouse.up()
      await waitFrames(page, 6)
    }
    const heights = async () => (await panes(page)).map((item) => item.height)
    const before = await heights()
    await drag(1)
    const moved = await heights()
    expect(moved[1]).toBeGreaterThan(before[1])
    await page.evaluate(() => window.harness.chart!.setPaneLayout({ collapsed: ['macd'], maximized: null }))
    await waitFrames(page, 6)
    const folded = await heights()
    await drag(1)
    expect(await heights()).toEqual(folded)
  })
})

test.describe('导航按钮：触屏与键盘焦点', () => {
  // 触屏没有悬停：手指碰到图就显示，抬起后留 3 秒再淡出；键盘焦点落在图上也显示（见 src/view/engagement.ts）。
  test.use({ hasTouch: true })

  test('触摸图表时显示，手指抬起后过几秒淡出；碰按钮能点', async ({ page }) => {
    await open(page, { buttons: { navigation: 'hover' } })
    const nav = page.locator(NAV)
    const box = await plot(page)
    await page.mouse.move(box.x + box.width + 100, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '0')
    await page.touchscreen.tap(box.x + 200, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '1')
    // 抬起后 1 秒还在（不是手指一抬就消失）。
    // browser-practice-allow fixed-wait: 证明抬手后过了 1 秒按钮组还没收起（负向断言，淡出的延时是 3 秒的定时器），没有状态可等
    await page.waitForTimeout(1000)
    await expect(nav).toHaveCSS('opacity', '1')
    const before = await logical(page)
    await page.getByRole('button', { name: 'Zoom in' }).tap()
    await expect.poll(async () => span(await logical(page))).toBeLessThan(span(before) * 0.9)
    await expect(nav).toHaveCSS('opacity', '0', { timeout: 6000 })
  })

  test('键盘焦点落在包着图的元素上时显示，焦点离开后淡出', async ({ page }) => {
    await open(page, { buttons: { navigation: 'hover' } })
    const nav = page.locator(NAV)
    const box = await plot(page)
    await page.mouse.move(box.x + box.width + 100, box.y + 100)
    await expect(nav).toHaveCSS('opacity', '0')
    await page.evaluate(() => {
      document.getElementById('chart')!.tabIndex = 0
    })
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('chart')
    await expect(nav).toHaveCSS('opacity', '1')
    // 再按 Tab 焦点进到按钮上（按钮显示时才进 Tab 顺序），仍显示。
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Zoom out')
    await expect(nav).toHaveCSS('opacity', '1')
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await expect(nav).toHaveCSS('opacity', '0')
  })
})
