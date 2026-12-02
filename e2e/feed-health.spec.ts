// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'

// 日志里看得见行情源健康（#1666）：连上模拟行情，日志面板顶上有「行情源」摘要（名字、状态、订阅数、最近数据），
// 日志里有「已连接」一行；断网后摘要变成重连中并写一行警告，网络回来后摘要回到已连、日志有「已恢复连接」；点摘要里的一格，日志只看这个源。
// 断开用浏览器断网（连接窗里的断开会把行情源关掉，那是用户关掉它，不是掉线）。

test('日志面板：行情源摘要、连接事件、按来源筛选', async ({ page, lane }) => {
  void lane
  test.setTimeout(90_000)
  await openAndConnect(page)

  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '帮助' }).click()
  await page.getByRole('menuitem', { name: '日志' }).click()
  const logs = page.getByRole('region', { name: /^日志/ })
  const feeds = logs.getByRole('group', { name: '行情源' })
  const sim = feeds.getByRole('button', { name: /模拟行情/ })

  await test.step('连上以后：摘要里有模拟行情，已连，订阅数和最近数据在走；日志里有「已连接」', async () => {
    await expect(sim).toContainText('已连')
    await expect(sim).toContainText(/\d+ 个订阅/)
    await expect(sim).toContainText(/最近数据 \d+ 秒前/, { timeout: 20_000 })
    await expect(logs.getByRole('row').filter({ hasText: '已连接' }).filter({ hasText: '模拟行情' })).toHaveCount(1)
  })

  await test.step('断网：摘要不再是「已连」，日志里多一行带原因的警告', async () => {
    await page.context().setOffline(true)
    await expect(sim).not.toContainText('已连', { timeout: 40_000 })
    await expect(
      logs
        .getByRole('row')
        .filter({ hasText: '模拟行情' })
        .filter({ hasText: /重连中|断开/ })
        .first(),
    ).toBeVisible()
  })

  await test.step('网络回来：摘要回到已连，日志写「已恢复连接」', async () => {
    await page.context().setOffline(false)
    await expect(sim).toContainText('已连', { timeout: 60_000 })
    await expect(logs.getByRole('row').filter({ hasText: '已恢复连接' })).toHaveCount(1)
  })

  await test.step('点摘要里的一格：日志只看这个行情源，再点回到全部', async () => {
    await expect(logs.getByRole('row').filter({ hasText: '连不上本机服务' }).first()).toBeVisible()
    await sim.click()
    await expect(sim).toHaveAttribute('aria-pressed', 'true')
    await expect(logs.getByRole('row').filter({ hasText: '连不上本机服务' })).toHaveCount(0)
    await expect(logs.getByRole('row').filter({ hasText: '已恢复连接' })).toHaveCount(1)
    await sim.click()
    await expect(sim).toHaveAttribute('aria-pressed', 'false')
  })
})
