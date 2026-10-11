import { Download, Plus } from 'lucide-react'
import { ToolButton } from '../kit/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { ExecutionDialog } from './ExecutionDialog'
import { ExportDialog } from './ExportDialog'
import { JournalBody } from './JournalBody'
import { PAGES } from './journal-view'
import { PERIODS } from '../../ledger/journal-filter'

// 交易日志：目录「表格」组的「交易日志」（照 ATAS X 新小部件 › 表格 › Trading Journal，#232 实测，#238）。
// 五页：统计、日志、剧本、委托、成交；顶上过滤一行。数据是台账（决策记录 0014），改动经 PanelHost.ledgerAction。
// 过滤、当前页、统计页的币种是面板自己的设置（view 页，不出现在设置窗里：它们在面板上直接改）；
// 夏普的年化天数在设置窗的「统计」页。

const fields: FieldSpec[] = [
  { key: 'page', label: '页', tab: 'view', type: 'enum', default: 'stats', options: PAGES },
  { key: 'period', label: '时段', tab: 'view', type: 'enum', default: 'all', options: PERIODS },
  { key: 'from', label: '起始日期', tab: 'view', type: 'text', default: '', maxLength: 10 },
  { key: 'to', label: '截止日期', tab: 'view', type: 'text', default: '', maxLength: 10 },
  { key: 'account', label: '账户', tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'instrument', label: '品种', tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'playbook', label: '剧本', tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'currency', label: '统计的币种', tab: 'view', type: 'text', default: '', maxLength: 16 },
  {
    key: 'annualDays',
    label: '夏普的年化天数',
    tab: 'stats',
    type: 'number',
    default: 252,
    min: 1,
    max: 366,
    step: 1,
    unit: '天',
    tip: '夏普 = 日盈亏的平均 ÷ 标准差 × √年化天数。股票、期货一年约 252 个交易日；加密货币全年交易，可设 365',
  },
]

const tools: ToolSpec[] = [
  {
    id: 'add',
    label: '补录成交',
    side: 'right',
    render: (ctx) => (
      <ToolButton label="补录成交" title="补录一笔成交" onClick={() => ctx.openPanelDialog('execution')}>
        <Plus />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '补录成交…', onSelect: () => ctx.openPanelDialog('execution') }),
  },
  {
    id: 'export',
    label: '导出 CSV',
    side: 'right',
    render: (ctx) => (
      <ToolButton label="导出 CSV" title="导出当前过滤条件下的成交为 CSV" onClick={() => ctx.openPanelDialog('export')}>
        <Download />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '导出成交 CSV…', onSelect: () => ctx.openPanelDialog('export') }),
  },
]

export const journalSpec: PanelSpec = {
  kind: 'journal',
  tabs: [['stats', '统计']],
  fields,
  tools,
  Body: JournalBody,
  dialogs: { execution: ExecutionDialog, export: ExportDialog },
  // 台账不需要连接；有没有成交由主体自己写空态。
  status: () => 'ready',
}
