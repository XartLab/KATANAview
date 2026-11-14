// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { stable, waitFrames } from './settle'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 行情不再重渲染整个图表面板（#1417）：每笔行情只更新图例读数，ChartBody 的渲染次数不随行情笔数增长。
// 数法：页面加载前装一个 React DevTools 的钩子，每次提交扫一遍 fiber 树，数 ChartBody 这一轮真的渲染了几次（PerformedWork）。

declare global {
  interface Window {
    chartBodyRenders: number
  }
}

async function countChartBodyRenders(page: Page) {
  await page.addInitScript(() => {
    window.chartBodyRenders = 0
    const PerformedWork = 1
    type Fiber = {
      type?: { name?: string } | null
      flags: number
      child: Fiber | null
      sibling: Fiber | null
    }
    const walk = (fiber: Fiber | null) => {
      for (let node = fiber; node; node = node.sibling) {
        if (node.type?.name === 'ChartBody' && node.flags & PerformedWork) window.chartBodyRenders += 1
        walk(node.child)
      }
    }
    Object.assign(window, {
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        renderers: new Map(),
        inject: () => 1,
        checkDCE: () => {},
        onScheduleFiberRoot: () => {},
        onCommitFiberUnmount: () => {},
        onPostCommitFiberRoot: () => {},
        onCommitFiberRoot: (_id: number, root: { current: Fiber }) => walk(root.current),
      },
    })
  })
}

test('行情一笔一笔进来，图例读数跟着变，ChartBody 不跟着重渲染', async ({ page }) => {
  await countChartBodyRenders(page)
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 900, height: 520, settings: { showVolume: true } })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  const legend = () => page.locator('.kc-legend:not(.is-pane)').first().innerText()
  const before = await legend()
  const trades = () => page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().length)
  await expect.poll(() => page.evaluate(() => window.chartBodyRenders)).toBeGreaterThan(0)
  // 起手的渲染（数据到、尺寸排好）落定以后开始数。
  await stable(page, () => page.evaluate(() => window.chartBodyRenders), { every: 6 })
  const start = await page.evaluate(() => {
    window.chartBodyRenders = 0
    return window.chartBodyRenders
  })
  expect(start).toBe(0)
  // 5 秒行情：每 250 ms 拨一次服务和浏览器的时间，服务那头每次推一批逐笔。
  for (let step = 1; step <= 20; step += 1) {
    await setTime(page, FIXED_TIME + step * 250)
    await waitFrames(page, 4)
  }
  // 读数真的变了（用户看到的数字在动），链路没断。
  await expect.poll(legend).not.toBe(before)
  expect(await trades()).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.chartBodyRenders)).toBeLessThanOrEqual(2)
})
