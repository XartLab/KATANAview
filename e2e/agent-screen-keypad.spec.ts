// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from './journeys/app'
import { closeConnections, openConnections } from './journeys/agent-kit'
import { openApp } from './enter-app'

// 2G 按键机浏览器端到端验证（#4026 第一步）：
// 证明 AI 在不截图的前提下，只靠 window.katana 的 screen.view + screen.press 就能：
// 1. 读出首屏在哪、当前标的/页签、实时数字与全部编号按键；
// 2. 按编号操作真实控件（打开「新建」菜单、关闭菜单）并看到精准 diff（变）；
// 3. 对受保护的人工专属控件（如交易锁）在真实页面上严格拦截、不能越权点击。

test('AI 只用 screen.view 和 screen.press 走真实界面并被安全护栏拦住人工专属按钮', async ({ page, lane: _lane }) => {
  await openApp(page)
  await expect(page.getByRole('button', { name: '新建', exact: true })).toBeVisible()

  // 1. 用默认只读权限连接 Agent，验证 screen.view 可读而 screen.press 被默认拒
  const initial = await page.evaluate(async () => {
    const api = window.katana!
    const agent = api.connect({ kind: 'script', name: 'keypad-e2e' })
    const view = agent.screen.view()
    const denied = await agent.screen.press(1, { rev: view.rev })
    return { view, denied }
  })

  expect(initial.view.visible).toBe(true)
  expect(initial.view.where?.workspaceName).toBeTruthy()
  expect(initial.view.keys.length).toBeGreaterThan(5)
  expect(initial.view.keys.some((k) => k.label === '新建')).toBe(true)
  // 交易锁在首屏可见，且在 screen.view 里已被标为 guarded
  const lockKey = initial.view.keys.find((k) => k.label === '交易锁')
  expect(lockKey?.guarded).toBe('human-only:trade-lock')
  // 默认 panels 为 deny，直接按键必须被权限闸口拒绝
  expect(initial.denied).toMatchObject({ ok: false, code: 'denied' })

  // 2. 人在「连接 › Agent」里把 keypad-e2e 的「改面板与工作区」放开到「允许」
  const dialog = await openConnections(page, 'Agent')
  await dialog.getByRole('button', { name: '展开 keypad-e2e 的权限' }).click()
  await dialog
    .getByRole('group', { name: 'keypad-e2e：改面板与工作区' })
    .getByRole('button', { name: '允许', exact: true })
    .click()
  await closeConnections(page)

  // 3. 现在 AI 完全不靠 Playwright DOM 定位、只靠 screen.view + screen.press 打开「新建」菜单并关闭
  const walkthrough = await page.evaluate(async () => {
    const agent = window.katana!.connect({ kind: 'script', name: 'keypad-e2e' })
    const s0 = agent.screen.view()

    // 3a. 尝试按交易锁：即便 panels=allow，也必须被安全护栏拦死
    const lock = s0.keys.find((k) => k.label === '交易锁')
    const lockBlocked = lock ? await agent.screen.press(lock.n, { rev: s0.rev }) : null

    // 3b. 按「新建」打开真实 Radix 下拉菜单
    const newBtn = s0.keys.find((k) => k.label === '新建')!
    const afterNew = await agent.screen.press(newBtn.n, { rev: s0.rev })

    // 3c. 按 Escape 关掉菜单，验证 overlaysRemoved
    const afterEsc = await agent.screen.press(0, { action: 'keyboard', keyName: 'Escape' })

    return { lockBlocked, afterNew, afterEsc }
  })

  expect(walkthrough.lockBlocked).toMatchObject({ ok: false, code: 'guarded', guarded: 'human-only:trade-lock' })
  expect(walkthrough.afterNew.ok).toBe(true)
  if (!walkthrough.afterNew.ok || !('changed' in walkthrough.afterNew)) throw new Error('expected ok')
  expect(walkthrough.afterNew.changed.anyChange).toBe(true)
  expect(walkthrough.afterNew.changed.overlaysAdded.length).toBeGreaterThan(0)
  expect(walkthrough.afterNew.keys.some((k) => k.label.includes('新面板'))).toBe(true)

  expect(walkthrough.afterEsc.ok).toBe(true)
  if (!walkthrough.afterEsc.ok || !('changed' in walkthrough.afterEsc)) throw new Error('expected ok')
  expect(walkthrough.afterEsc.changed.overlaysRemoved.length).toBeGreaterThan(0)
})
