// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// Agent 报告（#662）：OpenAlice 收件箱里的报告成为一格。接模拟 Agent：在旁边的对话面板（第二个面板）里说「写一份报告」，
// 模拟 Agent 答完往收件箱放一份，报告格子拉到后画出标题与正文；点「回复」，对话面板接着写这份报告的那个会话。

const SIM_AGENT = { connected: 'sim', url: 'http://127.0.0.1:47331' }

test('alice-reports-not-connected', async ({ page }) => {
  await openPanel(page, { kind: 'aliceReports', symbol: null })
  await expect(page.getByRole('status')).toContainText('未连接')
  await expect(page.getByRole('button', { name: '连接…' })).toBeVisible()
  await expect(page.locator('.kc-rep-list, .kc-rep-doc')).toHaveCount(0)
})

test('alice-reports', async ({ page }) => {
  await page.addInitScript((agent) => {
    Object.assign(window, { harnessAgent: agent })
  }, SIM_AGENT)
  await openPanel(page, {
    kind: 'aliceReports',
    symbol: null,
    width: 640,
    height: 360,
    peer: { kind: 'aliceSession', symbol: null },
  })
  const reports = page.locator('#pane')
  const chat = page.locator('#pane2')
  await expect(reports.getByRole('status')).toContainText('还没有报告')

  // 在对话面板里让模拟 Agent 写一份报告，等它答完。
  await chat.getByRole('textbox', { name: '给 Agent 的话' }).fill('写一份报告')
  await page.keyboard.press('Enter')
  await expect(chat.locator('.kc-chat-text').last()).toContainText('报告已经放进收件箱', { timeout: 10_000 })

  // 报告格子拉到：列表一条、正文是 Markdown 画出来的标题与条目。
  const doc = reports.getByRole('article', { name: '模拟复盘报告' })
  await expect(doc).toBeVisible()
  await expect(doc.getByRole('heading', { name: '模拟复盘报告' })).toBeVisible()
  await expect(doc.locator('li')).toHaveText([
    '第一条：报告的正文是 Markdown；',
    '第二条：点「回复」回到写这份报告的会话。',
  ])
  await expect(reports.locator('.kc-rep-item')).toHaveCount(1)
  await expect(reports.locator('.kc-rep-item-meta')).toContainText('模拟')
  await page.evaluate(() => window.panelHarness.settle())
  await reports.screenshot({ path: test.info().outputPath('reports.png') })

  // 对话面板换成新对话（不在那个会话上了），再点「回复」：它回到写报告的那个会话，看得到出报告前的那段对话。
  await page.evaluate(() => window.panelHarness.settings({ session: '' }, 'harness2'))
  await expect(chat.locator('.kc-chat-user')).toHaveCount(0)
  await doc.getByRole('button', { name: '回复' }).click()
  await expect(chat.locator('.kc-chat-user')).toHaveText('写一份报告')
  await expect(chat.locator('.kc-chat-text').last()).toContainText('报告已经放进收件箱')
  expect(await page.evaluate(() => window.panelHarness.shownPanels)).toEqual(['aliceSession'])
  await chat.screenshot({ path: test.info().outputPath('reply.png') })
})
