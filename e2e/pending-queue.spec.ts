// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

// 顶栏的「待确认 N」（#266，决策记录 0018）在真页面里：权限为「先问」的 Agent 调用不立刻执行，进这里；
// 人看完整输入后接受才执行，拒绝就什么都不做；台账补录点「查看并处理…」进逐批预览再接受。

test.use({ viewport: { width: 900, height: 700 } })

test('pending-queue', async ({ page }) => {
  await page.goto('/agents.html')
  const entry = page.getByRole('button', { name: /^待确认 \d+$/ })
  await expect(entry).toBeHidden()

  await page.evaluate(() => {
    const harness = window.agentsHarness
    harness.bot = window.katana!.connect({ kind: 'script', name: 'my-bot' })
    harness.controller.setAgentGrant('script:my-bot', {
      levels: { tradeRead: 'allow', panels: 'ask', ledgerWrite: 'ask' },
    })
    const workspace = harness.controller.activeWorkspace()
    harness.widgetId = harness.controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    // 改的是切走了的工作区里的面板：当前工作区的会试穿（决策记录 0037，见 agent-trial.spec.ts），这里看的是待确认。
    harness.controller.createWorkspace('elsewhere')
  })
  const hidden = () =>
    page.evaluate(() => {
      const harness = window.agentsHarness
      const widget = harness.bot!.widget(harness.widgetId!) as { toolbar: { hidden: string[] } }
      return widget.toolbar.hidden
    })
  const exec = (hide: boolean) =>
    page.evaluate((value) => {
      const harness = window.agentsHarness
      return harness.bot!.exec(harness.widgetId!, { type: 'tool', id: 'screenshot', hidden: value })
    }, hide)

  // 先问：返回「已提交」，面板还没变，顶栏出现「待确认 1」。
  expect(await exec(true)).toMatchObject({ ok: true, status: 'pending' })
  expect(await hidden()).toEqual([])
  await expect(entry).toHaveText('待确认 1')

  await entry.click()
  const dialog = page.getByRole('dialog', { name: '待确认' })
  const card = dialog.getByRole('listitem').filter({ hasText: 'my-bot' })
  await expect(card.getByText('动作', { exact: true })).toBeVisible()
  await expect(card.getByText('改面板与工作区')).toBeVisible()
  // 完整输入折叠着，点开能看到 Agent 提交的原样。
  await expect(card.locator('pre')).toBeHidden()
  await card.getByText('看完整输入').click()
  await expect(card.locator('pre')).toContainText('screenshot')

  // 接受才执行。
  await card.getByRole('button', { name: '接受' }).click()
  await expect.poll(hidden).toEqual(['screenshot'])
  await expect(dialog.getByText('没有待确认的东西。')).toBeVisible()
  await expect(dialog.getByRole('list', { name: '最近处理的' })).toContainText('已接受')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(entry).toBeHidden()

  // 拒绝：什么也不做。
  expect(await exec(false)).toMatchObject({ status: 'pending' })
  await entry.click()
  await dialog.getByRole('button', { name: '拒绝' }).click()
  expect(await hidden()).toEqual(['screenshot'])
  await expect(dialog.getByRole('list', { name: '最近处理的' })).toContainText('没有执行：人拒绝了')
  await dialog.getByRole('button', { name: '完成' }).click()

  // 台账补录：进同一个入口，点「查看并处理…」进逐批预览，接受后才算数。
  const added = await page.evaluate(() => {
    const harness = window.agentsHarness
    const account = harness.controller.ledgerAction({ type: 'account.create', name: '手工', currency: 'USDT' }) as {
      id: string
    }
    const instrument = 'BTCUSDT-PERP.BINANCE'
    harness.controller.ledgerAction({
      type: 'instrument.upsert',
      spec: {
        ref: instrument,
        kind: 'linear',
        base: 'BTC',
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      },
    })
    const trades = [
      { instrument, side: 'buy', qty: '1', price: '100', time: Date.UTC(2026, 9, 1, 0, 1) },
      { instrument, side: 'sell', qty: '1', price: '110', time: Date.UTC(2026, 9, 1, 0, 2) },
    ] as const
    return harness.bot!.ledger.action({ type: 'trade.add', account: account.id, trades: [...trades] })
  })
  expect(added).toMatchObject({ ok: true, added: 2 })
  await expect(entry).toHaveText('待确认 1')
  await entry.click()
  await expect(dialog.getByText('补录', { exact: true })).toBeVisible()
  await expect(dialog.getByText('补录成交 2 条')).toBeVisible()
  await dialog.getByRole('button', { name: '查看并处理…' }).click()
  const batches = page.getByRole('dialog', { name: '待确认的补录' })
  await expect(batches.getByText('2 笔成交')).toBeVisible()
  await batches.getByRole('button', { name: '接受' }).click()
  await expect(entry).toBeHidden()
})
