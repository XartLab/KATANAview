// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股日历的两个内置工具（#2711，复盘吧 Z44「晚间公告与次日事件」、Z68「财经日历 · A 股部分」）：
// - 「A 股日历」：一个 AshareCalendar 件（按交易日分组的列表与周视图、类别药丸、自选置顶）加一句口径；
// - 「晚间公告与次日事件」：最近一次收盘以来的公告（同「公告与增减持」的表）与次日那一天的事件并排，窄格上下叠，放在看板「盘后」页签。
// 两个工具取同一份 cn.calendar（同样的参数，服务端缓存命中，不多问上游）。交易日绑联动组的 /tradeDate；自选绑 /watched。

const DATE = { '@path': '/tradeDate' }
const calendarRows = () => ({ '@call': 'query', args: { dataset: 'cn.calendar', params: { date: DATE } } })
const calendar = (id: string, mode: 'full' | 'next') => ({
  id,
  component: 'AshareCalendar',
  rows: calendarRows(),
  date: DATE,
  watched: { '@path': '/watched' },
  mode,
  view: { '@path': '/params/view' },
  kinds: { '@path': '/params/kinds' },
  only: { '@path': '/params/only' },
})

const NOTE = () =>
  t`事件来自东方财富数据中心的公开网页接口（不是官方 API）：新股申购与上市、限售解禁、财报预约披露、分红的股权登记日与除权除息日、股东大会、停复牌。解禁占流通比是解禁股数占解禁前流通股本；解禁市值按取数时的最新价算。往日回放只列那天已公告的：按公告日，新股、解禁、停复牌上游不给公告日，只列当天的。`

export const cnCalendar = (): AnalysisDefinition => ({
  title: t`A 股日历`,
  dataModel: { params: { view: 'list', kinds: [], only: [] } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['calendar', 'note'] },
    calendar('calendar', 'full'),
    { id: 'note', component: 'Text', variant: 'note', text: NOTE() },
  ],
})

/** 公告表一格最多几行：同「公告与增减持」（premarket-tools.ts 的 ROWS.announcements，待定，测量票 #1969）。 */
const ANNOUNCEMENT_ROWS = 90

export const cnEveningNext = (): AnalysisDefinition => ({
  title: t`晚间公告与次日事件`,
  dataModel: { params: { view: 'list', kinds: [], only: [] } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['split', 'note'] },
    { id: 'split', component: 'Grid', min: 300, gap: 'space-3', children: ['evening', 'next'] },
    { id: 'evening', component: 'Column', gap: 'tight', children: ['eveningTitle', 'eveningTable'] },
    { id: 'eveningTitle', component: 'Text', variant: 'title', text: t`晚间公告` },
    {
      id: 'eveningTable',
      component: 'Table',
      rows: { '@call': 'query', args: { dataset: 'cn.announcements', params: { date: DATE, kind: 'all' } } },
      link: 'symbol',
      limit: ANNOUNCEMENT_ROWS,
      empty: t`这段时间没有公告`,
      // 标题放第一列：窄格（盘后那一格、上下叠时）收列时第一列与第一个数列（时间）留着（DataTable 的 columnPriorities），这一栏要看的就是标题。
      columns: [
        { key: 'title', label: t`公告`, format: 'text' },
        { key: 'name', label: t`公司`, format: 'text' },
        { key: 'time', label: t`时间`, format: 'datetime' },
      ],
    },
    { id: 'next', component: 'Column', gap: 'tight', children: ['nextTitle', 'nextCalendar'] },
    { id: 'nextTitle', component: 'Text', variant: 'title', text: t`次日事件` },
    calendar('nextCalendar', 'next'),
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`公告是最近一次收盘（15:00）以来巨潮资讯披露的（选了交易日是那一天的），只取最新的 90 条。次日是下一个交易日。${NOTE()}`,
    },
  ],
})
