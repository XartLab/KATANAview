// SPDX-License-Identifier: AGPL-3.0-only
import type { PineStrategy } from '@katanaview/pine-wasm'
import type {
  BacktestExitReason,
  BacktestFill,
  BacktestResult,
  BacktestTrade,
} from '../../connections/sources/research'

// Pine 策略的回测结果 → 策略报告用的形状（BacktestResult，同本机服务回的那份；#2151 第 2 步）。
// 信号号：Pine 的进出场写的是名字（strategy.entry("L", …) 的 "L"），报告与标记写名字、按出现的先后编号。
// 成交（fills）由交易拆出：进场一笔、已平的再出场一笔；已平交易的手续费是进出两笔合计，引擎没分开给，整笔记在出场那一笔上。
// 保证金与亏光（引擎里做，规则见 docs/architecture/adr/0066-pine-margin-and-ruin.md）：引擎强平的出场单叫 "Margin call"，权益到 0 平仓的叫 "Ruined"，
// 记成出场原因 margin-call / ruined（信号名照写，报告与标记上看得到）；资金不够没成交的入场单记成 skipped 的 no-cash；亏光交 ruined（同脚本策略那一路）。
// 最大回撤在报告里是 ≤ 0（同 reportStats），引擎给的是正的金额，这里取负。

const CLOSE_ENTRY = 'Close entry(s) order '
const MARGIN_CALL = 'Margin call'
const RUINED = 'Ruined'

const exitReason = (id: string | null): BacktestExitReason | undefined =>
  id === MARGIN_CALL ? 'margin-call' : id === RUINED ? 'ruined' : id?.startsWith(CLOSE_ENTRY) ? 'signal' : undefined

export type PineBacktest = { result: BacktestResult; signals: string[] }

export function toBacktest(strategy: PineStrategy): PineBacktest {
  const signals: string[] = []
  const index = (name: string) => {
    const known = signals.indexOf(name)
    if (known >= 0) return known
    signals.push(name)
    return signals.length - 1
  }
  // 引擎给平仓单起的名字：strategy.close("L") 是 "Close entry(s) order L"，名字就是 L；strategy.close_all() 是 "Close position order"，
  // 没有信号名（报告与标记写「平仓」）。别的（出场单 strategy.exit 的 id 等）原样当信号名。
  const exitName = (id: string | null): number | null => {
    if (id === null || id === 'Close position order') return null
    return index(id.startsWith(CLOSE_ENTRY) ? id.slice(CLOSE_ENTRY.length) : id)
  }
  const trades: BacktestTrade[] = strategy.trades.map((trade, position) => ({
    id: position,
    pine: { order: trade.entry_sequence, entry: trade.entry_point, exit: trade.exit_point },
    side: trade.long ? 'long' : 'short',
    signal: index(trade.entry_id),
    exitSignal: exitName(trade.exit_id),
    ...(trade.entry_comment ? { entryComment: trade.entry_comment } : {}),
    ...(trade.exit_comment ? { exitComment: trade.exit_comment } : {}),
    ...(exitReason(trade.exit_id) ? { exitReason: exitReason(trade.exit_id)! } : {}),
    entryBar: trade.entry_bar,
    entryTime: trade.entry_time,
    entryPrice: trade.entry_price,
    exitBar: trade.exit_bar,
    exitTime: trade.exit_time,
    exitPrice: trade.exit_price,
    quantity: trade.quantity,
    commission: trade.commission,
    pnl: trade.profit,
    maxRunup: trade.max_runup,
    maxDrawdown: -trade.max_drawdown,
    open: trade.exit_bar === null,
  }))
  const fills: BacktestFill[] = trades.flatMap((trade) => {
    const closed = !trade.open
    const entry: BacktestFill = {
      bar: trade.entryBar,
      time: trade.entryTime,
      side: trade.side === 'long' ? 'buy' : 'sell',
      qty: trade.quantity,
      price: trade.entryPrice,
      commission: closed ? 0 : trade.commission,
      trade: trade.id,
      role: 'entry',
    }
    if (!closed) return [entry]
    return [
      entry,
      {
        bar: trade.exitBar!,
        time: trade.exitTime!,
        side: trade.side === 'long' ? 'sell' : 'buy',
        qty: trade.quantity,
        price: trade.exitPrice!,
        commission: trade.commission,
        trade: trade.id,
        role: 'exit',
      },
    ]
  })
  fills.sort((a, b) => a.bar - b.bar || (a.role === b.role ? a.trade - b.trade : a.role === 'exit' ? -1 : 1))
  // 权益有 null（非有限数）的位置沿用前一根；开头没有就用初始资金。
  let last = strategy.initial_capital
  const equity = strategy.equity.map((value) => (last = value ?? last))
  const { margin, ruin, rejected } = strategy
  const skipped = rejected.map(({ bar }) => ({ bar, reason: 'no-cash' as const }))
  return {
    result: {
      trades,
      ...(strategy.pending?.length ? { pending: strategy.pending } : {}),
      fills,
      equity,
      skipped,
      margin,
      ...(ruin ? { ruined: { bar: ruin.bar, short: ruin.short } } : {}),
    },
    signals,
  }
}
