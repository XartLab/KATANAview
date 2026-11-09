// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import {
  addPaneWidget,
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
} from '../src/workspace/model'
import { emptyConfig } from '../src/panels/kit/config'
import { dateTimeField, fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 联动组的交易日走完整界面（#444）：同组两个分析组件，在第一个的工具条上选交易日，第二个跟着换。
// 联动走应用的控制器（src/workspace/store.ts 的 set），不经面板测试台复刻的那一份；e2e/analysis-channels.spec.ts 测点表格写通道。
// 工具只读 /tradeDate，不取数据集、不要行情连接。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1400, height: 800 } })

const tool = (title: string) =>
  JSON.stringify({
    title,
    components: [
      { id: 'root', component: 'Column', children: ['asOf'] },
      { id: 'asOf', component: 'Text', text: { '@path': '/tradeDate' } },
    ],
  })

test.beforeEach(async ({ context }) => {
  let state = emptyWorkspaceState()
  const workspaceId = state.activeWorkspaceId
  for (const [pane, title] of [
    ['p1', 'Picker'],
    ['p2', 'Follower'],
  ] as const)
    state = addPaneWidget(state, workspaceId, pane, {
      id: title.toLowerCase(),
      kind: 'analysis',
      symbol: null,
      group: 'A',
      config: { ...emptyConfig(), settings: { definition: tool(title) } },
    })
  await context.addInitScript(
    ([key, raw]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [WORKSPACE_STORAGE_KEY, serializeWorkspaceState(state)] as const,
  )
})

test('在一个分析组件上选交易日：同组的另一个跟着换，清掉一起回到最近交易日', async ({ page }) => {
  await openApp(page)
  const picker = page.getByRole('region', { name: '分析组件（窗格 1）' })
  const follower = page.getByRole('region', { name: '分析组件（窗格 2）' })
  await expect(follower.locator('.kc-tool-channel-hint')).toHaveText('最近交易日')
  await fillDateTime(picker, '交易日的日期', '2026-10-22')
  await expect(follower.locator('.kc-an-text')).toHaveText('2026-10-22')
  await expect(dateTimeField(follower, '交易日的日期')).toHaveText(/2026.*10.*22/)
  await follower.getByRole('button', { name: '交易日回到最近一个' }).click()
  await expect(picker.locator('.kc-tool-channel-hint')).toHaveText('最近交易日')
  await expect(picker.locator('.kc-an-text')).toHaveText('')
})
