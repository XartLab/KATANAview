// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import { createLedger } from '@katanaview/ledger'
import { auditAction, auditFills } from '../../packages/execution/src/fill-audit.ts'
import { openTradingStore } from '../../packages/service/src/trading/store.ts'

// 仅在测试服务停止期间给本用例的模拟台账追加一份独立的成交回单，不改原始委托或成交。
export async function compareSimFills(dir: string, account: string) {
  const store = openTradingStore({ path: join(dir, 'trading.sqlite') })
  const ledger = createLedger({ now: Date.now, externalPlaybooks: true, open: async () => store.ledgerPort })
  try {
    await ledger.ready
    const mirror = ledger.accountById(account)
    if (mirror?.source !== 'sim' || mirror.external?.ref !== 'engine:SIM-PORTFOLIO:demo')
      throw Error('不是隔离模拟账户')
    const clientId = 'CN-16-2'
    const order = ledger
      .ordersView(account)
      .find((row) => row.exchangeOrderId === clientId && row.instrument === '605990.XSHG')
    const trade =
      order &&
      Array.from(ledger.snapshot().trades.values()).find((row) => row.orderId === order.id && row.kind === 'fill')
    if (!trade?.execId || trade.accountId !== account) throw Error('缺子单成交')
    const { instrument, side, qty, price, time, execId } = trade
    const at = Date.now()
    const reported = {
      instrument,
      side,
      qty,
      price,
      time,
      execId,
      exchangeOrderId: clientId,
      fee: { amount: '-7', currency: 'CNY' },
      liquidity: null,
    }
    const from = time - 5000
    const run = auditFills(
      {
        from,
        to: time,
        mark: time,
        edge: from,
        endpoint: 'sim/fills',
        gaps: [],
        fills: [
          reported,
          { ...reported, execId: 'sim-missing', qty: '100', time: time - 1500, exchangeOrderId: 'CN-16-1', fee: null },
        ],
      },
      {
        trade: (symbol, id) => ledger.tradeByExec(account, symbol, id),
        known: (symbol) => symbol === instrument,
        rejected: new Map(),
        hedge: false,
        checkedTo: from,
        first: false,
        baseAt: 0,
        previous: [],
        orders: [],
        ordersFrom: from,
        bookedOf: () => null,
        added: 0,
        at,
      },
    )
    const saved = ledger.claimAdapter('engine')(auditAction(account, run))
    if (!saved.ok) throw Error(JSON.stringify(saved.message))
    await ledger.flush()
    return run.diffs.map((row) => row.kind)
  } finally {
    ledger.close()
    store.close()
  }
}
