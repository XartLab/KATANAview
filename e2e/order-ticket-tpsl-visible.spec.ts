// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test'
import { closeConnections, openConnections, openCryptoPaper } from './journeys/agent-kit'
import { connectSim, expect, openApp, test } from './journeys/okx'

// 下单面板在 1366×768、1600×900、1920×1080 默认布局下，市价打开「止盈止损」后两个价格框完整露出，
// 吸底按钮不盖住任何输入框，止损框中心点命中它自己（#3879）。

async function inspectInput(input: Locator, viewport: { width: number; height: number }) {
  return input.evaluate((el, vp) => {
    const rect = el.getBoundingClientRect()
    let left = rect.left
    let top = rect.top
    let right = rect.right
    let bottom = rect.bottom
    for (let node = el.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
      const clip = node.getBoundingClientRect()
      left = Math.max(left, clip.left)
      top = Math.max(top, clip.top)
      right = Math.min(right, clip.left + node.clientWidth)
      bottom = Math.min(bottom, clip.top + node.clientHeight)
    }
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const hit = document.elementFromPoint(cx, cy)
    return {
      inViewport: rect.top >= 0 && rect.bottom <= vp.height && rect.left >= 0 && rect.right <= vp.width,
      whole: rect.height > 0 && bottom - top >= rect.height - 1 && right - left >= rect.width - 1,
      hitSelf: hit === el,
      hitTag: hit ? `${hit.tagName}:${hit.getAttribute('data-slot') ?? ''}` : 'none',
    }
  }, viewport)
}

test('默认布局下 768/900/1080 窗口打开止盈止损后两个价格框完整露出且中心命中自己（#3879）', async ({
  page,
  rig: _rig,
}) => {
  test.setTimeout(120_000)
  await openApp(page, '/', { firstScreen: true })
  await connectSim(page)
  await openCryptoPaper(await openConnections(page, '连接'))
  await closeConnections(page)

  const ticket = page.locator('.kc-paper-ticket')
  await ticket.getByRole('tab', { name: '市价', exact: true }).click()
  const tpsl = ticket.getByRole('switch').first()
  await expect(tpsl).toBeVisible()
  await expect(tpsl).toHaveAttribute('aria-checked', 'false')
  await tpsl.click()
  await expect(tpsl).toHaveAttribute('aria-checked', 'true')

  const takeProfit = ticket.locator('input[data-slot="ticket-take-profit"]')
  const stopLoss = ticket.locator('input[data-slot="ticket-stop-loss"]')
  await expect(takeProfit).toBeVisible()
  await expect(stopLoss).toBeVisible()

  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1600, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    await test.step(`${viewport.width}×${viewport.height}`, async () => {
      await page.setViewportSize(viewport)
      await expect
        .poll(() => inspectInput(takeProfit, viewport))
        .toMatchObject({ inViewport: true, whole: true, hitSelf: true })
      await expect
        .poll(() => inspectInput(stopLoss, viewport))
        .toMatchObject({ inViewport: true, whole: true, hitSelf: true })
    })
  }
})
