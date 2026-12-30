// SPDX-License-Identifier: AGPL-3.0-only
import { addPanel, chart, chartBar, expect, openAndConnect, test } from './journeys/app'

// A 股在图上打字（周一开盘要用）：敲代码就能换票。整个应用连测试车道的模拟 A 股（004998 模拟深主板，深主板 0 开头 6 位）。
// 1. 0 开头、第 5 位数字、超过 1440 的数字不是周期：无缝转成品种搜索，已敲的字原样带过去，不丢后面的键；
// 2. 回车选中后弹层关、焦点回到图上，图例写「名字 代码」；
// 3. 悬停的快速换品种浮层：选中、Esc 之后不被停着的鼠标重开。
// 参考：同花顺键盘精灵（敲代码、回车进个股）、TradingView（数字开 Change Interval，最大 1440 分钟）。

const NAME = '模拟深主板'

/** 同一个任务里把这些键连着交给图（keydown，Shift+X 写成 'Shift+X'）：期间 React 没有机会渲染，搜索框一定还没挂上来。 */
const burst = (page: import('@playwright/test').Page, keys: string[]) =>
  page.evaluate((list) => {
    const target = document.activeElement ?? document.body
    for (const spec of list) {
      const shift = spec.startsWith('Shift+')
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: shift ? spec.slice(6) : spec,
          shiftKey: shift,
          bubbles: true,
          cancelable: true,
        }),
      )
    }
  }, keys)

test('在图上敲 6 位代码：转成品种搜索，回车换过去，弹层关了，焦点在图上，图例有名字', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = chart(page)
  const plotArea = panel.locator('.kc-chart-plot')
  await plotArea.click()
  // 一口气敲 6 位（0 开头）：第一个键就转搜索，后面的键一个不丢，不出现「改周期」。
  await page.keyboard.type('004998')
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await expect(search.getByRole('textbox', { name: '搜索品种' })).toHaveValue('004998')
  await expect(page.getByRole('dialog', { name: '改周期' })).toHaveCount(0)
  await expect(search.getByRole('row', { name: new RegExp(NAME) }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(search).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: /^品种：004998/ })).toBeVisible()
  await expect(panel.locator('.kc-legend-row.is-symbol')).toContainText(`${NAME} 004998`)
  await expect(plotArea).toBeFocused()
})

test('第 5 位数字、超过 1440 的数转成品种搜索；1 到 4 位照旧改周期', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = chart(page)
  const plotArea = panel.locator('.kc-chart-plot')
  const interval = page.getByRole('dialog', { name: '改周期' })
  const search = page.getByRole('dialog', { name: '品种搜索' })
  const box = search.getByRole('textbox', { name: '搜索品种' })

  await plotArea.click()
  await page.keyboard.type('1440')
  await expect(interval.getByRole('textbox', { name: '周期' })).toHaveValue('1440')
  await expect(search).toHaveCount(0)
  // 敲到第 5 位：框里的字原样带去搜索。
  await page.keyboard.type('1')
  await expect(box).toHaveValue('14401')
  await expect(interval).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)

  await plotArea.click()
  await page.keyboard.type('1441')
  await expect(box).toHaveValue('1441')
  await expect(interval).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  await expect(plotArea).toBeFocused()
})

test('悬停的快速换品种浮层：回车选中后关掉，Esc 也关，鼠标停着不重开', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = chart(page)
  const block = chartBar(page).getByRole('button', { name: /^品种：/ })
  const quick = page.getByRole('dialog', { name: '快速换品种' })

  await block.hover()
  await expect(quick).toBeVisible()
  await quick.getByRole('textbox', { name: '更换代码' }).fill('004998')
  await page.keyboard.press('Enter')
  await expect(chartBar(page).getByRole('button', { name: /^品种：004998/ })).toBeVisible()
  await expect(quick).toHaveCount(0)
  // 鼠标一直停在品种块上：过一会儿浮层仍然不在。
  // browser-practice-allow fixed-wait: 要确认过一会儿浮层仍然没有回来，只能等过这段时间
  await page.waitForTimeout(600)
  await expect(quick).toHaveCount(0)
  await expect(panel.locator('.kc-chart-plot')).toBeFocused()

  // Esc：鼠标动一下重新悬停打开，按 Esc 关，停着不重开。
  await page.mouse.move(0, 0)
  await block.hover()
  await expect(quick).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(quick).toHaveCount(0)
  // browser-practice-allow fixed-wait: 要确认过一会儿浮层仍然没有回来，只能等过这段时间
  await page.waitForTimeout(600)
  await expect(quick).toHaveCount(0)

  // 点开完整搜索再 Esc：同样不留下悬停浮层。
  await block.click()
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await expect(search).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  // browser-practice-allow fixed-wait: 要确认过一会儿浮层仍然没有回来，只能等过这段时间
  await page.waitForTimeout(600)
  await expect(quick).toHaveCount(0)
})

test('A 股品种上的下单面板：有「去打板」，点了打开打板面板', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const plotArea = chart(page).locator('.kc-chart-plot')
  await plotArea.click()
  await page.keyboard.type('004998')
  await page.keyboard.press('Enter')
  await expect(chartBar(page).getByRole('button', { name: /^品种：004998/ })).toBeVisible()
  await addPanel(page, '下单面板')
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  await expect(ticket.getByRole('heading', { name: 'A 股暂不支持手动交易' })).toBeVisible()
  await expect(ticket).toContainText('打板面板按选票规则出草稿单')
  await ticket.getByRole('button', { name: '去打板' }).click()
  await expect(page.getByRole('tab', { name: /^打板/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: /^打板/ })).toContainText('选票规则')
})

test('快敲：代码和回车一口气敲完，搜索框还没拿到焦点的键都攒着，回车等结果出来再选中', async ({
  page,
  lane: _lane,
}) => {
  await openAndConnect(page)
  const panel = chart(page)
  const plotArea = panel.locator('.kc-chart-plot')
  await plotArea.click()
  // 同一个任务里 6 个数字加回车：Enter 到的时候搜索框一定还没挂上来。
  await burst(page, ['0', '0', '4', '9', '9', '8', 'Enter'])
  await expect(page.getByRole('dialog', { name: '品种搜索' })).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: /^品种：004998/ })).toBeVisible()
  await expect(panel.locator('.kc-legend-row.is-symbol')).toContainText(`${NAME} 004998`)
})

test('快敲：夹着 Shift+B 不当字、也不下单；Esc 清空并关掉，后面的键不落到图上', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = chart(page)
  const plotArea = panel.locator('.kc-chart-plot')
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await plotArea.click()
  await burst(page, ['0', '0', '4', 'Shift+B', '9', '9', '8'])
  await expect(search.getByRole('textbox', { name: '搜索品种' })).toHaveValue('004998')
  await expect(page.getByRole('dialog', { name: '改周期' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)

  // 04 马上 Esc：关掉，不留 04；Esc 之后敲的 7、5 不丢，是新的一轮（1 到 4 位照旧改周期）。
  await plotArea.click()
  await burst(page, ['0', '4', 'Escape', '7', '5'])
  await expect(search).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '改周期' }).getByRole('textbox', { name: '周期' })).toHaveValue('75')
})
