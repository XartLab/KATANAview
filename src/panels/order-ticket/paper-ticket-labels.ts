// SPDX-License-Identifier: AGPL-3.0-only
// 中文标签改自 XartLab/KatanaUI 0.8.0 的 packages/react/gallery/patterns/order-to-confirmation.tsx，
// 对照 usage/OrderTicketUsage.tsx（MIT，Copyright (c) 2026 Curry，2026-12-22 读取，见 THIRD_PARTY_NOTICES.md）。
import type { OrderTicketLabels } from '@katana-ui/react/blocks'
import { t } from '@lingui/core/macro'

/** 渲染时取当前语言。数量单位由品种提供，股票、现货与合约共用这些标签。 */
export function paperTicketLabels(): OrderTicketLabels {
  return {
    action: t`开仓或平仓`,
    actions: {
      open: t({ message: '开仓', context: 'ticket action' }),
      close: t({ message: '平仓', context: 'ticket action' }),
    },
    side: t`方向`,
    buy: t`买入`,
    sell: t`卖出`,
    marginMode: t`保证金模式`,
    marginModes: { cross: t`全仓`, isolated: t`逐仓` },
    leverage: t`杠杆`,
    orderType: t`委托类型`,
    orderTypes: { limit: t`限价`, market: t`市价` },
    price: t`价格`,
    marketPrice: t`按市价`,
    best: t`最优价`,
    sizingMode: t`填法`,
    sizingModes: { cost: t`按成本`, quantity: t`按数量`, risk: t`按风险` },
    percent: t`占可用的比例`,
    available: t`可用`,
    maxOpen: { buy: t`可开多`, sell: t`可开空` },
    exits: t`止盈止损`,
    exitTemplate: t`出场模板`,
    noTemplate: t`不用模板`,
    takeProfit: t`止盈价`,
    stopLoss: t({ message: '止损价', context: 'ticket exit' }),
    custody: { venue: t`交易所托管`, local: t`本机触发` },
    exitUnits: {
      price: t`价格`,
      change: t`涨跌幅`,
      roe: t`收益率`,
      pnl: t`盈亏额`,
    } satisfies Required<NonNullable<OrderTicketLabels['exitUnits']>>,
    exitUnit: t`止盈止损的填法`,
    triggerPrice: t`触发价`,
    triggerPrices: { last: t`最新价`, mark: t`标记价格`, index: t`指数价格` },
    exitSides: { buy: t`多`, sell: t`空` },
    size: t`数量`,
    notional: t`订单价值`,
    margin: t`保证金`,
    fees: t`手续费（开 + 平）`,
    cost: t`总占用`,
    liquidation: t`强平价`,
    estimate: t`预估`,
    breakeven: t`保本价`,
    rewardRisk: t({ message: '盈亏比', context: 'ticket exit' }),
    averageAfter: t`成交后均价`,
    issues: {
      'below-min': t`不足最小下单量`,
      'exceeds-available': t`超过可用余额`,
      'no-stop': t`按风险算要先填止损价`,
      'stop-wrong-side': t`止损在盈利一侧`,
    },
    submit: { buy: t`开多`, sell: t`开空` },
    submitClose: { buy: t`平空`, sell: t`平多` },
    feeRate: t`费率`,
    calculator: t`计算器`,
    contractValue: t`单位委托价值`,
    maxBuyPrice: t`最高买价`,
    minSellPrice: t`最低卖价`,
    positionBuilder: t`仓位创建器`,
    transfer: t`划转资金`,
    help: t`委托类型说明`,
    stepUp: t`价格加一档`,
    stepDown: t`价格减一档`,
    hoveredPrice: t`悬停`,
  } satisfies Required<OrderTicketLabels>
}

/** 不能开空的品种（现货、股票）：没有「开多 / 开空」；卖出侧写现在能卖多少（数字写在标签里，见 replay-trading.css）。 */
export function spotTicketLabels(labels: OrderTicketLabels, sellable: string, unit: string): OrderTicketLabels {
  return { ...labels, maxOpen: { buy: t`可买`, sell: t`可卖 ${sellable} ${unit}` } }
}
