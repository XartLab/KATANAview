// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { OrderTicketBody } from './OrderTicketBody'
import { ORDER_TYPES } from '../kit/order-ticket-model'
import { UNIT_NAMES } from '../kit/order-ticket-qty'
import { groupTool, symbolTool } from '../kit/common-tools'

// 下单面板：目录「终端」组的「下单面板」（OpenMarket Trade 面板；默认数量照 TradingView Replay Trading，#253；排版与默认限价照 OKX 下单区，2026-12-18）。
// 类型和数量是面板设置（下次打开还在）；数量空着是用品种的默认（1，外汇 1000）。

const fields: FieldSpec[] = [
  { key: 'type', label: msg`订单类型`, tab: 'order', type: 'enum', default: 'limit', options: ORDER_TYPES },
  {
    key: 'qty',
    label: msg`数量`,
    tab: 'order',
    type: 'text',
    default: '',
    maxLength: 24,
    placeholder: msg`默认`,
    tip: msg({
      message: '空着是品种的默认数量。写的是下面「数量单位」里选的单位的数，要是十进制数',
      context: 'tooltip',
    }),
  },
  { key: 'qtyUnit', label: msg`数量单位`, tab: 'order', type: 'enum', default: 'contract', options: UNIT_NAMES },
  // 照 TradingView 下单面板 ⋮ 里的「SL enables quantity in risk」（2026-12-17 截图）：开了数量单位多「风险金额」，填打到止损亏多少，面板反算数量
  {
    key: 'riskQty',
    label: msg`止损决定数量`,
    tab: 'order',
    type: 'bool',
    default: false,
    tip: msg({
      message: '数量单位多一个「风险金额」：填打到止损亏多少，按入场价到止损价的距离算数量',
      context: 'tooltip',
    }),
  },
  // 下错单的闸（用户 2026-12-18：TradingView 那套容易下错单，但要能直接交易）：默认空着 = 不确认，直接下；填了，名义价值超过它的单先弹确认框
  {
    key: 'confirmAbove',
    label: msg`超过这个名义价值要确认`,
    tab: 'order',
    type: 'text',
    default: '',
    maxLength: 24,
    placeholder: msg`空着不确认`,
    tip: msg({
      message: '按账户币种的名义价值（价 × 数量）。空着是直接下单；填 1000，超过 1000 的单先弹确认框',
      context: 'tooltip',
    }),
  },
]

export const orderTicketSpec: PanelSpec = {
  kind: 'orderTicket',
  settingsTitle: msg`下单面板`,
  tabs: [['order', msg`下单`]],
  fields,
  // 品种与联动组跟盘口一样在标题栏里选（用户 2026-12-17「连正常下单按钮都没有」：单独放的下单面板之前没有地方选品种）
  tools: [groupTool, symbolTool],
  Body: OrderTicketBody,
  // 不需要连接：账户在台账里，价格来自回放。没有回放账户由主体自己写原因。
  status: () => 'ready',
}
