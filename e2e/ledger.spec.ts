// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'

// 交易台账（#236，决策记录 0014）没有界面：在真页面里验证 window.katana.ledger 能补录、刷新后还在、
// 开着两个标签页时一边写另一边看得到。台账存在真的 IndexedDB 里，每个用例是全新的浏览器上下文。

const BTC = {
  ref: 'BTCUSDT-PERP.BINANCE',
  kind: 'linear' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  qtyStep: '0.001',
}
const T0 = Date.UTC(2026, 9, 1)

async function openLedger(page: Page) {
  await page.goto('/ledger.html')
  await page.waitForFunction(() => window.agent?.ledger.status().status === 'ready')
}

/** Agent 开账户、加品种：权限是「先问」，两个都进待确认；返回两次调用的状态。 */
const agentSetsUp = (page: Page, name = '手工') =>
  page.evaluate(
    ([account, spec]) => {
      const api = window.agent!.ledger
      return [
        (api.action({ type: 'account.create', name: account as string, currency: 'USDT' }) as { status?: string })
          .status,
        (api.action({ type: 'instrument.upsert', spec: spec as never }) as { status?: string }).status,
      ]
    },
    [name, BTC] as const,
  )

/** 「人」在界面里接受全部待确认的动作（测试页没有界面，用控制器扮演）。 */
const humanAcceptsProposals = (page: Page) =>
  page.evaluate(() => {
    const { proposals } = window.ledgerHarness.controller
    for (const item of proposals.store.state.items) if (item.state === 'pending') proposals.accept(item.id)
  })

test('agent-ledger-persists', async ({ page }) => {
  await openLedger(page)
  // 开账户、加品种也要人确认（权限是「先问」，决策记录 0018）：Agent 提交后台账里还没有，「人」接受后才有
  const asked = await agentSetsUp(page)
  expect(asked).toEqual(['pending', 'pending'])
  expect(await page.evaluate(() => window.agent!.ledger.read({ kind: 'accounts' }))).toEqual([])
  await humanAcceptsProposals(page)
  const accountId = await page.evaluate(() => (window.agent!.ledger.read({ kind: 'accounts' })[0] as { id: string }).id)

  // Agent 补录：先待确认，不进统计
  const added = await page.evaluate(
    ([account, t0]) =>
      window.agent!.ledger.action({
        type: 'trade.add',
        account: account as string,
        trades: [
          {
            instrument: 'BTCUSDT-PERP.BINANCE',
            side: 'buy',
            qty: '2',
            price: '100',
            time: (t0 as number) + 60_000,
            fees: [{ kind: 'commission', amount: '0.4', currency: 'USDT' }],
          },
          {
            instrument: 'BTCUSDT-PERP.BINANCE',
            side: 'sell',
            qty: '2',
            price: '101.5',
            time: (t0 as number) + 120_000,
          },
        ],
      }),
    [accountId, T0],
  )
  expect(added).toMatchObject({ ok: true, added: 2 })
  expect(await page.evaluate(() => window.agent!.ledger.read({ kind: 'matches' }))).toEqual([])

  // 「人」接受后才进统计
  await page.evaluate(
    (batch) => window.ledgerHarness.controller.ledgerAction({ type: 'batch.accept', batch }),
    (added as { batchId: string }).batchId,
  )
  const matches = () =>
    page.evaluate(() => window.agent!.ledger.read({ kind: 'matches' }) as { pnl: string; ticks: string }[])
  expect(await matches()).toMatchObject([{ pnl: '3', ticks: '15' }])

  // 刷新：先等排着的落盘做完（台账改内存立刻生效、IndexedDB 异步写，刷新抢在写入前会丢；#1560）
  await page.evaluate(() => window.ledgerHarness.flush())
  // 记录、批次状态、派生都在（真的存进了 IndexedDB，不是内存）
  await page.reload()
  await page.waitForFunction(() => window.agent?.ledger.status().status === 'ready')
  expect(await page.evaluate(() => window.agent!.ledger.read({ kind: 'accounts' }))).toHaveLength(1)
  expect(await page.evaluate(() => window.agent!.ledger.read({ kind: 'trades' }))).toHaveLength(2)
  expect(await matches()).toMatchObject([{ pnl: '3', ticks: '15' }])
})

test('ledger-two-tabs', async ({ context }) => {
  const a = await context.newPage()
  await openLedger(a)
  const b = await context.newPage()
  await openLedger(b)
  await agentSetsUp(a, '共享')
  await humanAcceptsProposals(a)
  // 另一个标签页经 BroadcastChannel 收到通知，从 IndexedDB 读到增量
  await expect.poll(() => b.evaluate(() => window.agent!.ledger.read({ kind: 'accounts' }).length)).toBe(1)
  const accountId = await b.evaluate(() => (window.agent!.ledger.read({ kind: 'accounts' })[0] as { id: string }).id)
  const result = await b.evaluate(
    ([account, t0]) =>
      window.agent!.ledger.action({
        type: 'trade.add',
        account: account as string,
        trades: [
          { instrument: 'BTCUSDT-PERP.BINANCE', side: 'buy', qty: '1', price: '100', time: (t0 as number) + 60_000 },
        ],
      }),
    [accountId, T0],
  )
  expect(result).toMatchObject({ ok: true, added: 1 })
  await expect.poll(() => a.evaluate(() => window.agent!.ledger.read({ kind: 'trades', pending: true }).length)).toBe(1)
})
