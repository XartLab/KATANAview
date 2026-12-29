// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

// A 股语境的新标签（#2236 第 3 步）：把一个工作区的市场设成 A 股，再「新建 › 新标签」，首屏是全市场看板，没有盘口梯、仓位、订单、账户；
// 交易布局留作模板（新建 › 从模板新建 › 交易）。整个应用连测试车道的模拟 A 股数据。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

test('A 股市场里新建标签：首屏是全市场看板，没有盘口梯与下单类面板；交易在模板里', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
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

  // 把当前标签的市场设成 A 股（右键标签 › 市场 › A 股）。
  const tabs = page.getByRole('navigation', { name: '工作区' })
  await tabs.getByRole('link').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: '市场' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'A 股' }).click()

  // 新建 › 新标签：落在 A 股首屏。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新标签', exact: true }).click()
  await expect(tabs.getByRole('link')).toHaveCount(2)
  await expect(page.locator('.kc-board')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.kc-board-tile').first()).toBeVisible()
  for (const absent of ['市场深度', '仓位', '订单', '账户', '下单'])
    await expect(page.locator('.kc-pane').getByRole('heading', { name: absent, exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('cn-first-screen.png') })

  // 交易模板还在：右下下单常驻，右上订单簿、自选切换时，主图和账户保持可见。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '交易', exact: true }).click()
  const main = page.getByRole('main')
  const panels = main.getByRole('tablist', { name: '格子内的面板' })
  const chart = main.getByRole('region', { name: /^图表/ })
  await expect(chart).toBeVisible()
  // #2396：切到沪市品种后仍可看行情、换品种和开始回放，票据不给手动开户或下单入口。
  await chart.getByRole('group', { name: '图表', exact: true }).getByRole('button', { name: '选择品种' }).click()
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await search.getByRole('textbox', { name: '搜索品种' }).fill('605990')
  await search.getByRole('row', { name: /605990/ }).click()
  await expect(main.getByRole('group', { name: '605990 图表' })).toContainText(/现价 \d/)
  const ticket = main.getByRole('region', { name: /^下单（窗格/ })
  // 跟组的下单面板头部只有联动组（#2357）：品种写在组按钮的名字里，也写在空态正文上。
  await expect(ticket.getByRole('button', { name: '联动组 A · 605990' })).toBeVisible()
  await expect(ticket.getByText('605990', { exact: true })).toBeVisible()
  await expect(ticket.getByRole('heading', { name: 'A 股暂不支持手动交易' })).toBeVisible()
  await expect(ticket.getByRole('button', { name: '选择品种' })).toBeVisible()
  await expect(ticket.getByRole('button', { name: '开始回放' })).toBeVisible()
  await expect(ticket.getByRole('button', { name: /模拟盘账户|连接交易账户|^买入|^卖出|^开多|^开空/ })).toHaveCount(0)
  for (const name of [/^订单簿/, /^自选/]) {
    await panels.getByRole('tab', { name }).click()
    await expect(main.getByRole('region', { name })).toBeVisible()
    await expect(main.getByRole('group', { name: '605990 图表' })).toBeVisible()
  }
  await expect(main.getByRole('region', { name: /^账户/ })).toBeVisible()
  await expect(ticket).toBeVisible()
  expect(errors).toEqual([])
})
