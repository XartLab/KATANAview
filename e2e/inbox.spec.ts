// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneOfPage, openPanel, reportBackfill } from './support'

// 收件箱（#1915 第四刀）：KATANA 自己的收件箱，条目存在本机服务里（测试车道上每条车道一份）。
// 判据：不开 OpenAlice，本机服务的回补跑完出现在收件箱，有未读数，点开标已读，重开页面还在；
// 开着 OpenAlice（模拟）时它的报告也在同一个收件箱里，出处写 OpenAlice，能回到会话；按来源筛选、往旧翻页。

const SIM_AGENT = { connected: 'sim', url: 'http://127.0.0.1:47331' }

/** 页面里找服务指向这个页面的车道（跟自带对话的用例一样）；收件箱经应用共用的找服务取地址。 */
async function viaLane(page: Page, agent?: unknown) {
  await page.addInitScript((value) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
    if (value) Object.assign(window, { harnessAgent: value })
  }, agent)
}

/** 从页面里往车道的收件箱发一条（价格告警一类的页面来源也是这条路）。 */
function publish(page: Page, entries: { source: string; title: string; body: string; ts: number }[]) {
  const { endpoint } = laneOfPage(page)
  return page.evaluate(
    async ({ endpoint: at, items }) => {
      for (const item of items)
        await fetch(`${at.url}/inbox`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(item),
        })
    },
    { endpoint, items: entries },
  )
}

/** 顶上按来源筛选的分段（每项是个带按下状态的按钮）。 */
const filter = (page: Page, name: string | RegExp) =>
  page.getByRole('group', { name: '按来源筛选' }).getByRole('button', { name })

const list = (page: Page) => page.getByRole('list', { name: '收件箱' })

test('inbox-service-task-unread-read-persists', async ({ page }) => {
  await viaLane(page)
  await openPanel(page, { kind: 'inbox', symbol: null, width: 720, height: 420 })
  await expect(page.getByRole('status')).toContainText('收件箱是空的')

  // 本机服务的回补跑完：条目出现，带未读点与未读数；来源是「本机服务」。
  await reportBackfill(page, { filled: 2, skipped: 0 })
  const item = list(page).getByRole('button', { name: /仓库回补完成：补了 2 段（200 行）/ })
  await expect(item).toBeVisible()
  await expect(item).toContainText('本机服务')
  await expect(item.getByRole('img', { name: '未读' })).toBeVisible()
  await expect(page.getByText('未读 1')).toBeVisible()

  // 点开：正文是 Markdown 画出来的，已读，未读数归零。
  await item.click()
  const doc = page.getByRole('article', { name: /仓库回补完成/ })
  await expect(doc.getByRole('heading', { name: /仓库回补完成/ })).toBeVisible()
  await expect(doc.locator('li')).toHaveText(['BTC-USDT ohlcv-1m：100 行', 'BTC-USDT ohlcv-1m：100 行'])
  await expect(item.getByRole('img', { name: '未读' })).toHaveCount(0)
  await expect(page.getByText('未读 0')).toBeVisible()

  // 重开页面：还在，仍是已读（存在服务里，不是浏览器里）。
  await page.reload()
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
  const again = list(page).getByRole('button', { name: /仓库回补完成：补了 2 段（200 行）/ })
  await expect(again).toBeVisible()
  await expect(again.getByRole('img', { name: '未读' })).toHaveCount(0)
  await expect(page.getByText('未读 0')).toBeVisible()

  // 失败的回补是另一条（标题写失败），未读。
  await reportBackfill(page, { filled: 0, skipped: 1 })
  await expect(list(page).getByRole('button', { name: /仓库回补失败：跳过 1 个序列/ })).toBeVisible()
  await expect(page.getByText('未读 1')).toBeVisible()
  await page.getByRole('button', { name: '全部标为已读' }).click()
  await expect(page.getByText('未读 0')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('inbox.png') })
})

test('inbox-filter-by-source-and-older-pages', async ({ page }) => {
  await viaLane(page)
  await openPanel(page, { kind: 'inbox', symbol: null, width: 720, height: 420 })
  await reportBackfill(page, { filled: 1, skipped: 0 })
  // 52 条价格告警（比一页的 50 条多）：先看到最新的 50 条，点「更多」补上更旧的。
  const alerts = Array.from({ length: 52 }, (_, at) => ({
    source: 'alerts',
    title: `告警 ${at + 1}`,
    body: `# 告警 ${at + 1}`,
    ts: Date.now() + 1000 + at,
  }))
  await publish(page, alerts)
  await expect(filter(page, /价格告警/)).toBeVisible()
  await expect(list(page).getByRole('button', { name: /告警 52 / })).toBeVisible()
  await expect(list(page).getByRole('button', { name: /告警 3 / })).toBeVisible()
  await expect(list(page).getByRole('button', { name: /告警 2 / })).toHaveCount(0)
  await page.getByRole('button', { name: '更多' }).click()
  await expect(list(page).getByRole('button', { name: /告警 1 / })).toBeVisible()
  await expect(page.getByRole('button', { name: '更多' })).toHaveCount(0)
  await expect(list(page).getByRole('button', { name: /仓库回补完成/ })).toBeVisible()

  // 筛选：只看本机服务，价格告警都不见了；回「全部」又都在。
  await filter(page, /本机服务/).click()
  await expect(list(page).getByRole('button', { name: /仓库回补完成/ })).toBeVisible()
  await expect(list(page).getByRole('button', { name: /告警 \d/ })).toHaveCount(0)
  await filter(page, '全部').click()
  await expect(list(page).getByRole('button', { name: /告警 52 / })).toBeVisible()
})

test('inbox-openalice-reports-mirrored-and-jump-back', async ({ page }) => {
  await viaLane(page, SIM_AGENT)
  await openPanel(page, {
    kind: 'inbox',
    symbol: null,
    width: 640,
    height: 360,
    peer: { kind: 'aliceSession', symbol: null },
  })
  const inbox = page.locator('#pane')
  const chat = page.locator('#pane2')
  await expect(inbox.getByRole('status')).toContainText('收件箱是空的')

  // 在对话面板里让模拟 Agent 写一份报告：它放进 OpenAlice 的收件箱，镜像进 KATANA 的收件箱，来源写 OpenAlice。
  await chat.getByRole('textbox', { name: '给 Agent 的话' }).fill('写一份报告')
  await page.keyboard.press('Enter')
  await expect(chat.locator('.kc-chat-text').last()).toContainText('报告已经放进收件箱', { timeout: 10_000 })
  const item = inbox.getByRole('list', { name: '收件箱' }).getByRole('button', { name: /模拟复盘报告/ })
  await expect(item).toBeVisible()
  await expect(item).toContainText('OpenAlice')
  await item.click()
  const doc = inbox.getByRole('article', { name: '模拟复盘报告' })
  await expect(doc.getByRole('heading', { name: '模拟复盘报告' })).toBeVisible()
  await expect(doc.locator('li')).toHaveText([
    '第一条：报告的正文是 Markdown；',
    '第二条：点「回复」回到写这份报告的会话。',
  ])
  await expect(
    inbox.getByRole('group', { name: '按来源筛选' }).getByRole('button', { name: /OpenAlice/ }),
  ).toBeVisible()

  // 对话面板换成新对话（不在那个会话上了），再点「回到会话」：回到写报告的那个会话。
  await page.evaluate(() => window.panelHarness.settings({ session: '' }, 'harness2'))
  await expect(chat.locator('.kc-chat-user')).toHaveCount(0)
  await doc.getByRole('button', { name: '回到会话' }).click()
  await expect(chat.locator('.kc-chat-user')).toHaveText('写一份报告')
  await expect(chat.locator('.kc-chat-text').last()).toContainText('报告已经放进收件箱')
  await expect.poll(() => page.evaluate(() => window.panelHarness.shownPanels)).toEqual(['aliceSession'])
})
