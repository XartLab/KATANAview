// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 滚动条全应用 4px（用户 2026-11-11 定、11-12 再提「太粗了」）：样式在 src/styles/base.css。
// 原来只有看板写了，自选窄了出横向滚动条是浏览器原生的 15px。这里把自选压窄、压矮，两个方向都出滚动条，量滚动条占的宽高。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]

/** 页面里正在滚动的元素各自的滚动条宽（竖条）与高（横条），扣掉边框。 */
const scrollbars = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('*')].flatMap((el) => {
      const s = getComputedStyle(el)
      if (!/auto|scroll/.test(s.overflowX + s.overflowY)) return []
      const border = (side: string) => parseFloat(s.getPropertyValue(`border-${side}-width`)) || 0
      const out: number[] = []
      if (el.scrollHeight > el.clientHeight + 1)
        out.push(el.offsetWidth - el.clientWidth - border('left') - border('right'))
      if (el.scrollWidth > el.clientWidth + 1)
        out.push(el.offsetHeight - el.clientHeight - border('top') - border('bottom'))
      return out
    }),
  )

test('scrollbar: 自选压窄压矮后横竖两条滚动条都不超过 4px', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists, width: 220, height: 120 })
  await expect(page.locator('.kc-wl-row')).toHaveCount(4)
  const sizes = await scrollbars(page)
  // 两个方向都真出了滚动条，不然这条测试什么也没量。
  expect(sizes.length).toBeGreaterThanOrEqual(2)
  for (const size of sizes) expect(size).toBeLessThanOrEqual(4)
})
