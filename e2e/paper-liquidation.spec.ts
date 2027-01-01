// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { closeConnections, openConnections, openCryptoPaper } from './journeys/agent-kit'
import { connectSim, expect, openApp, openDefaultPerp, test, type OkxRig } from './journeys/okx'

// 模拟盘仓位的强平价与永续费率（#3255）：全仓小仓写「不会触发」，逐仓的强平价跟下单前的预估对得上，
// 窄栏里不截断；以前开的账户写明「按现货费率收」，点了才换成 OKX 永续两档。
// 强平价对不对（差不超过一跳）由 packages/execution/src/liquidation.test.ts 查，这里只查界面接上了。
// 到线强平（#3260）用假 OKX 推的价走：全仓、逐仓、断线期间越过各一遍，规则由 packages/execution/src/paper-liquidation.test.ts 查。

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
    await expect(row).toContainText('不会触发', { timeout: 30_000 })
    await expect(row).not.toContainText('接近强平')
  })

  await test.step('平掉，换逐仓再开：仓位表的强平价跟预估一致，写出距离和档位', async () => {
    await row.getByRole('button', { name: /^平仓/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: '平仓', exact: true }).click()
    await expect(row).toHaveCount(0)
    await ticket.locator('[data-slot="ticket-margin-mode"]').click()
    await page.getByRole('option', { name: /^逐仓/ }).click()
    await amount.fill('0.1')
    await expect(estimate).toContainText('%')
    const guess = numberIn(await estimate.locator('small').innerText())
    await ticket.getByRole('button', { name: '开多', exact: true }).click()
    // 预估写的是「离开仓价百分之几」，仓位行也按开仓价（保证金 × 20 ÷ 数量）算，下单后行情怎么走都不影响。
    // 一次读整行，等 0.1 份全部成交：分批成交时强平价会写「读取中」，分几次读会读到一半；机器忙时要等几秒。
    const awayFromEntry = async () => {
      const text = await row.innerText()
      const [qty, line, margin] = [/多\s+([\d.,]+)/, /([\d.,]+)\s+极近强平/, /([\d.,]+)\s+逐仓 20x/].map((cell) =>
        Number(cell.exec(text)?.[1]?.replaceAll(',', '')),
      )
      if (qty !== 0.1) return Infinity
      return Math.abs((1 - line! / ((margin! * 20) / qty!)) * 100 - guess)
    }
    // 预估的百分比四舍五入到 0.01，成交价比对手价至多差一两跳
    await expect.poll(awayFromEntry, { timeout: 30_000 }).toBeLessThan(0.02)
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
  const fees = page.locator('.kc-ot-fees')
  await expect(fees).toHaveText('永续费率：挂单 0.1% · 吃单 0.1%')
  const note = page.locator('[data-slot="old-paper-fees"]')
  await expect(note).toContainText('永续现在按现货费率收：0.1%')
  await note.getByRole('button', { name: '改成 OKX 永续费率：挂单 0.02%、吃单 0.05%' }).click()
  await expect(note).toHaveCount(0)
  await expect(fees).toHaveText('永续费率：挂单 0.02% · 吃单 0.05%')
})

/** 假 OKX 的 BTC 永续按给的价往前走：每 200 毫秒一笔逐笔和一个标记价，换价马上推一次。 */
function driveBtc(fake: OkxRig['fake'], start: number) {
  let price = start
  let id = 5_000_000
  const push = () => {
    const ts = String(Date.now())
    const instId = 'BTC-USDT-SWAP'
    fake.push('mark-price', instId, { data: [{ instId, markPx: String(price), ts }] })
    fake.push('trades', instId, {
      data: [{ instId, tradeId: String(++id), px: String(price), sz: '100', side: 'buy', ts }],
    })
  }
  const timer = setInterval(push, 200)
  return {
    to(next: number) {
      price = next
      push()
    },
    stop: () => clearInterval(timer),
  }
}

test('到了强平线：全仓、逐仓、断线期间越过都真的强平，各处写「强平」', async ({ page, rig }) => {
  test.setTimeout(180_000)
  const btc = driveBtc(rig.fake, 60_000)
  const ticket = page.locator('.kc-paper-ticket')
  const amount = ticket.getByRole('textbox', { name: '按数量', exact: true })
  const account = page.getByRole('region', { name: /^账户（窗格/ })
  const position = account.locator('[role="row"]').filter({ hasText: 'BTCUSDT' }).filter({ hasText: '20x' })
  const toast = page.locator('.kc-toast').filter({ hasText: '模拟盘强平' })
  const openLong = async (qty: string) => {
    await account.getByRole('tab', { name: /^仓位/ }).click()
    await ticket.getByRole('tab', { name: '市价', exact: true }).click()
    await amount.fill(qty)
    await ticket.getByRole('button', { name: '开多', exact: true }).click()
    await expect(position).toHaveCount(1)
  }
  const liquidated = async (qty: string) => {
    // 刚订上、刚重连的 5 秒里不判
    await expect(toast).toHaveCount(1, { timeout: 20_000 })
    await expect(toast).toContainText(`BTCUSDT.P 多 ${qty}`)
    await expect(position).toHaveCount(0)
  }
  try {
    await openApp(page, '/', { firstScreen: true })
    await openDefaultPerp(page)
    const paper = await openConnections(page, '连接')
    await openCryptoPaper(paper, '1000')
    await closeConnections(page)

    await test.step('逐仓：只亏这一份保证金，账户里剩下的钱还在', async () => {
      await ticket.locator('[data-slot="ticket-margin-mode"]').click()
      await page.getByRole('option', { name: /^逐仓/ }).click()
      await openLong('0.01')
      await expect(position).toContainText('逐仓')
      btc.to(56_000)
      await liquidated('0.01')
      await toast.getByRole('button', { name: '关掉这条提示' }).click()
    })

    await test.step('断线期间越过：断着不平，下单面板的平仓页能提交；恢复后按第一笔行情强平并写明', async () => {
      btc.to(60_000)
      await openLong('0.01')
      rig.fake.refuseConnections(1000)
      rig.fake.dropSockets()
      btc.to(56_000)
      await expect(account).toContainText('行情断了')
      await ticket.locator('[data-slot="ticket-action"] button').filter({ hasText: '平仓' }).click()
      await expect(ticket.locator('[data-slot="ticket-close-later"]')).toContainText('恢复后按第一笔行情成交')
      await expect(ticket.getByRole('button', { name: '平多 · 恢复后成交', exact: true })).toBeEnabled()
      await expect(position).toHaveCount(1)
      await expect(toast).toHaveCount(0)
      rig.fake.refuseConnections(0)
      await liquidated('0.01')
      await expect(toast).toContainText('断线期间越过')
      await toast.getByRole('button', { name: '关掉这条提示' }).click()
    })

    await test.step('断线时在平仓页交的市价单：恢复后按第一笔行情成交，不算强平', async () => {
      btc.to(60_000)
      await ticket.locator('[data-slot="ticket-action"] button').filter({ hasText: '开仓' }).click()
      await openLong('0.01')
      rig.fake.refuseConnections(1000)
      rig.fake.dropSockets()
      await ticket.locator('[data-slot="ticket-action"] button').filter({ hasText: '平仓' }).click()
      // 平仓页的数量跟开仓页分开记（KatanaUI），要单独填；空着点不下单，要说清楚，不留上一笔的回执
      await ticket.getByRole('button', { name: '平多 · 恢复后成交', exact: true }).click()
      await expect(ticket).toContainText('没有下单：先填数量')
      await expect(ticket).not.toContainText('已提交')
      await amount.fill('0.01')
      await ticket.getByRole('button', { name: '平多 · 恢复后成交', exact: true }).click()
      await expect(ticket).toContainText('已提交：卖 0.01')
      await expect(position).toHaveCount(1)
      rig.fake.refuseConnections(0)
      await expect(position).toHaveCount(0)
      await expect(toast).toHaveCount(0)
    })

    await test.step('全仓：跌过强平线就平掉，提示只有一条，成交写强平和强平费', async () => {
      btc.to(60_000)
      await ticket.locator('[data-slot="ticket-action"] button').filter({ hasText: '开仓' }).click()
      await ticket.locator('[data-slot="ticket-margin-mode"]').click()
      await page.getByRole('option', { name: /^全仓/ }).click()
      await openLong('0.28')
      btc.to(56_750)
      await liquidated('0.28')
      await account.getByRole('tab', { name: /^成交/ }).click()
      const fill = account.locator('[role="row"]').filter({ hasText: '强平' })
      await expect(fill).toHaveCount(3)
      // 窄窗收起「成交价依据」以后，方向那一格仍写强平
      await page.setViewportSize({ width: 460, height: 900 })
      await page.getByRole('button', { name: '账户', exact: true }).first().click()
      await expect(fill).toHaveCount(3)
      await expect.poll(() => clipped(fill.first())).toEqual([])
      await page.setViewportSize({ width: 1600, height: 1200 })
      await expect(account.locator('[title*="强平费"]').first()).toBeAttached()
      await toast.getByRole('button', { name: '关掉这条提示' }).click()
    })
  } finally {
    btc.stop()
  }
})
