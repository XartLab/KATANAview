// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { closeConnections, openConnections, openCryptoPaper } from './journeys/agent-kit'
import { connectSim, expect, openApp, test } from './journeys/okx'

// 模拟盘仓位的强平价与永续费率（#3255）：全仓小仓写「不会触发」，逐仓的强平价跟下单前的预估对得上，
// 窄栏里不截断；以前开的账户写明「按现货费率收」，点了才换成 OKX 永续两档。
// 强平价对不对（差不超过一跳）由 packages/execution/src/liquidation.test.ts 查，这里只查界面接上了。

const numberIn = (text: string) => Number(/\d[\d,]*(?:\.\d+)?/.exec(text)![0].replaceAll(',', ''))

/** 有字的格子没有被截断：内容不比格子宽。 */
const clipped = (scope: Locator) =>
  scope
    .locator('[role="cell"]')
    .evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((c) => c.textContent))

test('仓位表写出强平价：全仓小仓不会触发，逐仓跟预估一致，窄栏不截断', async ({ page, rig: _rig }) => {
  test.setTimeout(120_000)
  await openApp(page, '/', { firstScreen: true })
  await connectSim(page)
  await openCryptoPaper(await openConnections(page, '连接'))
  await closeConnections(page)
  await page.getByRole('tab', { name: '下单', exact: true }).click()
  const ticket = page.locator('.kc-paper-ticket')
  const estimate = ticket.locator('.kc-ot-liq dd').first()
  const amount = ticket.getByRole('textbox', { name: '按数量', exact: true })
  const account = page.getByRole('region', { name: /^账户（窗格/ })
  const row = account.locator('[role="row"]').filter({ hasText: 'SIM1USDT' })

  await test.step('全仓、权益 100 万，开 0.01：预估和仓位表都写不会触发', async () => {
    await ticket.getByRole('tab', { name: '市价', exact: true }).click()
    await amount.fill('0.01')
    await expect(estimate).toContainText('不会触发')
    await expect(ticket).toContainText('永续费率：挂单 0.02% · 吃单 0.05%')
    await ticket.getByRole('button', { name: '开多', exact: true }).click()
    await expect(row).toContainText('不会触发')
    await expect(row).not.toContainText('接近强平')
  })

  await test.step('平掉，换逐仓再开：仓位表的强平价跟预估一致，写出距离和档位', async () => {
    await row.getByRole('button', { name: /^平仓/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: '平仓', exact: true }).click()
    await expect(row).toHaveCount(0)
    await ticket.locator('[data-slot="ticket-margin-mode"]').click()
    await page.getByRole('option', { name: /^逐仓/ }).click()
    await amount.fill('1')
    await expect(estimate).toContainText('%')
    const before = numberIn(await estimate.innerText())
    await ticket.getByRole('button', { name: '开多', exact: true }).click()
    const price = row.locator('[data-slot="position-liquidation"]').first()
    await expect(price).toHaveText(/^\d/)
    // 预估到成交之间模拟行情还在走，放宽到 1%
    expect(Math.abs(numberIn(await price.innerText()) / before - 1)).toBeLessThan(0.01)
    await expect(row).toContainText(/极近强平\s*\d+\.\d+% · /)
    await expect(row).toContainText('逐仓 20x')
  })

  await test.step('460 宽：强平价和距离仍在，没有截断', async () => {
    await page.setViewportSize({ width: 460, height: 900 })
    await page.getByRole('button', { name: '账户', exact: true }).first().click()
    await expect(row).toContainText('强平距离')
    await expect(row).toContainText(/极近强平\s*\d+\.\d+% · /)
    await expect.poll(() => clipped(row)).toEqual([])
    // 底栏的时钟整个露在设置钮左边
    const clock = (await page.locator('.kc-desk-time time').boundingBox())!
    const settings = (await page.getByRole('button', { name: '交易栏设置' }).boundingBox())!
    expect(clock.x + clock.width).toBeLessThanOrEqual(settings.x)
  })
})

/** 旧版本开的账户只有一个佣金率、没有分档：直接按那个样子向服务开一个（现在的界面开不出来）。 */
const openOldAccount = (page: Page, handoff: { url: string; token: string }) =>
  page.evaluate(async ({ url, token }) => {
    const reply = await fetch(`${url}/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
    const { ticket } = (await reply.json()) as { ticket: string }
    const socket = new WebSocket(`${url.replace(/^http/, 'ws')}/ws`, ['katana.v6', `ticket.${ticket}`])
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => {
        const input = { name: '老账户', market: 'crypto', initialCash: '10000', commissionRate: '0.001' }
        socket.send(
          JSON.stringify({ type: 'open', id: '1', op: 'account.paper.open', params: { cid: 'old-account', input } }),
        )
      }
      socket.onerror = () => reject(new Error('连不上服务'))
      socket.onmessage = (event) => {
        const frame = JSON.parse(String(event.data)) as { type: string; id?: string; message?: string }
        if (frame.id !== '1') return
        if (frame.type === 'error') reject(new Error(frame.message))
        if (frame.type === 'done') resolve()
      }
    })
    socket.close()
  }, handoff)

test('以前开的加密模拟盘：写明永续按现货费率收，点了才换成 OKX 永续费率', async ({ page, rig }) => {
  await openApp(page, '/', { firstScreen: true })
  await openOldAccount(page, rig.handoff)
  await connectSim(page)
  await closeConnections(page)
  await page.getByRole('tab', { name: '下单', exact: true }).click()
  const fees = page.locator('.kc-ot-fees')
  await expect(fees).toHaveText('永续费率：挂单 0.1% · 吃单 0.1%')
  const note = page.locator('[data-slot="old-paper-fees"]')
  await expect(note).toContainText('永续现在按现货费率收：0.1%')
  await note.getByRole('button', { name: '改成 OKX 永续费率：挂单 0.02%、吃单 0.05%' }).click()
  await expect(note).toHaveCount(0)
  await expect(fees).toHaveText('永续费率：挂单 0.02% · 吃单 0.05%')
})
