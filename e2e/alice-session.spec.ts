// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { expectPanel, openPanel } from './support'

// OpenAlice 会话面板（#181），接模拟 Agent：它在页面里按脚本回话（思考、工具调用、流式写字，话里有「确认」时停在权限卡上）。
// 截图只截停住的样子（等回答、写完），写字的过程用断言看。

const SIM_AGENT = { connected: 'sim', url: 'http://127.0.0.1:47331' }
const input = (page: Page) => page.getByRole('textbox', { name: '给 Agent 的话' })
const sessions = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) =>
      action.type === 'set' && action.key === 'session' ? [String(action.value)] : [],
    ),
  )

async function openChat(page: Page) {
  await page.addInitScript((agent) => {
    Object.assign(window, { harnessAgent: agent })
  }, SIM_AGENT)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 520, height: 520 })
}

test('alice-session-not-connected', async ({ page }) => {
  await openPanel(page, { kind: 'aliceSession', symbol: null })
  await expect(page.getByRole('status')).toContainText('没有连 Agent')
  await expect(input(page)).toHaveCount(0)
})

test('alice-session-request', async ({ page }) => {
  await openChat(page)
  await expect(page.getByRole('heading', { name: '问 模拟 Agent 点什么' })).toBeVisible()
  // 没写字时发不出去。
  await expect(page.getByRole('button', { name: '发送' })).toBeDisabled()
  await input(page).fill('需要确认一下：看看自选')
  await page.keyboard.press('Enter')
  // 第一句话开出新会话，面板记下它。
  await expect.poll(() => sessions(page)).toEqual(['{"agent":"sim","wsId":"sim","sessionId":"sim-1"}'])
  const card = page.getByRole('group', { name: '读取你的自选列表' })
  await expect(card).toBeVisible()
  // 等回答时还在一轮里：按钮是「停止」，不是「发送」。
  await expect(page.getByRole('button', { name: '停止' })).toBeVisible()
  await expect(page.locator('.kc-chat-user')).toHaveText('需要确认一下：看看自选')
  await expectPanel(page, 'alice-session-request.png')

  await card.getByRole('button', { name: '允许' }).click()
  await expect(card).toHaveCount(0)
  // 字是一段一段写出来的：先看到写了一半（带光标），再看到写完。
  await expect(page.locator('.kc-chat-caret')).toHaveCount(1)
  await expect(page.locator('.kc-chat-text').last()).toContainText('真正的分析要连上本机的 OpenAlice。', {
    timeout: 10_000,
  })
  await expect(page.locator('.kc-chat-caret')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()
  // 工具调用收成一行，点开看到参数与结果。
  const step = page.locator('.kc-chat-step.is-done')
  await expect(step).toContainText('调用 katana.describe')
  await step.locator('summary').click()
  await expect(step).toContainText('模拟的工具结果')
  await expectPanel(page, 'alice-session.png')
})

test('alice-session-deny-and-stop', async ({ page }) => {
  await openChat(page)
  await input(page).fill('需要确认')
  await page.keyboard.press('Enter')
  await page.getByRole('group', { name: '读取你的自选列表' }).getByRole('button', { name: '拒绝' }).click()
  await expect(page.locator('.kc-chat-notice')).toHaveText('你拒绝了这次读取，模拟 Agent 不读自选列表了。')
  await expect(page.locator('.kc-chat-text').last()).toContainText('真正的分析', { timeout: 10_000 })
  // 最后一段字出来时这一轮还没收尾（还在写），这时回车不发；等回到「发送」再问。
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()
  // 再问一句，停在权限卡上时按停止：留一条提示，卡收掉，回到能发的样子。
  // 停在卡上是为了不跟写字赛跑：模拟 Agent 按真时间写字，CI 慢时点到「停止」那一刻这一轮可能已经写完。写到一半停下不留半截字由单测管（时钟手拨）。
  await input(page).fill('再确认一下')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '读取你的自选列表' })
  await expect(card).toBeVisible()
  await page.getByRole('button', { name: '停止' }).click()
  await expect(page.locator('.kc-chat-notice').last()).toHaveText('这一轮被你停下了。')
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()
  await expect(page.locator('.kc-chat-user')).toHaveCount(2)
})
