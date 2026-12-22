// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { withColumnGroup } from '../kit/table/column-groups'
import type { ColumnSpec, FieldSpec } from '../kit/types'

// 自选「图」一组列（#2978，TSP W06）：分时小图、日 K 小图。列的定义与它们的设置项；画法在 MiniCharts.tsx，取数在 minichart-store.ts，
// 纯计算在市场包 cn-minichart.ts。默认不显示，列设置里成一组「图」能整组勾。

const GROUP = msg({ message: '图', context: '自选列分组' })

/** 自选「列」设置里的图组。宽度是相对比例，最小宽度在 WatchlistTable 的 columnMin。 */
export const CHART_COLUMN_SPECS: ColumnSpec[] = withColumnGroup(GROUP, [
  { id: 'intraday', label: msg({ message: '分时', context: '自选小图列' }), width: 120, visible: false },
  { id: 'dailyK', label: msg({ message: '日 K', context: '自选小图列' }), width: 100, visible: false },
])

/** 图组的设置项（「表格」页签）：分时的纵轴、竞价段，日 K 的根数。列头点一下也能换纵轴与根数。 */
export const CHART_FIELDS: FieldSpec[] = [
  {
    key: 'intradayAxis',
    label: msg`分时纵轴`,
    tab: 'table',
    group: GROUP,
    type: 'enum',
    default: 'auto',
    options: [
      ['auto', msg({ message: '自适应', context: '分时纵轴' })],
      ['limit', msg({ message: '涨跌停对称', context: '分时纵轴' })],
    ],
    tip: msg({
      message:
        '自适应：按当天的最高最低铺满；涨跌停对称：以昨收为中线，上下沿是涨停价、跌停价，几只票的涨跌幅能直接比。列头点一下也能换',
      context: 'tooltip',
    }),
  },
  {
    key: 'auction',
    label: msg`分时带竞价段`,
    tab: 'table',
    group: GROUP,
    type: 'bool',
    default: false,
    hint: msg`分时左边留一窄栏画 09:25 集合竞价的开盘价`,
  },
  {
    key: 'dailyBars',
    label: msg`日 K 根数`,
    tab: 'table',
    group: GROUP,
    type: 'enum',
    default: '20',
    options: [
      ['20', msg`近 20 根`],
      ['60', msg`近 60 根`],
    ],
    tip: msg({ message: '日 K 小图画最近多少个交易日。列头点一下也能换', context: 'tooltip' }),
  },
]
