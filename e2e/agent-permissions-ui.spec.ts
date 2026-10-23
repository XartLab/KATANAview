// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

// 连接窗里的 Agent 权限（#266，决策记录 0018）在真页面里：
// 没有 Agent 时如实说没有；Agent 连上来后出现一行；被拒以后行里写缺哪项，点一下开启，Agent 下一次调用就成功；
// 档位灰掉的选项悬停写原因；预设、范围都能点；删掉登记后它再连上来又是默认档。

test.use({ viewport: { width: 900, height: 900 } })

test('agent-permissions-ui', async ({ page }) => {
  await page.goto('/agents.html?connections&page=agent')
  const section = page.getByRole('region', { name: '已连上的 Agent' })
  await expect(section.getByText('还没有 Agent 连上来')).toBeVisible()

  // Agent 连上来：出现一行，默认只能读界面状态。
  await page.evaluate(() => {
    window.agentsHarness.bot = window.katana!.connect({ kind: 'script', name: 'my-bot' })
  })
  const row = section.getByRole('group', { name: 'my-bot 的权限' })
  await expect(row).toBeVisible()
  await expect(row.getByText('本地脚本 · 全部工作区 · 默认只能读界面')).toBeVisible()

  // 改面板被拒：行里写缺哪项，并有一键开启。
  const denied = await page.evaluate(() => {
    const harness = window.agentsHarness
    const workspace = harness.controller.activeWorkspace()
    harness.widgetId = harness.controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    return harness.bot!.exec(harness.widgetId, { type: 'tool', id: 'screenshot', hidden: true })
  })
  expect(denied).toMatchObject({ ok: false, code: 'denied' })
  await expect(row.getByText('被拒 1 次', { exact: true })).toBeVisible()
  await expect(row.getByText('刚才被拒 1 次：没有「改面板与工作区」的权限')).toBeVisible()
  await row.getByRole('button', { name: '开为「先问」' }).click()
  // 开启以后提示消失（不再缺这一项）。
  await expect(row.getByText('刚才被拒 1 次')).toBeHidden()
  // 先问：改当前工作区的面板是试穿（决策记录 0037），不再被拒。
  const tried = await page.evaluate(() => {
    const harness = window.agentsHarness
    return harness.bot!.exec(harness.widgetId!, { type: 'tool', id: 'screenshot', hidden: true })
  })
  expect(tried).toMatchObject({ ok: true, status: 'trial' })

  // 展开：订单只有拒绝 / 先问，「允许」灰掉并写明原因。
  await row.getByRole('button', { name: '展开 my-bot 的权限' }).click()
  const orders = row.getByRole('group', { name: 'my-bot：提交订单' })
  await expect(orders.getByRole('button', { name: '允许' })).toBeDisabled()
  await expect(orders.getByRole('button', { name: '允许' })).toHaveAttribute('title', /决策记录 0006/)
  await expect(orders.getByRole('button', { name: '拒绝' })).toHaveAttribute('aria-pressed', 'true')
  const state = row.getByRole('group', { name: 'my-bot：读界面状态' })
  await expect(state.getByRole('button', { name: '先问' })).toBeDisabled()

  // 预设「协作」一次填好六项；改成「委托」以后改面板直接生效。
  await row.getByRole('group', { name: 'my-bot 的预设' }).getByRole('button', { name: '协作' }).click()
  await expect(orders.getByRole('button', { name: '拒绝' })).toHaveAttribute('aria-pressed', 'true')
  await expect(row.getByText('本地脚本 · 全部工作区')).toBeVisible()
  await expect(row.getByRole('group', { name: 'my-bot 的预设' }).getByRole('button', { name: '协作' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await row.getByRole('group', { name: 'my-bot 的预设' }).getByRole('button', { name: '委托' }).click()
  await expect(orders.getByRole('button', { name: '先问' })).toHaveAttribute('aria-pressed', 'true')
  const ran = await page.evaluate(() => {
    const harness = window.agentsHarness
    return harness.bot!.exec(harness.widgetId!, { type: 'tool', id: 'screenshot', hidden: false })
  })
  expect(ran).toMatchObject({ ok: true })
  expect(ran).not.toHaveProperty('status')

  // 范围：指定当前工作区以外，工作区不在范围里的调用被拒；一键改回全部。
  await row.getByRole('group', { name: 'my-bot 的工作区范围' }).getByRole('button', { name: '指定' }).click()
  await expect(row.getByRole('group', { name: 'my-bot 能碰的工作区' })).toBeVisible()
  await row.getByRole('group', { name: 'my-bot 能碰的工作区' }).getByRole('checkbox').first().click()
  const scoped = await page.evaluate(() => {
    const harness = window.agentsHarness
    return harness.bot!.exec(harness.widgetId!, { type: 'tool', id: 'screenshot', hidden: true })
  })
  expect(scoped).toMatchObject({ ok: false, code: 'denied' })
  await expect(row.getByText('目标不在它的工作区范围里')).toBeVisible()
  await row.getByRole('button', { name: '改为全部工作区' }).click()
  await expect(row.getByText('目标不在它的工作区范围里')).toBeHidden()

  // 删掉登记：行没了；它再调用时按没登记处理（默认档），不会悄悄恢复旧权限。
  await row.getByRole('button', { name: '删掉 my-bot' }).click()
  await expect(row).toBeHidden()
  const after = await page.evaluate(() => {
    const harness = window.agentsHarness
    return harness.bot!.exec(harness.widgetId!, { type: 'tool', id: 'screenshot', hidden: true })
  })
  expect(after).toMatchObject({ ok: false, code: 'denied' })
})
