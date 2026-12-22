// SPDX-License-Identifier: AGPL-3.0-only
// 仅供设计白板。合成的委托和成交只存在这一页的内存里。
import { createLedger, createMemoryPort, type Ledger, type LedgerAction, type TradeInput } from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP, T0, trade, usdt, why } from '@katanaview/ledger/testing'

const ETH = ETH_PERP.ref

export async function createBook(): Promise<Ledger> {
  let serial = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 7 * 3600_000,
    newId: () => `demo-${++serial}`,
  })
  await ledger.ready
  const adapter = ledger.claimAdapter('account-board')
  function write(action: LedgerAction) {
    const result = adapter(action)
    if (!result.ok) throw new Error(why(result))
    return result
  }
  write({ type: 'instrument.upsert', spec: BTC_PERP })
  write({ type: 'instrument.upsert', spec: ETH_PERP })

  function seed(name: string, amount: string, fills: TradeInput[], working: TradeInput[]) {
    const { id: account } = write({ type: 'account.create', name, currency: 'USDT', source: 'sim' })
    if (!account) throw new Error('未生成演示账户编号')
    write({ type: 'cashflow.add', account, cashflows: [{ kind: 'deposit', time: T0, currency: 'USDT', amount }] })
    const { ids } = write({
      type: 'order.add',
      account,
      orders: [...fills, ...working].map(({ instrument, side, qty, price, time }, i) => ({
        instrument,
        side,
        qty,
        price,
        type: 'limit',
        createdAt: time - 60_000,
        ...(i < fills.length
          ? { state: 'filled' as const, filledQty: qty, avgPrice: price, endedAt: time }
          : { state: 'working' as const }),
      })),
    })
    if (!ids) throw new Error('未生成演示委托编号')
    write({ type: 'trade.add', account, trades: fills.map((fill, i) => ({ ...fill, orderId: ids[i] })) })
  }

  seed(
    'SIM-A',
    '75000',
    [
      // 复盘按空仓到空仓配对。各账户先走完五笔有盈有亏的交易，再开当前持仓。
      trade(4, 'buy', '0.10', '93750.2', { fees: [usdt('1.88')] }),
      trade(14, 'sell', '0.10', '94050.2', { fees: [usdt('1.88')] }),
      trade(18, 'sell', '2', '3431.56', { instrument: ETH, fees: [usdt('1.37')] }),
      trade(27, 'buy', '2', '3439.06', { instrument: ETH, fees: [usdt('1.38')] }),
      trade(32, 'sell', '0.05', '94060.8', { fees: [usdt('0.94')] }),
      trade(46, 'buy', '0.05', '93848.8', { fees: [usdt('0.94')] }),
      trade(51, 'sell', '2', '3435.08', { instrument: ETH, fees: [usdt('1.37')] }),
      trade(62, 'buy', '2', '3446.58', { instrument: ETH, fees: [usdt('1.38')] }),
      trade(67, 'buy', '0.04', '93950.5', { fees: [usdt('0.75')] }),
      trade(78, 'sell', '0.04', '94025.5', { fees: [usdt('0.75')] }),
      trade(90, 'buy', '0.30', '94120.5', { fees: [usdt('5.65')] }),
      trade(134, 'buy', '4', '3453.18', { instrument: ETH, fees: [usdt('2.76')] }),
      trade(196, 'buy', '0.12', '95241.2', { fees: [usdt('2.29')] }),
      trade(281, 'sell', '1', '3422.38', { instrument: ETH, fees: [usdt('0.68')] }),
      trade(355, 'sell', '0.10', '96200.5', { fees: [usdt('1.92')] }),
    ],
    [trade(375, 'sell', '0.12', '97800.0'), trade(387, 'buy', '1.5', '3378.50', { instrument: ETH })],
  )
  seed(
    'SIM-B',
    '25000',
    [
      trade(95, 'buy', '0.05', '94150.1', { fees: [usdt('0.94')] }),
      trade(105, 'sell', '0.05', '94010.1', { fees: [usdt('0.94')] }),
      trade(108, 'buy', '1', '3441.23', { instrument: ETH, fees: [usdt('0.69')] }),
      trade(121, 'sell', '1', '3454.27', { instrument: ETH, fees: [usdt('0.69')] }),
      trade(135, 'sell', '2', '3453.30', { instrument: ETH, fees: [usdt('1.38')] }),
      trade(167, 'buy', '2', '3448.30', { instrument: ETH, fees: [usdt('1.38')] }),
      trade(180, 'buy', '0.08', '95199.8', { fees: [usdt('1.52')] }),
      trade(192, 'sell', '0.08', '95079.8', { fees: [usdt('1.52')] }),
      trade(201, 'sell', '0.08', '95247.2', { fees: [usdt('1.52')] }),
      trade(228, 'buy', '0.08', '95389.4', { fees: [usdt('1.53')] }),
      trade(240, 'sell', '0.12', '95612.6', { fees: [usdt('2.29')] }),
      trade(263, 'sell', '3', '3429.48', { instrument: ETH, fees: [usdt('2.06')] }),
      trade(311, 'buy', '0.04', '95930.6', { fees: [usdt('0.77')] }),
      trade(337, 'sell', '1', '3422.17', { instrument: ETH, fees: [usdt('0.68')] }),
      trade(362, 'buy', '0.50', '3419.48', { instrument: ETH, fees: [usdt('0.34')] }),
    ],
    [trade(391, 'buy', '0.06', '95180.5'), trade(407, 'sell', '0.8', '3448.80', { instrument: ETH })],
  )
  return ledger
}
