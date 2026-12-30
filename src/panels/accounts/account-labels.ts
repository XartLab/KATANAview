// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 取自 XartLab/KatanaUI 0a7c4963 的 gallery/usage/{AccountEquity,PositionsTable,OrdersTable}Usage.tsx。
// Copyright (c) 2026 Curry，许可见 design/account-board/LICENSE-katanaui。2026-12-22 经白板账户稿移入。
import { t } from '@lingui/core/macro'
import type { AccountEquityLabels, OrdersTableLabels, PositionsTableLabels } from '@katana-ui/react/blocks'

/** zone：表头写的时区名（表里时间按它换算）。 */
export function accountLabels(zone: string) {
  const EQUITY_LABELS: AccountEquityLabels = {
    region: t`账户权益`,
    equity: t`总权益`,
    available: t`可用`,
    usedMargin: t`占用保证金（含挂单）`,
    unrealizedPnl: t`未实现盈亏`,
    marginRatio: t`保证金占用率`,
    level: { safe: t`安全`, warn: t`警告`, danger: t`危险` },
    threshold: (level, value, direction) =>
      `${level === 'warn' ? t`警告` : t`危险`} ${direction === 'higher' ? '≥' : '≤'} ${value}%`,
    curve: t`近 48 个周期权益`,
  }

  const POSITIONS_LABELS: PositionsTableLabels = {
    list: t`仓位`,
    columns: {
      symbol: t`品种`,
      side: t`方向`,
      quantity: t`数量`,
      entry: t`开仓均价`,
      mark: t`现价`,
      liquidation: t`强平价`,
      distance: t`强平距离`,
      pnl: t`未实现盈亏`,
      margin: t`保证金 / 杠杆`,
      actions: t`操作`,
    },
    side: { long: t`多`, short: t`空` },
    close: t`平仓`,
    tpsl: t`止盈止损`,
    closeFor: (position) => t`平仓 ${position.symbol} ${position.side === 'long' ? t`多` : t`空`}`,
    tpslFor: (position) => t`设置止盈止损 ${position.symbol}`,
    risk: { warn: t`接近强平`, danger: t`极近强平` },
    totals: {
      label: t`合计`,
      count: (count) => t`${count} 个持仓`,
      pnl: t`未实现盈亏`,
      margin: t`保证金`,
      atRisk: (count) => t`${count} 个接近强平`,
    },
    empty: t`没有持仓`,
  }

  const ORDERS_LABELS: OrdersTableLabels = {
    list: t`当前订单`,
    columns: {
      symbol: t`品种`,
      side: t`方向`,
      type: t`类型`,
      price: t`价格`,
      quantity: t`数量`,
      filled: t`已成交`,
      status: t`状态`,
      time: t`时间（${zone}）`,
      actions: t`操作`,
    },
    side: { buy: t`买`, sell: t`卖` },
    // 后两项是仓位的止盈止损单，account-data.ts 给
    type: Object.assign(
      { limit: t`限价`, market: t`市价`, conditional: t`条件` },
      { takeProfit: t`止盈`, stopLoss: t`止损` },
    ),
    status: { open: t`挂单`, partial: t`部分成交`, pending: t`待触发`, canceling: t`撤单中` },
    cancel: t`撤单`,
    cancelFor: (order) => t`撤单 ${order.symbol} ${order.id}`,
    amendFor: (order) => t`改价 ${order.symbol} ${order.id}`,
    amendInput: (order) => t`${order.symbol} 新价格`,
    amendInvalid: t`价格要大于 0`,
    cancelAll: t`全部撤单`,
    summary: (count) => t`${count} 张委托`,
    empty: t`没有委托`,
  }

  return { EQUITY_LABELS, POSITIONS_LABELS, ORDERS_LABELS }
}
