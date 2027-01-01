// SPDX-License-Identifier: AGPL-3.0-only
import { QUALITY_SORT, qualityColumnSpecs } from './quality-columns'
import { Download } from 'lucide-react'
import { msg, t } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import {
  addExecutionTool,
  dataTool,
  importCsvTool,
  pendingTool,
  tableSettingsTool,
} from '../ledger-tables/ledger-tools'
import {
  EXECUTIONS_SORT,
  executionsColumnSpecs,
  JOURNAL_SORT,
  journalColumnSpecs,
  ORDERS_SORT,
  ordersColumnSpecs,
  TRIP_FILLS_SORT,
  TRIPS_SORT,
  tripsColumnSpecs,
} from '../ledger-tables/journal-columns'
import { FILLS_OPTIONS, PAGES } from '../ledger-tables/journal-view'
import { BENCHMARKS, ROUND_SORT } from '../ledger-tables/nav-view'
import { roundColumnSpecs } from '../ledger-tables/round-columns'
import { messageText, PERIODS } from '@katanaview/ledger'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const ExportDialog = lazyDialog(() => import('./ExportDialog'), 'ExportDialog')
import { todayField, regularTools } from '../kit/today-view'
const Attribution = lazyBody(() => import('./TodayAttribution'), 'TodayAttribution')

const JournalBody = lazyBody(() => import('./JournalBody'), 'JournalBody')

// 交易日志：目录「表格」组的「交易日志」（照 ATAS X 新小部件 › 表格 › Trading Journal，#232 实测，#238）。
// 六页：统计、交易、日志、剧本、委托、成交；顶上过滤一行。数据是台账（决策记录 0014），改动经 PanelHost.ledgerAction。
// 过滤、当前页、统计页的币种、三张表的排序是面板自己的设置（view 页，不出现在设置窗里：它们在面板上直接改）；
// 夏普的年化天数在设置窗的「统计」页。补录、导入、待确认、整库导出 / 导入 / 重置的对话框跟四张表共用（ledger-tables）。

const fields: FieldSpec[] = [
  todayField,
  { key: 'todayFocus', label: msg`今天的筛选`, tab: 'today', type: 'text', default: '' },
  { key: 'page', label: msg`页`, tab: 'view', type: 'enum', default: 'trips', options: PAGES },
  {
    key: 'period',
    label: msg`时段`,
    tab: 'view',
    type: 'enum',
    default: 'all',
    options: PERIODS.map(([id, name]) => [id, messageText(name)] as const),
  },
  { key: 'from', label: msg`起始日期`, tab: 'view', type: 'text', default: '', maxLength: 10 },
  { key: 'to', label: msg`截止日期`, tab: 'view', type: 'text', default: '', maxLength: 10 },
  { key: 'account', label: msg`账户`, tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'source', label: msg`来源`, tab: 'view', type: 'text', default: '', maxLength: 16 },
  { key: 'instrument', label: msg`品种`, tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'playbook', label: msg`剧本`, tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'fills', label: msg`成交精度`, tab: 'view', type: 'enum', default: 'real', options: FILLS_OPTIONS },
  { key: 'currency', label: msg`统计的币种`, tab: 'view', type: 'text', default: '', maxLength: 16 },
  { key: 'focus', label: msg`落到哪一笔`, tab: 'view', type: 'text', default: '', maxLength: 512 },
  { key: 'trip', label: msg`打开的交易`, tab: 'view', type: 'text', default: '', maxLength: 512 },
  { key: 'sortTrips', label: msg`交易表排序`, tab: 'view', type: 'text', default: TRIPS_SORT, maxLength: 40 },
  {
    key: 'sortTripFills',
    label: msg`单笔成交表排序`,
    tab: 'view',
    type: 'text',
    default: TRIP_FILLS_SORT,
    maxLength: 40,
  },
  { key: 'sortJournal', label: msg`日志表排序`, tab: 'view', type: 'text', default: JOURNAL_SORT, maxLength: 40 },
  { key: 'sortOrders', label: msg`订单表排序`, tab: 'view', type: 'text', default: ORDERS_SORT, maxLength: 40 },
  { key: 'sortExecutions', label: msg`成交表排序`, tab: 'view', type: 'text', default: EXECUTIONS_SORT, maxLength: 40 },
  { key: 'sortQuality', label: msg`成交质量表排序`, tab: 'view', type: 'text', default: QUALITY_SORT, maxLength: 40 },
  { key: 'navAccount', label: msg`净值页的账户`, tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'navUnderwater', label: msg`水下回撤`, tab: 'view', type: 'bool', default: false },
  { key: 'benchmark', label: msg`净值的基准`, tab: 'view', type: 'enum', default: 'auto', options: BENCHMARKS },
  { key: 'sortRounds', label: msg`回合排序`, tab: 'view', type: 'text', default: ROUND_SORT, maxLength: 40 },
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
      message: '夏普是日盈亏均值除以标准差乘以√年化天数，股票和期货约 252 日，加密货币设 365 日',
      context: 'tooltip',
    }),
  },
]

const exportTradesTool: ToolSpec = {
  id: 'exportTrades',
  label: msg`导出成交 CSV`,
  side: 'right',
  render: (ctx) => (
    <ToolButton
      label={t`导出成交 CSV`}
      title={t({ message: '导出当前过滤条件下的成交为 CSV', context: 'tooltip' })}
      onClick={() => ctx.openPanelDialog('exportTrades')}
    >
      <Download />
    </ToolButton>
  ),
  menu: (ctx) => ({ type: 'item', label: t`导出成交 CSV…`, onSelect: () => ctx.openPanelDialog('exportTrades') }),
}

export const journalSpec: PanelSpec = {
  kind: 'journal',
  settingsTitle: msg`交易日志`,
  tabs: [['stats', msg`统计`]],
  fields,
  columns: [
    ...tripsColumnSpecs,
    ...journalColumnSpecs,
    ...ordersColumnSpecs,
    ...executionsColumnSpecs,
    ...qualityColumnSpecs,
    ...roundColumnSpecs,
  ],
  tools: regularTools([
    groupTool,
    pendingTool,
    addExecutionTool,
    importCsvTool,
    exportTradesTool,
    dataTool,
    tableSettingsTool,
  ]),
  Body: ({ ctx }) => (ctx.settings.todayView ? <Attribution ctx={ctx} /> : <JournalBody ctx={ctx} />),
  dialogs: { ...LEDGER_DIALOGS, exportTrades: ExportDialog },
  // 台账不需要连接；有没有成交由主体自己写空态。
  status: () => 'ready',
}
