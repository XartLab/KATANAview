// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { journalColumnSpecs, JOURNAL_SORT } from '../ledger-tables/journal-columns'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { PAGES } from './replay-trading-view'
import { BENCHMARKS, ROUND_SORT } from '../ledger-tables/nav-view'
import { roundColumnSpecs } from '../ledger-tables/round-columns'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const ReplayTradingBody = lazyBody(() => import('./ReplayTradingBody'), 'ReplayTradingBody')
const CloseDialog = lazyDialog(() => import('../ledger-tables/CloseDialog'), 'CloseDialog')

// 回放交易：目录「量化」组的「回放交易」（照 TradingView 的 Replay Trading 面板，#253）。
// 开账户的几项（初始资金、佣金、滑点）存成面板设置，下次打开还是这几个数；开始回放交易时才读它们。
// 页和交易列表的排序是面板自己的设置（view 页，不出现在设置窗里：它们在面板上直接改）；夏普的年化天数在设置窗的「统计」页。
// 对话框带台账公共的一组：台账是旧格式只读时，外框（LedgerFrame）要弹整库导出和重置。

const fields: FieldSpec[] = [
  { key: 'page', label: msg`页`, tab: 'view', type: 'enum', default: 'overview', options: PAGES },
  { key: 'sortTrades', label: msg`交易列表排序`, tab: 'view', type: 'text', default: JOURNAL_SORT, maxLength: 40 },
  { key: 'sortRounds', label: msg`回合排序`, tab: 'view', type: 'text', default: ROUND_SORT, maxLength: 40 },
  { key: 'benchmark', label: msg`净值的基准`, tab: 'view', type: 'enum', default: 'auto', options: BENCHMARKS },
  {
    key: 'cash',
    label: msg`初始资金`,
    tab: 'account',
    type: 'number',
    default: 100_000,
    min: 0,
    step: 1000,
    tip: msg({
      message: '开始回放交易时记进账户的起始资金，币种是品种的计价币；0 是不设，报告里就没有权益和收益率',
      context: 'tooltip',
    }),
  },
  {
    key: 'commissionPercent',
    label: msg`佣金（按成交额）`,
    tab: 'account',
    type: 'number',
    default: -1,
    min: -1,
    max: 100,
    step: 0.01,
    unit: '%',
    auto: -1,
    tip: msg({
      message:
        '每笔成交扣成交额的这个百分比（0.04 是万四）。开仓平仓都扣。自动：加密品种按 OKX 普通用户费率（吃单），A 股按 A 股佣金',
      context: 'tooltip',
    }),
  },
  {
    key: 'commissionPerUnit',
    label: msg`佣金（每单位）`,
    tab: 'account',
    type: 'number',
    default: 0,
    min: 0,
    step: 0.01,
    tip: msg({
      message: '每笔成交再按数量扣这么多（计价币），和上一项相加',
      context: 'tooltip',
    }),
  },
  {
    key: 'slippageTicks',
    label: msg`滑点`,
    tab: 'account',
    type: 'number',
    default: 0,
    min: 0,
    max: 100,
    step: 1,
    unit: msg`跳`,
    tip: msg({
      message: '市价单、止损单比成交价多走几个最小价位（对自己不利）',
      context: 'tooltip',
    }),
  },
  {
    key: 'limitTouchFills',
    label: msg`限价单触价就成交`,
    tab: 'account',
    type: 'bool',
    default: false,
    tip: msg({
      message: '关（默认）：价格穿过限价才成交，只碰到不成交，宁可少成交也不高估；开：碰到限价就成交',
      context: 'tooltip',
    }),
  },
  {
    key: 'annualDays',
    label: msg`夏普的年化天数`,
    tab: 'stats',
    type: 'number',
    default: 252,
    min: 1,
    max: 366,
    step: 1,
    unit: msg`天`,
    tip: msg({
      message: '夏普：日均盈亏÷标准差×√天数；股期约 252 天，加密可设 365 天；与日志设置是两份',
      context: 'tooltip',
    }),
  },
]

export const replayTradingSpec: PanelSpec = {
  kind: 'replayTrading',
  settingsTitle: msg`回放交易`,
  tabs: [
    ['account', msg`账户（下次开始回放交易时生效）`],
    ['stats', msg`统计`],
  ],
  fields,
  columns: [...journalColumnSpecs, ...roundColumnSpecs],
  tools: [],
  Body: ReplayTradingBody,
  dialogs: { ...LEDGER_DIALOGS, close: CloseDialog },
  // 台账不需要连接；回放中没有回放账户、没在回放由主体自己写空态。
  status: () => 'ready',
}
