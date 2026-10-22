// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

// Agent 的权限（#266，决策记录 0018）在真页面里：window.katana 上只有 connect；新连上来的 Agent 默认只能读界面状态，
// 改面板、读台账、提交订单都被拒并留记录；人在设置里（这里用测试台的控制器扮演）放开以后，同一个句柄下一次调用就成功。
// 台账测试页没有界面，只挂真的台账和 window.katana。

test('agent-permissions-default-readonly', async ({ page }) => {
  await page.goto('/ledger.html')
  await page.waitForFunction(() => window.agent?.ledger.status().status === 'ready')

  expect(await page.evaluate(() => Object.keys(window.katana!).sort())).toEqual(['connect', 'version'])

  const seen = await page.evaluate(() => {
    const controller = window.ledgerHarness.controller
    const workspace = controller.activeWorkspace()
    const widgetId = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    const agent = window.katana!.connect({ kind: 'script', name: 'readonly' })
    const hidden = () => (agent.widget(widgetId) as { toolbar: { hidden: string[] } }).toolbar.hidden
    const tryRead = () => {
      try {
        agent.ledger.read({ kind: 'accounts' })
        return 'allowed'
      } catch (error) {
        return (error as Error).constructor.name
      }
    }
    const action = { type: 'tool', id: 'screenshot', hidden: true } as const
    const before = { hidden: hidden(), rows: agent.describe().workspaces.length }
    const denied = agent.exec(widgetId, action)
    const read = tryRead()
    const order = agent.execution.submit({ account: 'x', instrument: 'y', side: 'buy', type: 'market', qty: '1' })
    const afterDenied = hidden()
    const history = agent.history().map((entry) => ('denied' in entry ? `denied:${entry.op}` : 'ran'))

    controller.setAgentGrant('script:readonly', { levels: { panels: 'allow' } })
    const allowed = agent.exec(widgetId, action)
    return { before, denied, read, order, afterDenied, history, allowed, afterAllowed: hidden() }
  })

  expect(seen.before).toEqual({ hidden: [], rows: 1 })
  expect(seen.denied).toMatchObject({ ok: false, code: 'denied' })
  expect((seen.denied as { message: string }).message).toContain('改面板与工作区')
  expect(seen.read).toBe('AgentDenied')
  expect(seen.order).toMatchObject({ ok: false, code: 'denied' })
  expect(seen.afterDenied).toEqual([])
  expect(seen.history).toEqual(['denied:exec', 'denied:ledger.read', 'denied:execution.submit'])
  expect(seen.allowed).toMatchObject({ ok: true })
  expect(seen.afterAllowed).toEqual(['screenshot'])
})
