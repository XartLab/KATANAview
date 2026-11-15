// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自选的分组标题行有底色，跟品种行分开（#1061）：截图看用户看到的——标题行的底比品种行亮，鼠标移上去再亮一档（悬停照普通行叠上去）。
// 底色取截图里出现最多的那个颜色（文字只占一小块）。

const lists = [
  {
    id: 'w-main',
    name: '主力',
    items: [
      { type: 'section', id: 's-tech', name: '科技', collapsed: false },
      { type: 'symbol', ref: 'SIM1USDT-PERP.SIM' },
      { type: 'symbol', ref: 'SIM2USDT-PERP.SIM' },
    ],
    sort: null,
  },
]

/** 这一块截图里出现最多的颜色，r + g + b（越大越亮）。 */
async function ground(page: Page, target: Locator): Promise<number> {
  const png = (await target.screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const g = canvas.getContext('2d')!
    g.drawImage(bitmap, 0, 0)
    const pixels = g.getImageData(0, 0, bitmap.width, bitmap.height).data
    const counts = new Map<number, number>()
    for (let at = 0; at < pixels.length; at += 4) {
      const key = (pixels[at]! << 16) | (pixels[at + 1]! << 8) | pixels[at + 2]!
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const [key] = [...counts].sort((a, b) => b[1] - a[1])[0]!
    return (key >> 16) + ((key >> 8) & 255) + (key & 255)
  }, png)
}

test('watchlist-section-band：分组标题行的底比品种行亮，悬停再亮一档', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists, height: 300 })
  const header = page.locator('.kc-wl-section[data-section="s-tech"]')
  const row = page.locator('.kc-wl-row').first()
  await expect(page.locator('.kc-wl-row')).toHaveCount(2)
  // 鼠标放在表外，标题行和品种行都不在悬停。
  await page.mouse.move(1, 1)
  const plainRow = await ground(page, row)
  await expect.poll(() => ground(page, header)).toBeGreaterThan(plainRow + 3)
  const still = await ground(page, header)
  // 悬停：叠上普通行的悬停底，比静止时再亮。
  await header.hover()
  await expect.poll(() => ground(page, header)).toBeGreaterThan(still + 3)
})
