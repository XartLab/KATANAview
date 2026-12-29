// SPDX-License-Identifier: AGPL-3.0-only
import { emptyRecords } from '@katanaview/ledger'

// J07 只读模拟台账。另置同账户、同品种、同方向且无父号的成交，防止错误归并。
export function orderProgressRecords(full: ReadonlySet<string>, now: number) {
  const records = emptyRecords()
  const markets = [
    {
      k: 'cn',
      name: 'A股 · 模拟',
      ref: '600000.XSHG',
      kind: 'stock',
      base: '600000',
      quote: 'CNY',
      tick: '0.01',
      total: '1000',
      step: '100',
      bid: '9.99',
      ask: '10.01',
      avg: '10.01',
      fee: '5',
    },
    // As in engineReport(), Quantity here is *base* quantity, after the 0.01 multiplier.
    {
      k: 'perp',
      name: 'Crypto · 模拟',
      ref: 'BTCUSDT-PERP.OKX',
      kind: 'linear',
      base: 'BTC',
      quote: 'USDT',
      tick: '0.1',
      total: '0.1',
      step: '0.01',
      bid: '59999.9',
      ask: '60000.1',
      avg: '60006',
      fee: '0.3',
    },
  ] as const
  const meta = { rev: 0, deletedAt: null }
  for (const { k, name, ref, kind, base, quote, tick, total, step, bid, ask, avg, fee } of markets) {
    const count = full.has(k) ? 10 : 5
    const start = now - 600_000 + (k === 'perp' ? 1000 : 0)
    const accountId = k + '-sim'
    const origin = 'adapter:offline-test'
    const batchId = k + '-fixture'
    const common = { ...meta, accountId, instrument: ref, batchId, origin } as const
    const parentId = k + '-parent'
    const intentId = k + '-intent'
    records.accounts.push({
      ...meta,
      id: accountId,
      name,
      source: 'sim',
      currency: quote,
      positionMode: 'netting',
      costMethod: 'fifo',
      external: null,
      archivedAt: null,
      createdAt: start - 60000,
    })

    records.instruments.push({
      ...meta,
      ref,
      kind,
      base,
      quote,
      tickSize: tick,
      contractSize: '1',
      qtyStep: step,
      allowShort: kind === 'linear',
    })
    const request = { side: 'buy', type: 'market', qty: total, price: null, stopPrice: null } as const
    records.intents.push({
      ...common,
      id: intentId,
      time: start - 10,
      by: 'strategy',
      agent: null,
      approvedBy: null,
      approvedAt: null,
      strategyId: 'TWAP',
      strategyVersionId: null,
      verdict: 'allowed',
      rulesHit: [],
      request: { ...request, reduceOnly: false },
      arrival: { time: start - 10, bid, ask, last: null, source: 'book' },
      plan: null,
    })
    const order = { ...common, ...request, by: 'strategy', tif: null, exchangeOrderId: null } as const
    // A synthetic parent never has a separate venue fill. Completion comes from the children.
    records.orders.push({
      ...order,
      id: parentId,
      intentId,
      state: count === 10 ? 'filled' : 'working',
      filledQty: '0',
      avgPrice: null,
      createdAt: start,
      endedAt: count === 10 ? start + count * 30000 + 200 : null,
      comment: 'TWAP · ' + base,
    })
    // A flat engine-style order with the same side, quantity, instrument and account must not be grouped.
    for (let i = 0; i <= count; i++) {
      const id = k + (i ? '-slice-' + i : '-unlinked')
      const createdAt = start + (i || -1) * 30000
      const time = createdAt + 100
      records.orders.push({
        ...order,
        id,
        qty: step,
        state: 'filled',
        filledQty: step,
        avgPrice: avg,
        createdAt,
        endedAt: time,
        exchangeOrderId: 'SIM-' + id,
        comment: i ? 'TWAP · ' + i : 'Engine · 模拟',
        ...(i ? { parentId } : {}),
        events: [
          { time: createdAt, kind: 'sent', note: '' },
          { time: createdAt + 10, kind: 'ack', note: 'SIM-' + id },
          { time, kind: 'filled', note: '' },
        ],
      })
      records.trades.push({
        ...common,
        id: 'fill-' + id,
        kind: 'fill',
        side: 'buy',
        qty: step,
        price: avg,
        time,
        seq: records.trades.length + 1,
        execId: 'exec-' + id,
        orderId: id,
        fees: [{ kind: 'commission', amount: fee, currency: quote }],
        liquidity: 'taker',
        positionSide: null,
        effectHint: null,
        note: '',
        playbookId: null,
        dedupeKey: 'exec-' + id,
      })
    }
    const ids = {
      intents: [intentId],
      orders: [parentId, k + '-unlinked', ...Array.from({ length: count }, (_, i) => k + '-slice-' + (i + 1))],
      trades: [
        'fill-' + k + '-unlinked',
        ...Array.from({ length: count }, (_, i) => 'fill-' + k + '-slice-' + (i + 1)),
      ],
      cashflows: [],
      strategyVersions: [],
      accountSnapshots: [],
      reconcileRuns: [],
    }
    records.batches.push({
      ...meta,
      id: batchId,
      accountId,
      origin,
      time: start + count * 30000 + 300,
      actionType: 'offline.fixture',
      state: 'applied',
      added: ids.orders.length + ids.trades.length + 1,
      skipped: 0,
      file: null,
      ids,
    })
  }
  return records
}
