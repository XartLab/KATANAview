// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { OrderTicketBody } from './OrderTicketBody'
import { ORDER_TYPES } from '../kit/order-ticket-model'
import { UNIT_NAMES } from '../kit/order-ticket-qty'
import { groupTool, symbolTool } from '../kit/common-tools'

// 下单面板：目录「终端」组的「下单面板」（OpenMarket Trade 面板；订单类型与默认数量照 TradingView Replay Trading，#253）。
// 类型和数量是面板设置（下次打开还在）；数量空着是用品种的默认（1，外汇 1000）。

const fields: FieldSpec[] = [
  { key: 'type', label: msg`订单类型`, tab: 'order', type: 'enum', default: 'market', options: ORDER_TYPES },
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
