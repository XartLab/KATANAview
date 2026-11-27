// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

// A 股回放（只看）与不收手动单（#2396 的验收）：整个应用连测试车道的模拟 A 股（2026-09-30 周三 20:00 北京时间，交易日已收盘）。
// 走用户的路：新建 › 从模板新建 › A 股复盘，点梯队里一只票让图表认出它，在图上开回放、范围选「全部图表」、起点定在当天 10:30（2026-09-30）：
// 图停在 10:30、梯队是前一个交易日收盘的（9-29：2 板，晋级 1/3；不是 9-30 收盘的 3 板，那是 10:30 以后才有的数，不能提前看到，决策记录 0030）、
// 只有现在的格子写明回放里不显示、下单面板写「A 股暂不支持手动交易」且没有买卖按钮；跳回实时以后梯队回到今天的。
// 回放起点的时刻按浏览器本地时区填：定在北京时间，才是 A 股的 10:30
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 }, timezoneId: 'Asia/Shanghai' })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

const board = (page: Page) => page.locator('.kc-board')
const tile = (page: Page, name: string) => board(page).locator(`.kc-board-tile[aria-label="${name}"]`)
const charts = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') })
const replayBar = (page: Page) => page.getByRole('toolbar', { name: '回放' })

/** 同 J10：新建 › 新面板 › 图表，再把它的页签拖到看板那一格的右边缘分成独立的一格（同一个联动组）。 */
async function placeChartBeside(page: Page, pane: Locator) {
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: '图表', exact: true }).click()
  const tab = page.getByRole('tab', { name: /^图表/ })
  await expect(tab).toBeVisible()
  const from = (await tab.boundingBox())!
  const cell = (await pane.boundingBox())!
  await page.mouse.move(from.x + 20, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y - 30, { steps: 5 })
  await page.mouse.move(cell.x + cell.width - 10, cell.y + cell.height / 2, { steps: 10 })
  await page.mouse.up()
}

test('A 股回放到当天 10:30：图停在 10:30，梯队是前一个交易日收盘的，下单面板不给买卖', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  lane = await lanes.create(EVENING)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()

  await test.step('1. A 股复盘看板旁边放一张图，点梯队里的票让图认出它', async () => {
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
    await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: 'A 股复盘' }).click()
    await expect(tile(page, '涨停梯队').getByText('3 板')).toBeVisible({ timeout: 30_000 })
    await placeChartBeside(page, page.locator('.kc-pane').first())
    await tile(page, '涨停梯队').getByText('模拟沪主板').first().click()
    await expect(
      charts(page)
        .first()
        .getByRole('button', { name: /^品种：/ }),
    ).toContainText('605990')
    await expect(charts(page).first().getByRole('group', { name: '605990 图表' })).toContainText('2026-09-30')
  })

  await test.step('2. 开回放：范围选全部图表，起点是 9-30 10:30', async () => {
    await charts(page).first().getByRole('button', { name: '回放', exact: true }).click()
    await expect(replayBar(page)).toBeVisible()
    await replayBar(page).getByRole('button', { name: '全部图表' }).click()
    await replayBar(page).getByRole('button', { name: '选择日期…' }).click()
    const dialog = page.getByRole('dialog', { name: '选择回放起点' })
    await fillDateTime(dialog, '回放起点的日期', '2026-09-30')
    await fillDateTime(dialog, '回放起点的时刻', '10:30')
    await dialog.getByRole('button', { name: '从这里开始' }).click()
    await expect(replayBar(page).locator('.kc-replay-state [role="status"]')).toHaveText('已暂停')
  })

  await test.step('3. 图停在回放那一刻：没有 10:30 以后的柱', async () => {
    const summary = charts(page).first().getByRole('group', { name: '605990 图表' })
    // 图上最后一根是 10:30 这一刻的，没有 10:30 以后的柱
    await expect(summary).toContainText('2026-09-30 10:')
    await expect(summary).not.toContainText(/2026-09-30 1[1-9]:/)
    // 回放中的标识在状态区里，提示说明没有逐笔、只看
    await expect(charts(page).first().locator('.kc-chart-replay')).toHaveAttribute('title', /A 股没有逐笔.*只看/)
  })

  await test.step('4. 梯队是前一个交易日收盘的，不是当天收盘的；只有现在的格子写明回放里不显示', async () => {
    const ladder = tile(page, '涨停梯队')
    await expect(ladder.getByText('2 板', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(ladder.getByText('晋级 1/3')).toBeVisible()
    await expect(ladder.getByText('3 板')).toHaveCount(0)
    await expect(page.getByText('回放 · 截至 2026-09-29 收盘').first()).toBeVisible()
    await expect(tile(page, '市场宽度')).toContainText('只有现在的数据')
    // 市场状态条里的涨跌家数上游只给当天，回放里也不显示
    await expect(tile(page, '市场状态')).toContainText('只有现在的数据')
    await expect(tile(page, '市场宽度').locator('[data-slot="distribution-bin"]')).toHaveCount(0)
  })

  await test.step('5. 下单面板写「A 股暂不支持手动交易」，没有买卖按钮', async () => {
    await page.getByRole('button', { name: '新建', exact: true }).first().click()
    await page.getByRole('menuitem', { name: '新面板' }).hover()
    await page.getByRole('menuitem', { name: '下单面板', exact: true }).click()
    const ticket = page.getByRole('region', { name: /^下单面板/ })
    await expect(ticket).toContainText('A 股暂不支持手动交易')
    await expect(ticket.getByRole('button', { name: /^(买入|卖出)/ })).toHaveCount(0)
  })

  await test.step('6. 跳回实时：梯队回到今天的', async () => {
    // 下单面板作为页签落在图表那一格里：切回图表，控制条才在眼前
    await page.getByRole('tab', { name: /^605990/ }).click()
    await replayBar(page).getByRole('button', { name: '跳回实时' }).click()
    await expect(replayBar(page)).toHaveCount(0)
    await expect(tile(page, '涨停梯队').getByText('3 板')).toBeVisible({ timeout: 30_000 })
    await expect(tile(page, '市场宽度').locator('[data-slot="distribution-bin"]')).toHaveCount(11)
  })

  expect(errors).toEqual([])
})
