// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test'
import { openPanel, SIM1, SIM3 } from './support'

// 同一条本机测试车道给行情；只让下一次按价位汇总回协议错误，逐笔等其它请求照常通过。
const NOW = Date.UTC(2026, 9, 13, 3)

/** 画布交给了 OffscreenCanvas，复制屏幕上的行再数实际墨色像素，不把 DOM 上的状态文字当作成功绘制。 */
const rowInk = (canvas: Locator, color: string) =>
  canvas.evaluate((node: HTMLCanvasElement, color) => {
    const copy = document.createElement('canvas')
    copy.width = node.width
    copy.height = node.height
    const g = copy.getContext('2d', { willReadFrequently: true })!
    g.drawImage(node, 0, 0)
    // 第一栏是价格，原本用 ink-100，冻结后用 ink-400；不数滚动位置条。
    const pixels = g.getImageData(0, 0, Math.floor(copy.width / 6), Math.min(copy.height, 60)).data
    g.fillStyle = getComputedStyle(node).getPropertyValue(color).trim()
    g.fillRect(0, 0, 1, 1)
    const target = g.getImageData(0, 0, 1, 1).data
    let matches = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 128 && [0, 1, 2].every((c) => Math.abs(target[c] - pixels[i + c]) <= 8)) matches++
    }
    return matches
  }, color)

for (const [market, symbol, other] of [
  ['Crypto', SIM1, SIM3],
  ['A 股', '605990.XSHG', '004998.XSHE'],
] as const) {
  test(`all-prices-refresh-error · ${market}`, async ({ page }, info) => {
    test.setTimeout(120_000)
    let fail = false
    let requests = 0
    await page.routeWebSocket(/./, (socket) => {
      const server = socket.connectToServer()
      socket.onMessage((message) => {
        if (typeof message === 'string' && message.includes('"volumeAtPrice.get"')) {
          requests++
          if (fail) {
            const { id } = JSON.parse(message)
            return socket.send(JSON.stringify({ type: 'error', id, code: 'source_error', message: '模拟源暂不可用' }))
          }
        }
        server.send(message)
      })
    })
    await openPanel(page, { kind: 'allPrices', symbol, time: NOW, settings: { grouping: 1 }, toolbar: true })
    const status = page.locator('.kc-canvas-table-status')
    const canvas = page.locator('.kc-canvas-table-canvas')
    await expect(status).toContainText('10-13 00:00')
    await expect(status).toContainText(/[1-9]\d* 档/, { timeout: 60_000 })
    await expect.poll(() => rowInk(canvas, '--ink-100')).toBeGreaterThan(0)
    await canvas.evaluate((node) => {
      node.dataset.firstCanvas = 'true'
    })
    const before = requests

    fail = true
    await page.getByRole('button', { name: '时段：今天' }).click()
    await page.getByRole('menuitemcheckbox', { name: '昨天', exact: true }).click()
    await expect(status).toContainText('汇总失败')
    await expect(status).toContainText('上次结果')
    await expect(status).toContainText('10-13 00:00')
    await expect(status).toContainText('10-13 03:00')
    await expect(status).not.toContainText('10-12')
    expect(requests).toBe(before + 1)
    await expect.poll(() => rowInk(canvas, '--ink-400')).toBeGreaterThan(0)
    await expect(canvas).toHaveAttribute('data-first-canvas', 'true')
    await expect
      .poll(() =>
        status.evaluate((el) => {
          const probe = document.createElement('span')
          probe.style.color = 'var(--signal-amber)'
          el.append(probe)
          const matches = getComputedStyle(el).color === getComputedStyle(probe).color
          probe.remove()
          return matches
        }),
      )
      .toBe(true)
    await canvas.click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: '导出 CSV…' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await info.attach('旧汇总仍在', { body: await page.screenshot(), contentType: 'image/png' })

    // 连续失败也保留一次成功结果，重试时不会重建画布。
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect.poll(() => requests).toBe(before + 2)
    await expect(status).toContainText('汇总失败')
    await expect.poll(() => rowInk(canvas, '--ink-400')).toBeGreaterThan(0)
    await expect(canvas).toHaveAttribute('data-first-canvas', 'true')

    fail = false
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(status).toContainText('10-12 00:00', { timeout: 60_000 })
    await expect(status).toContainText(/[1-9]\d* 档/, { timeout: 60_000 })
    await expect(status).not.toContainText('上次结果')
    await expect.poll(() => rowInk(canvas, '--ink-100')).toBeGreaterThan(0)
    await expect(canvas).toHaveAttribute('data-first-canvas', 'true')
    expect(requests).toBe(before + 3)
    await canvas.click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: '导出 CSV…' })).toBeEnabled()
    await page.keyboard.press('Escape')
    await info.attach('恢复后新日期与新汇总', { body: await page.screenshot(), contentType: 'image/png' })

    // 换品种以后第一次失败，不能拿上一只的行来凑。
    fail = true
    await page.evaluate((symbol) => window.panelHarness.panelSymbol(symbol), other)
    await expect(page.getByText('没取到汇总', { exact: true })).toBeVisible()
    await expect(status).not.toContainText('上次结果')
    await expect.poll(() => rowInk(canvas, '--ink-400')).toBe(0)
    await expect(canvas).not.toHaveAttribute('data-first-canvas', 'true')
  })
}
