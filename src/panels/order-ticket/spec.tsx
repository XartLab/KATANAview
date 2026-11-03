// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { OrderTicketBody } from './OrderTicketBody'
import { ORDER_TYPES } from '../kit/order-ticket-model'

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
    tip: msg({ message: '空着是品种的默认数量：1，外汇 1000。要是十进制数', context: 'tooltip' }),
  },
]

export const orderTicketSpec: PanelSpec = {
  kind: 'orderTicket',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.settingsTitle / tabs 还是 string（各面板规格一起搬迁时改成描述符）
  settingsTitle: '下单面板',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
  tabs: [['order', '下单']],
  fields,
  tools: [],
  Body: OrderTicketBody,
  // 不需要连接：账户在台账里，价格来自回放。没有回放账户由主体自己写原因。
  status: () => 'ready',
}
