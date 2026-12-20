// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { Settings } from 'lucide-react'
import { groupTool } from '../kit/toolbar/common-tools'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { WatchlistPicker } from '../kit/symbol/WatchlistPicker'
import { SPEEDS, type Speed } from './ticker-tape-model'
import { lazyBody } from '../kit/lazy-body'

const TickerTapeBody = lazyBody(() => import('./TickerTapeBody'), 'TickerTapeBody')

// 跑马灯（#707）：目录「面板 › 跑马灯」。一条横着滚的行情条，品种取一个自选列表；点一个品种，同一联动组跟着换。
// 照 TradingView 的 Ticker Tape 小组件（见 TickerTapeBody.tsx 的出处），固定方式对应它的 Ticker 小组件。速度档是我们加的。

const speedLabel = (speed: Speed) => ({ slow: t`慢`, normal: t`中`, fast: t`快` })[speed]

const fields = (): FieldSpec[] => [
  // 工具条上的列表选择改它，不进设置窗（view 不在 tabs 里）。
  { key: 'list', label: t`自选列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  {
    key: 'mode',
    label: t`方式`,
    tab: 'display',
    type: 'enum',
    default: 'scroll',
    options: [
      ['scroll', t`滚动`],
      ['static', t`固定`],
    ],
    tip: t`固定：一排不滚，放不下的横着拖（TradingView 的 Ticker 小组件）`,
  },
  {
    key: 'speed',
    label: t`滚动速度`,
    tab: 'display',
    type: 'enum',
    default: 'normal',
    options: SPEEDS.map((speed) => [speed, speedLabel(speed)] as const),
    tip: t`每个品种走过去的快慢；列表越长转一圈越久`,
  },
]

const tools = (): ToolSpec[] => [
  groupTool,
  { id: 'list', label: t`自选列表`, side: 'left', keep: true, render: (ctx) => <WatchlistPicker ctx={ctx} /> },
  {
    id: 'settings',
    label: t`设置`,
    side: 'right',
    render: (ctx) => (
      <ToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

// 设置项、工具名都在取的时候翻（getter），不在模块顶层定死（docs/contributing/i18n.md）。
export const tickerTapeSpec: PanelSpec = {
  kind: 'tickerTape',
  get tabs() {
    return [['display', t`显示`]] as const
  },
  get fields() {
    return fields()
  },
  get tools() {
    return tools()
  },
  Body: TickerTapeBody,
  status: () => 'ready',
}
