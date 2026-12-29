// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

// 历史牛股（#2990，复盘吧 Z63 / Z102）：看板「选股分析」右上那一格的「历史牛股」页签。整个应用连测试车道的模拟 A 股（写死的几只，2026-09-30 周三 20:00）。
// 走用户的路：新建 › 从模板新建 › 选股分析 › 点「历史牛股」页签；看得到排行与回看范围；点一行出走势小图（启动、见顶两个圈有大小）与同期对照；
// 换窗口排行跟着换；筛掉一个板块标签，这个板块的票不在表里。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

async function openScreen(page: Page) {
  lane = await lanes.create(EVENING)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(endpoint),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '选股分析' }).click()
  await page.getByRole('tab', { name: '历史牛股' }).click()
}

test('ashare-bull-history', async ({ page }) => {
  await openScreen(page)
  const bull = page.getByTestId('bull-history')
  // 回看范围写的是日线存档的起止与天数（模拟存档是最近 260 个交易日，到 2026-09-30）。
  await expect(bull.getByTestId('bull-scope')).toContainText(
    /回看范围 \d{4}-\d{2}-\d{2} 至 2026-09-30（日线存档 260 个交易日）/,
  )
  const rows = bull.locator('[role=row][data-symbol]')
  await expect.poll(() => rows.count()).toBeGreaterThan(2)
  // 涨幅列是带正号的百分数，从高到低。
  const gains = (await bull.locator('[role=row][data-symbol]').allInnerTexts()).map((text) =>
    Number(/\+(\d+\.\d\d)%/.exec(text)?.[1]),
  )
  expect(gains.every((gain) => gain > 0)).toBe(true)
  expect(gains).toEqual([...gains].sort((a, b) => b - a))

  // 点一行：右边出这只的走势小图，启动、见顶两个圈都画出来了（有大小），同期对照那一节在。
  const first = rows.first()
  const symbol = await first.getAttribute('data-symbol')
  await first.click()
  const detail = bull.getByTestId('bull-detail')
  await expect(detail.locator(`[data-symbol="${symbol}"]`)).toBeVisible()
  const chart = detail.getByTestId('bull-chart')
  await expect(chart).toBeVisible()
  for (const marker of ['start', 'top']) {
    const box = await chart.locator(`[data-marker="${marker}"]`).boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(4)
  }
  await expect(detail.getByTestId('bull-peers')).toContainText('同期对照')
  await expect(detail).toContainText(/启动 \d{4}-\d{2}-\d{2}/)

  // 换到 10 日窗口：选中清掉；点开第一名，区间不超过 10 个交易日。
  await bull.getByLabel('窗口', { exact: true }).getByText('10 日', { exact: true }).click()
  await expect(detail.getByTestId('bull-chart')).toHaveCount(0)
  await expect.poll(() => rows.count()).toBeGreaterThan(2)
  // 天数列在窄格里会收起来，读点开后详情里写的「N 个交易日」：用户看到的就是这一句。
  await rows.first().click()
  await expect(detail.locator('.kc-bull-pick-span')).toContainText('个交易日')
  const span = await detail.locator('.kc-bull-pick-span').innerText()
  const days = Number(/(\d+) 个交易日/.exec(span)?.[1])
  expect(days).toBeGreaterThanOrEqual(1)
  expect(days).toBeLessThanOrEqual(10)

  // 回到排行（窄格里详情占满整块，左上角「←」回去），筛掉 ST：带 ST 标的那只不在表里了；放回来又在。
  await detail.getByRole('button', { name: '返回排行' }).click()
  await expect(rows.first()).toBeVisible()
  const st = rows.filter({ has: page.locator('[data-kind="st"]') })
  const before = await st.count()
  expect(before).toBeGreaterThan(0)
  await bull.getByRole('group', { name: '板块标签：点了筛掉' }).getByRole('button', { name: 'ST', exact: true }).click()
  await expect(st).toHaveCount(0)
  await bull.getByRole('group', { name: '板块标签：点了筛掉' }).getByRole('button', { name: 'ST', exact: true }).click()
  await expect(st).toHaveCount(before)

  // 复盘到存档开头几周（#2993）：60 日不够，件不被通用失败层盖住，写明不足几日、给能算的最长一档，点「改选」换过去。
  const scope = await bull.getByTestId('bull-scope').innerText()
  const from = /回看范围 (\d{4}-\d{2}-\d{2})/.exec(scope)![1]!
  const early = new Date(Date.parse(`${from}T00:00:00Z`) + 35 * 86_400_000).toISOString().slice(0, 10)
  await bull.getByLabel('窗口', { exact: true }).getByText('60 日', { exact: true }).click()
  await fillDateTime(page.locator('.kc-pane'), '交易日的日期', early)
  const fallback = bull.getByTestId('bull-fallback')
  await expect(fallback).toContainText(/不足 60 日；下面是能算的最长窗口 (10|20) 日/)
  // 只看这一格：旁边的行情明细只有最新一天，那天取不到、写明原因，是对的
  const tile = page.getByRole('region', { name: '历史牛股', exact: true })
  await expect(tile).toBeVisible()
  await expect(tile.locator('.kc-board-idle')).toHaveCount(0)
  const shorter = /最长窗口 (\d+) 日/.exec(await fallback.innerText())![1]!
  await fallback.getByRole('button', { name: `改选 ${shorter} 日` }).click()
  await expect(fallback).toHaveCount(0)
  await expect(rows.first()).toBeVisible()
})
