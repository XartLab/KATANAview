// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 自带对话的写操作（#1915 第三刀）：模型调写工具，每次都过 0018 的 guard——改界面是试穿、动钱是待确认、没开权限是拒绝；
// 模型的输出只是建议，人接受才生效。夹具模型按「tool:<名字> args:<JSON 数组>」调工具（不连外网）。
// 断言用户看到的：试穿条与「待确认」入口、对话里模型转述的结果、接受 / 还原 / 拒绝之后工作区与订单里有没有。

const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
/** 夹具模型的身份：授权键 builtin:fixture/fixture-1。 */
const AGENT = 'fixture/fixture-1'

const input = (page: Page) => page.getByRole('textbox', { name: '给 Agent 的话' })

async function openChat(page: Page, levels: Parameters<Window['panelHarness']['agentGrant']>[1]) {
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, BUILTIN)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 520, height: 520, agentUi: true })
  await page.evaluate(([agent, grant]) => window.panelHarness.agentGrant(agent as string, grant as never), [
    AGENT,
    levels,
  ] as const)
}

/** Agent 工作区里现有几个图表（工作区起步自带一个，测的是增减）。 */
const charts = (page: Page) =>
  page.evaluate(() => window.panelHarness.agentWorkspace().filter((kind) => kind === 'chart').length)

async function say(page: Page, text: string) {
  await input(page).fill(text)
  await page.keyboard.press('Enter')
}

test('builtin-write-trial: 模型改面板 → 试穿；接受才存，还原就回原样', async ({ page }) => {
  await openChat(page, { panels: 'ask' })
  const bar = page.getByRole('region', { name: 'Agent 试穿' })
  await expect(bar).toBeHidden()
  const base = await charts(page)

  await say(page, 'tool:addPanel args:["chart"]')
  await expect(bar.getByRole('status')).toHaveText(`Agent ${AGENT} 改了 1 处，还没存进工作区`)
  // 模型把结果转述出来：它知道这是试穿、不是已生效
  await expect(page.locator('.kc-chat-text').last()).toContainText('试穿', { timeout: 10_000 })
  await expect(page.locator('.kc-chat-step.is-done')).toContainText('addPanel')
  await bar.getByRole('button', { name: '还原' }).click()
  await expect(bar).toBeHidden()
  expect(await charts(page)).toBe(base)

  await say(page, 'tool:addPanel args:["chart"]')
  await expect(bar).toBeVisible()
  await expect.poll(() => charts(page)).toBe(base + 1)
  await bar.getByRole('button', { name: '接受' }).click()
  await expect(bar).toBeHidden()
  await expect.poll(() => charts(page)).toBe(base + 1)
})

test('builtin-write-order: 模型下模拟单 → 待确认，人接受以前订单里什么都没有', async ({ page }) => {
  await openChat(page, { tradeRead: 'allow', orders: 'ask' })
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), FIXED_TIME - 3_600_000)
  const account = await page.evaluate(async () => {
    const opened = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!opened.ok) throw new Error(opened.message)
    return opened.id!
  })
  const order = { account, instrument: SIM1, side: 'buy', type: 'limit', qty: '0.01', price: '1' }
  await say(page, `tool:execution_submit args:[${JSON.stringify(order)},"fixture：回踩买入"]`)
  const pending = page.getByRole('button', { name: /待确认 1/ })
  await expect(pending).toBeVisible()
  await expect(page.locator('.kc-chat-text').last()).toContainText('"ok":true', { timeout: 10_000 })
  const orders = () => page.evaluate((id) => window.agent!.execution.orders({ account: id }), account)
  await expect.poll(orders).toEqual([])

  const id = await page.evaluate(
    () => window.panelHarness.execution.store.state.pending.find((item) => item.state === 'pending')!.id,
  )
  const accepted = await page.evaluate((pendingId) => window.panelHarness.execution.acceptPending(pendingId), id)
  expect(accepted).toMatchObject({ ok: true })
  await expect.poll(orders).toHaveLength(1)
})

test('builtin-write-denied: 没开权限（默认）→ 被拒，话是协议里的原文，什么都没改', async ({ page }) => {
  // 开会话时开着「先问」，列给模型的有写工具；会话中途人把它收回：下一次调用照新权限，被拒。
  await openChat(page, { panels: 'ask' })
  const base = await charts(page)
  await say(page, 'hello')
  await expect(page.locator('.kc-chat-text').last()).toContainText('Fixture reply to: hello', { timeout: 10_000 })
  await page.evaluate((agent) => window.panelHarness.agentGrant(agent, { panels: 'deny' }), AGENT)

  await say(page, 'tool:addPanel args:["chart"]')
  await expect(page.locator('.kc-chat-text').last()).toContainText('denied', { timeout: 10_000 })
  await expect(page.locator('.kc-chat-text').last()).toContainText('改面板与工作区')
  await expect(page.getByRole('region', { name: 'Agent 试穿' })).toBeHidden()
  expect(await charts(page)).toBe(base)
})
