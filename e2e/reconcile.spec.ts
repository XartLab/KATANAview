// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 对账与盈亏结构面板（#1952）：真页面里，台账里一个 OKX 账户有三笔成交，交易所那边的成交由 reconcileTrades（对账的纯函数）比出对账记录写进台账，
// 面板读台账画出来。故意让一笔手续费不一致、交易所多出一笔：用户看到「差 … · 2 笔没对上」，盈亏结构里「没对上」是斜纹柱，点开后对账列表里两条差异各写清哪边少了什么；
// 再给一组全对上的：显示勾，没有「没对上」那根。
// 对账记录经测试台的台账写入口直接写（账户连接与成交快照的触发在 src/ledger/reconcile-runner.test.ts 里测，那里是真的账户通道形状的假数据）。

const NOW = Date.UTC(2026, 9, 8, 12)
const SPEC = {
  ref: 'BTCUSDT.OKX',
  kind: 'spot' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
  allowShort: false,
}

type Their = { execId: string; side: 'buy' | 'sell'; qty: string; price: string; time: number; feeAmount: string }

/** 台账里 OKX 账户的三笔成交；交易所那边的成交按 theirs 给，比出对账记录写进台账。 */
async function seed(page: Page, theirs: readonly Their[], coveredHoursAgo = 24) {
  await page.evaluate(
    async ({ spec, theirs, now, covered }) => {
      const h = window.panelHarness
      await h.ledger.ready
      const adapter = h.ledger.claimAdapter('e2e')
      const made = adapter({
        type: 'account.create',
        name: 'OKX 模拟盘',
        source: 'live',
        currency: 'USDT',
        external: { provider: 'okx', ref: 'okx:1:demo' },
      }) as { ok: true; id: string }
      adapter({ type: 'instrument.upsert', spec })
      const ours = [
        {
          execId: 't1',
          side: 'buy',
          qty: '1',
          price: '100',
          time: now - 5 * 3600_000,
          fees: [{ kind: 'commission', amount: '0.5', currency: 'USDT' }],
        },
        {
          execId: 't2',
          side: 'sell',
          qty: '1',
          price: '110',
          time: now - 4 * 3600_000,
          fees: [{ kind: 'commission', amount: '0.5', currency: 'USDT' }],
        },
        {
          execId: 't3',
          side: 'buy',
          qty: '1',
          price: '105',
          time: now - 3 * 3600_000,
          fees: [{ kind: 'commission', amount: '0.5', currency: 'USDT' }],
        },
      ].map((trade) => ({ ...trade, instrument: spec.ref }))
      adapter({ type: 'trade.add', account: made.id, trades: ours } as never)
      const stored = h.ledger.queryAll({ kind: 'trades', account: made.id }) as never[]
      const run = h.reconcileTrades({
        from: now - 24 * 3600_000,
        to: now,
        ours: stored,
        theirs: theirs.map((fill) => ({
          execId: fill.execId,
          instrument: spec.ref,
          side: fill.side,
          qty: fill.qty,
          price: fill.price,
          time: fill.time,
          fee: { kind: 'commission', amount: fill.feeAmount, currency: 'USDT' },
        })),
        coveredFrom: now - covered * 3600_000,
        unverifiable: 0,
        at: now,
        endpoint: 'okx:fills',
      })
      adapter({ type: 'reconcile.add', account: made.id, runs: [run] })
    },
    { spec: SPEC, theirs, now: NOW, covered: coveredHoursAgo },
  )
}

const matching: Their[] = [
  { execId: 't1', side: 'buy', qty: '1', price: '100', time: NOW - 5 * 3600_000, feeAmount: '0.5' },
  { execId: 't2', side: 'sell', qty: '1', price: '110', time: NOW - 4 * 3600_000, feeAmount: '0.5' },
  { execId: 't3', side: 'buy', qty: '1', price: '105', time: NOW - 3 * 3600_000, feeAmount: '0.5' },
]

test('有差异：状态行写差额与笔数，「没对上」是斜纹柱，点开后列表写清哪边少了哪条', async ({ page }) => {
  await openPanel(page, { kind: 'reconcile', symbol: null, time: NOW, width: 1100, height: 520 })
  await seed(page, [
    { ...matching[0], feeAmount: '0.92' },
    matching[1],
    matching[2],
    { execId: 't9', side: 'sell', qty: '2', price: '120', time: NOW - 2 * 3600_000, feeAmount: '0.3' },
  ])
  const panel = page.locator('body')
  await expect(panel.getByRole('status')).toHaveText('差 0.42 USDT · 2 笔没对上')

  const hatch = panel.getByRole('button', { name: '没对上，点开看对账列表' })
  await expect(hatch).toBeVisible()
  const box = await hatch.boundingBox()
  expect(box!.width).toBeGreaterThan(8)
  expect(box!.height).toBeGreaterThan(4)
  // 斜纹：背景是重复的斜线渐变，不是纯色
  await expect(hatch).toHaveCSS('background-image', /repeating-linear-gradient/)
  // 记录比的区间写明；差额不含整笔多出的那笔
  await expect(panel.locator('.kc-rc-range')).toHaveText('比了 10-07 至 10-08（UTC） · 差额不含整笔多出或少了的成交')
  await expect(panel.locator('.kc-rc-meta')).toHaveText('RECONCILE · OKX 模拟盘 · 今日 · UTC')
  // 有数的柱占主体：到手那一根比没数的占位槽（资金费）宽得多，占位槽里只有说明、没有柱子
  const dataBar = await panel.locator('[data-column="take-home"] .kc-rc-bar').boundingBox()
  const slot = await panel.locator('[data-column="funding"]').boundingBox()
  expect(dataBar!.width).toBeGreaterThan(slot!.width)
  await expect(panel.locator('[data-column="funding"] .kc-rc-bar')).toHaveCount(0)
  await expect(panel.locator('[data-column="floating"]')).toContainText('没有现价')
  // 资金费、账户实际两层没实装，写明，不画假数
  await expect(panel.locator('[data-column="funding"]')).toContainText('未实装')
  await expect(panel.locator('[data-column="actual"]')).toContainText('未实装')

  await hatch.click()
  const rows = panel.getByRole('row').filter({ has: page.getByRole('cell') })
  await expect(rows).toHaveCount(4)
  const fee = rows.filter({ hasText: '手续费：KATANA 0.5，OKX 0.92' })
  await expect(fee).toHaveCount(1)
  await expect(fee).toContainText('BTCUSDT.OKX')
  const missing = rows.filter({ hasText: 'KATANA 少了这一笔' })
  await expect(missing).toHaveCount(1)
  await expect(missing).toContainText('卖 2 @ 120')
  await expect(rows.filter({ hasText: '✓' })).toHaveCount(2)
})

test('全对上：状态行打勾，没有「没对上」那根斜纹柱', async ({ page }) => {
  await openPanel(page, { kind: 'reconcile', symbol: null, time: NOW, width: 1100, height: 520 })
  await seed(page, matching)
  const panel = page.locator('body')
  await expect(panel.getByRole('status')).toHaveText('✓ 跟 OKX 对上了')
  await expect(panel.getByRole('button', { name: '没对上，点开看对账列表' })).toHaveCount(0)
  await expect(panel.locator('[data-column="mismatch"]')).toContainText('✓ 对上了')
})

test('没连交易所账户：空态给下一步，不放样本', async ({ page }) => {
  await openPanel(page, { kind: 'reconcile', symbol: null, time: NOW, width: 1100, height: 520 })
  const panel = page.locator('body')
  await expect(panel.getByText('还没有连接交易所账户')).toBeVisible()
  await expect(panel.getByRole('button', { name: '连接交易账户' })).toBeVisible()
})

test('选「本月」：记录只比了最近一段，状态行不能整月说对上了，写出比过的区间', async ({ page }) => {
  await openPanel(page, {
    kind: 'reconcile',
    symbol: null,
    time: NOW,
    width: 1100,
    height: 520,
    settings: { window: 'month' },
  })
  await seed(page, matching)
  const panel = page.locator('body')
  await expect(panel.getByRole('status')).toHaveText('✓ 10-07 至 10-08 这段跟 OKX 对上了')
  await expect(panel.locator('.kc-rc-range')).toHaveText('比了 10-07 至 10-08（UTC） · 所选时间窗更长，更早的成交没比')
})

test('没比过：交易所数据没覆盖到有成交的那段，显示「没法对」，不打勾', async ({ page }) => {
  await openPanel(page, { kind: 'reconcile', symbol: null, time: NOW, width: 1100, height: 520 })
  await seed(page, [], 2)
  const panel = page.locator('body')
  await expect(panel.getByRole('status')).toContainText('没法说对没对上')
  await expect(panel.getByRole('status')).not.toContainText('✓')
  await expect(panel.locator('[data-column="mismatch"]')).toContainText('没法对')
  await expect(panel.locator('[data-column="arrival"]')).toContainText('无下单时刻价格')
})
