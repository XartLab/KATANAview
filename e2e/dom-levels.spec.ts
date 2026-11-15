// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 市场深度的价位标记（#741）：同品种、还在生效的价格告警在价格列那一档画一条告警色的细线和「告警」，读屏摘要里写「价位：告警 价」。
// 看用户看到的：建告警之前价格列里没有告警色的像素，建了之后有；摘要里有那条告警的价。

/**
 * 价格列（按列头的左右边）里接近告警色的像素个数。画布交给了画家（transferControlToOffscreen），读不回来：
 * 照 dom-combined-changes.spec.ts，截 .kc-dom-rows 的图（CSS 像素，和列头坐标对齐），在页面里解出像素来数。
 */
async function alertPixels(page: Page): Promise<number> {
  const rows = page.locator('.kc-dom-rows')
  const data = (await rows.screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(async (png) => {
    const box = document.querySelector<HTMLElement>('.kc-dom-rows')!.getBoundingClientRect()
    const head = document.querySelector<HTMLElement>('.kc-dom-col.is-price')!.getBoundingClientRect()
    const hex = getComputedStyle(document.querySelector('.kc-dom-rows')!).getPropertyValue('--signal-amber').trim()
    const target = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const g = canvas.getContext('2d')!
    g.drawImage(bitmap, 0, 0)
    const from = Math.max(0, Math.round(head.left - box.left))
    const width = Math.min(bitmap.width - from, Math.round(head.width))
    const pixels = g.getImageData(from, 0, width, bitmap.height).data
    let count = 0
    for (let at = 0; at < pixels.length; at += 4)
      if (target.every((value, index) => Math.abs(pixels[at + index]! - value) < 40)) count++
    return count
  }, data)
}

test('dom-levels：同品种的生效告警在价格列画标记，读屏摘要写「告警」与价', async ({ page }) => {
  await openPanel(page, { kind: 'dom', width: 600, height: 420 })
  const rows = page.locator('.kc-dom-rows')
  await expect(rows).toHaveAccessibleDescription(/买一 [\d,.]+，量/, { timeout: 10_000 })
  const description = (await rows.getAttribute('aria-describedby'))!.split(' ').at(-1)!
  const summary = await page.locator(`[id="${description}"]`).textContent()
  const bid = /买一 ([\d,.]+)，量/.exec(summary ?? '')![1]!
  const price = Number(bid.replace(/,/g, ''))
  await expect.poll(() => alertPixels(page)).toBe(0)

  const created = await page.evaluate(
    ([symbol, at]) => window.panelHarness.alert({ type: 'create', symbol, condition: 'above', price: at }),
    [SIM1, price] as const,
  )
  expect(created.ok).toBe(true)
  await expect(rows).toHaveAccessibleDescription(new RegExp(`价位：告警 ${bid.replace(/[.]/g, '\\.')}`))
  await expect.poll(() => alertPixels(page), { timeout: 5_000 }).toBeGreaterThan(20)
})

test('dom-levels：别的品种的告警、已停的告警不画也不写', async ({ page }) => {
  await openPanel(page, { kind: 'dom', width: 600, height: 420 })
  const rows = page.locator('.kc-dom-rows')
  await expect(rows).toHaveAccessibleDescription(/买一 [\d,.]+，量/, { timeout: 10_000 })
  await page.evaluate((symbol) => {
    window.panelHarness.alert({ type: 'create', symbol: 'SIM2USDT-PERP.SIM', condition: 'above', price: 1 })
    const own = window.panelHarness.alert({ type: 'create', symbol, condition: 'above', price: 1 })
    if (own.ok && own.id) window.panelHarness.alert({ type: 'stop', id: own.id })
  }, SIM1)
  // 两条告警都建好了（一条别的品种、一条本品种已停）：这时摘要里没有价位、价格列里没有告警色
  await expect.poll(() => page.evaluate(() => window.panelHarness.alerts().alerts.length)).toBe(2)
  await expect(rows).toHaveAccessibleDescription(/现价/)
  await expect(rows).not.toHaveAccessibleDescription(/价位：/)
  await expect.poll(() => alertPixels(page)).toBe(0)
})
