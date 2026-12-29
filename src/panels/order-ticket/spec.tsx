// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { ORDER_TYPES } from '../kit/order/order-ticket-model'
import { QTY_CLEARED, UNIT_NAMES } from '../kit/order/order-ticket-qty'
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import { confirmAboveField, nativeBracketAttachField } from '../kit/order/confirm-rule'
import { lazyBody } from '../kit/lazy-body'

const OrderTicketBody = lazyBody(() => import('./OrderTicketBody'), 'OrderTicketBody')

// 下单面板：目录「终端」组的「下单面板」（OpenMarket Trade 面板；默认数量照 TradingView Replay Trading，#253；排版与默认限价照 OKX 下单区，2026-12-18）。
// 类型和数量是面板设置（下次打开还在）；数量空着是用品种的默认（1，外汇 1000）。

const fields: FieldSpec[] = [
  { key: 'type', label: msg`订单类型`, tab: 'order', type: 'enum', default: 'limit', options: ORDER_TYPES },
  // 数量连单位一个值（kit/order/order-ticket-qty.ts 的 writeQty），只在面板上填，不进设置窗（tab 不在 tabs 里）。
  // 不进撤销历史：撤销一步把数量退成空的，会拿默认数量顶上。
  {
    key: 'qtyEntry',
    label: msg`数量`,
    tab: 'ticket',
    type: 'text',
    default: '',
    maxLength: 40,
    noHistory: true,
    resetTo: QTY_CLEARED,
  },
  {
    key: 'qtyUnit',
    label: msg`数量单位`,
    tab: 'order',
    type: 'enum',
    default: 'contract',
    options: UNIT_NAMES,
    resetOnChange: ['qtyEntry'],
  },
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
  // 面板外观随工作区保存；账户、锁、只减仓、保护单和预估费用不参与显隐。
  {
    key: 'density',
    label: msg`间距`,
    tab: 'view',
    type: 'enum',
    default: 'compact',
    options: [
      ['compact', msg`紧凑`],
      ['comfortable', msg`宽松`],
    ],
  },
  { key: 'showFunds', label: msg`可用资金与可开数量`, tab: 'view', type: 'bool', default: true },
  { key: 'showPricePicks', label: msg`价格快选`, tab: 'view', type: 'bool', default: true },
  { key: 'showStrategy', label: msg`运行中心入口`, tab: 'view', type: 'bool', default: true },
  // 下错单的闸（全应用共用的那一项，在个人偏好里；用户 2026-12-18：要能直接交易，也少下错单）
  confirmAboveField('order'),
  nativeBracketAttachField('order'),
]

export const orderTicketSpec: PanelSpec = {
  kind: 'orderTicket',
  settingsTitle: msg`下单面板`,
  tabs: [
    ['order', msg`下单`],
    ['view', msg`显示`],
  ],
  fields,
  // 品种与联动组跟盘口一样在标题栏里选（用户 2026-12-17「连正常下单按钮都没有」：单独放的下单面板之前没有地方选品种）
  tools: [groupTool, symbolTool],
  Body: OrderTicketBody,
  // 不需要连接：账户在台账里，价格来自回放。没有回放账户由主体自己写原因。
  status: () => 'ready',
}
