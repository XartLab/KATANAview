// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 联动组的板块与交易日（#444、决策记录 0030 第 5 条）：同组放两个分析组件，在第一个的表里点一个题材，
// 第二个的板块跟着换成那个题材；换交易日，第二个的取数日子也跟着换。数取服务测试车道里的模拟涨停池。

const limitUp = { call: 'query', args: { dataset: 'cn.limitUp', params: { date: { path: '/tradeDate' } } } }

const picker = {
  title: 'Picker',
  components: [
    { id: 'root', component: 'Column', children: ['sector', 'table'] },
    { id: 'sector', component: 'Text', text: { path: '/sector' } },
    {
      id: 'table',
      component: 'Table',
      rows: limitUp,
      link: 'symbol',
      columns: [
        { key: 'name', label: '名称', format: 'text' },
        { key: 'industry', label: '题材', format: 'text', channel: 'sector' },
      ],
    },
  ],
}

const follower = {
  title: 'Follower',
  components: [
    { id: 'root', component: 'Column', children: ['sector', 'asOf'] },
    { id: 'sector', component: 'Text', text: { path: '/sector' } },
    { id: 'asOf', component: 'Text', text: { path: '/tradeDate' } },
  ],
}

async function open(page: Page, sync: { sector: boolean; tradeDate: boolean }) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 720,
    height: 260,
    toolbar: true,
    group: 'A',
    sync,
    settings: { definition: JSON.stringify(picker) },
    peer: { settings: { definition: JSON.stringify(follower) } },
  })
}

const first = (page: Page) => page.locator('#pane')
const second = (page: Page) => page.locator('#pane2')

test('点题材：同组另一个分析组件的板块跟着换；工具条写着板块、能清掉', async ({ page }) => {
  await open(page, { sector: true, tradeDate: true })
  const cell = first(page).getByRole('button', { name: '联动组的板块换到 Robotics' }).first()
  await expect(cell).toBeVisible()
  await cell.click()
  await expect(second(page).locator('.kc-an-text').first()).toHaveText('Robotics')
  // 点的是格子，不是整行：品种没换（第一个面板的工具条上没有品种）。
  await expect(second(page).locator('.kc-tool-channel').filter({ hasText: '板块' })).toContainText('Robotics')
  await second(page).getByRole('button', { name: '清除板块' }).click()
  await expect(first(page).locator('.kc-tool-channel').filter({ hasText: '板块' })).toContainText('全部')
})

test('关掉板块同步：另一个不跟', async ({ page }) => {
  await open(page, { sector: false, tradeDate: true })
  await first(page).getByRole('button', { name: '联动组的板块换到 Robotics' }).first().click()
  await expect(first(page).locator('.kc-tool-channel').filter({ hasText: '板块' })).toContainText('Robotics')
  await expect(second(page).locator('.kc-tool-channel').filter({ hasText: '板块' })).toContainText('全部')
})
