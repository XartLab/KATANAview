// SPDX-License-Identifier: AGPL-3.0-only
import { createFakeReplayPort, createTestTrading, rawPrint } from '@katanaview/execution/testing'
import type { Order, Trade } from '@katanaview/ledger'
import type { RfqQuote, RfqRequest } from './model.ts'

export type Receipt = {
  request: string
  symbol: string
  side: string
  provider: string
  quote: string
  version: number
  order: Order
  trade: Trade
}

const instrumentOf = (r: RfqRequest) => r.symbol.replace('/', '') + '@rfq'

/** 核对网关与台账的关联，不能用前端提供的价格或流水生成成交。 */
export function verifyReceipt(r: RfqRequest, receipt: Receipt) {
  const q = r.quotes.find((item) => item.id === r.selected)
  const { order, trade } = receipt
  if (
    !q ||
    q.reason ||
    receipt.request !== r.id ||
    receipt.symbol !== r.symbol ||
    receipt.side !== r.side ||
    receipt.quote !== q.id ||
    receipt.provider !== q.provider ||
    receipt.version !== q.version ||
    !order.id ||
    !trade.id ||
    !order.accountId ||
    trade.orderId !== order.id ||
    order.accountId !== trade.accountId ||
    order.comment !== q.id ||
    order.state !== 'filled' ||
    trade.kind !== 'fill' ||
    trade.side !== r.side ||
    order.side !== r.side ||
    order.instrument !== instrumentOf(r) ||
    trade.instrument !== order.instrument ||
    Number(order.qty) !== r.qty ||
    Number(trade.qty) !== r.qty ||
    Number(order.filledQty) !== r.qty ||
    Number(order.price) !== (r.side === 'buy' ? q.ask : q.bid) ||
    Number(trade.price) !== Number(order.price) ||
    !(trade.time >= r.createdAt && trade.time < q.expiresAt)
  ) {
    throw new Error('询价与回放网关回执不一致，请核实')
  }
}

/** 每笔询价使用独立回放账户，不接 paper 或外部场所。 */
export async function replay(
  r: RfqRequest,
  q: RfqQuote,
  at: number,
  locked: boolean,
  onOrder: (order: Order) => void,
): Promise<Receipt> {
  const tape = createFakeReplayPort()
  const instrument = instrumentOf(r)
  const sim = await createTestTrading({
    now: () => at,
    replay: tape.port,
    specFor: (ref) =>
      ref === instrument
        ? {
            ref,
            kind: 'spot',
            base: r.symbol.split('/')[0],
            quote: 'USD',
            tickSize: '1',
            contractSize: '1',
            qtyStep: '0',
          }
        : null,
  })
  try {
    tape.start(1, at - 2)
    const opened = sim.gateway.openReplayAccount({ name: 'RFQ', currency: 'USD', instrument, commissionRate: '0' })
    if (!opened.ok || !opened.id) throw new Error('无法初始化回放账户')
    const account = opened.id
    sim.gateway.setLocked(locked)
    const qty = r.qty.toFixed(8)
    const price = r.side === 'buy' ? q.ask : q.bid
    if (r.side === 'sell') {
      // 现货不能裸卖。先通过同一网关准备等量现货，回执只取询价委托对应的成交。
      const seed = sim.gateway.place({ account, instrument, side: 'buy', qty, type: 'market' }, 'ui')
      if (!seed.ok) throw new Error('无法准备回放现货余额')
      tape.feed(instrument, [rawPrint(at - 1, price, r.qty)])
    }
    const placed = sim.gateway.place(
      // 报价号同时含原询价号、报价方与版本，让网关写入的委托本体也可核对来源。
      { account, instrument, side: r.side, qty, type: 'limit', price: String(price), comment: q.id },
      'ui',
    )
    if (!placed.ok || !placed.id) throw new Error('回放网关拒绝询价委托')
    const working = (sim.ledger.query({ kind: 'orders', account }) as Order[]).find((item) => item.id === placed.id)
    if (!working) throw new Error('回放网关没有返回委托')
    onOrder(working)
    // 回放限价单需穿价才成交；成交价由已有撮合引擎确定。
    tape.feed(instrument, [rawPrint(at, price + (r.side === 'buy' ? -1 : 1), r.qty)])
    const order = (sim.ledger.query({ kind: 'orders', account }) as Order[]).find((item) => item.id === placed.id)
    const trade = (sim.ledger.query({ kind: 'trades', account }) as Trade[]).find((item) => item.orderId === placed.id)
    if (!order || !trade) throw new Error('回放台账缺少询价委托或成交')
    const receipt = {
      request: r.id,
      symbol: r.symbol,
      side: r.side,
      provider: q.provider,
      quote: q.id,
      version: q.version,
      order,
      trade,
    }
    verifyReceipt(r, receipt)
    return receipt
  } finally {
    sim.close()
  }
}
