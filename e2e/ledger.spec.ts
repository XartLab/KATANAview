import { expect, test, type Page } from '@playwright/test'

// 交易台账（#236，决策记录 0014）没有界面：在真页面里验证 window.katana.ledger 能补录、刷新后还在、
// 开着两个标签页时一边写另一边看得到。台账存在真的 IndexedDB 里，每个用例是全新的浏览器上下文。

const BTC = {
  ref: 'BTCUSDT.P@binance',
  kind: 'linear' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  qtyStep: '0.001',
}
const T0 = Date.UTC(2026, 9, 1)

async function openLedger(page: Page) {
  await page.goto('/ledger.html')
  await page.waitForFunction(() => window.katana?.ledger.status().status === 'ready')
}

test('agent-ledger-persists', async ({ page }) => {
  await openLedger(page)
  const accountId = await page.evaluate((spec) => {
    const api = window.katana!.ledger
    const account = api.action({ type: 'account.create', name: '手工', currency: 'USDT' }) as { id: string }
    api.action({ type: 'instrument.upsert', spec })
    return account.id
  }, BTC)

  // Agent 补录：先待确认，不进统计
  const added = await page.evaluate(
    ([account, t0]) =>
      window.katana!.ledger.action({
        type: 'trade.add',
        account: account as string,
        trades: [
          {
            instrument: 'BTCUSDT.P@binance',
            side: 'buy',
            qty: '2',
            price: '100',
            time: (t0 as number) + 60_000,
            fees: [{ kind: 'commission', amount: '0.4', currency: 'USDT' }],
          },
          { instrument: 'BTCUSDT.P@binance', side: 'sell', qty: '2', price: '101.5', time: (t0 as number) + 120_000 },
        ],
      }),
    [accountId, T0],
  )
  expect(added).toMatchObject({ ok: true, added: 2 })
  expect(await page.evaluate(() => window.katana!.ledger.read({ kind: 'matches' }))).toEqual([])

  // 「人」接受后才进统计
  await page.evaluate(
    (batch) => window.ledgerHarness.controller.ledgerAction({ type: 'batch.accept', batch }),
    (added as { batchId: string }).batchId,
  )
  const matches = () =>
    page.evaluate(() => window.katana!.ledger.read({ kind: 'matches' }) as { pnl: string; ticks: string }[])
  expect(await matches()).toMatchObject([{ pnl: '3', ticks: '15' }])

  // 刷新：记录、批次状态、派生都在（真的存进了 IndexedDB，不是内存）
  await page.reload()
  await page.waitForFunction(() => window.katana?.ledger.status().status === 'ready')
  expect(await page.evaluate(() => window.katana!.ledger.read({ kind: 'accounts' }))).toHaveLength(1)
  expect(await page.evaluate(() => window.katana!.ledger.read({ kind: 'trades' }))).toHaveLength(2)
  expect(await matches()).toMatchObject([{ pnl: '3', ticks: '15' }])
})

test('ledger-two-tabs', async ({ context }) => {
  const a = await context.newPage()
  await openLedger(a)
  const b = await context.newPage()
  await openLedger(b)
  await a.evaluate((spec) => {
    const api = window.katana!.ledger
    api.action({ type: 'account.create', name: '共享', currency: 'USDT' })
    api.action({ type: 'instrument.upsert', spec })
  }, BTC)
  // 另一个标签页经 BroadcastChannel 收到通知，从 IndexedDB 读到增量
  await expect.poll(() => b.evaluate(() => window.katana!.ledger.read({ kind: 'accounts' }).length)).toBe(1)
  const accountId = await b.evaluate(() => (window.katana!.ledger.read({ kind: 'accounts' })[0] as { id: string }).id)
  const result = await b.evaluate(
    ([account, t0]) =>
      window.katana!.ledger.action({
        type: 'trade.add',
        account: account as string,
        trades: [
          { instrument: 'BTCUSDT.P@binance', side: 'buy', qty: '1', price: '100', time: (t0 as number) + 60_000 },
        ],
      }),
    [accountId, T0],
  )
  expect(result).toMatchObject({ ok: true, added: 1 })
  await expect
    .poll(() => a.evaluate(() => window.katana!.ledger.read({ kind: 'trades', pending: true }).length))
    .toBe(1)
})
