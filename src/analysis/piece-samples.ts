// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 样例定义是写给 Agent 与插件包看的中文源文，不是界面文案（同 agent-guide.ts） */
import type { AnalysisDefinition } from './definition'

// 新增件（Ladder、Timeline、Attribution、DateRange、Calendar、Rating，#2192）各一份样例定义：
// 单测钉住「过 checkDefinition、目录收得下」，Agent 说明里的例子也取这里。字段名照内置数据集（cn.ladder、cn.changes、cn.boards）；
// Calendar 还没有对应的内置数据集，rows 写的是 query 的形状，数据集 id 是示意，装包的作者换成自己的；
// Rating 取平台函数 technicalRating（由品种 K 线现算，#2665），同 A 股内置工具「技术评级」（rating-tool.ts）。
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const stage = (id: string, component: Record<string, unknown> & { component: string }) => ({ id, ...component })

export const PIECE_SAMPLES = {
  Ladder: {
    title: '连板天梯',
    components: [
      { id: 'root', component: 'Column', children: ['ladder'] },
      stage('ladder', {
        component: 'Ladder',
        rows: query('cn.ladder'),
        boardField: 'tier',
        codeField: 'symbol',
        nameField: 'name',
        changeField: 'changePercent',
        statusField: 'status',
        statusMap: { missed: 'none', limitDown: 'down' },
        promotedField: 'tierPromoted',
        candidatesField: 'tierCandidates',
      }),
    ],
  },
  Timeline: {
    title: '盘中异动时间轴',
    components: [
      { id: 'root', component: 'Column', children: ['line'] },
      stage('line', {
        component: 'Timeline',
        label: '盘中异动',
        rows: query('cn.changes'),
        timeField: 'time',
        labelField: 'name',
        symbolField: 'symbol',
      }),
    ],
  },
  Attribution: {
    title: '板块涨跌归因',
    components: [
      { id: 'root', component: 'Column', children: ['attr'] },
      stage('attr', {
        component: 'Attribution',
        title: '板块涨跌',
        rows: query('cn.boards'),
        labelField: 'name',
        valueField: 'changePercent',
        format: 'percent',
      }),
    ],
  },
  DateRange: {
    title: '按区间看板块',
    dataModel: { params: { range: { start: '2026-09-01', end: '2026-09-30' } } },
    components: [
      { id: 'root', component: 'Column', children: ['range', 'attr'] },
      stage('range', { component: 'DateRange', value: { '@path': '/params/range' } }),
      stage('attr', {
        component: 'Attribution',
        title: '板块涨跌',
        rows: query('cn.boards'),
        labelField: 'name',
        valueField: 'changePercent',
      }),
    ],
  },
  Calendar: {
    title: '数据日历',
    components: [
      { id: 'root', component: 'Column', children: ['calendar'] },
      stage('calendar', {
        component: 'Calendar',
        rows: query('cn.economicCalendar'),
        timeField: 'time',
        nameField: 'name',
        regionField: 'region',
        importanceField: 'importance',
        actualField: 'actual',
        forecastField: 'forecast',
        previousField: 'previous',
      }),
    ],
  },
  Rating: {
    title: '技术评级',
    components: [
      { id: 'root', component: 'Column', children: ['rating'] },
      stage('rating', {
        component: 'Rating',
        rows: { '@call': 'technicalRating', args: { symbol: { '@path': '/symbol' }, interval: 'D' } },
        groups: [
          {
            label: '震荡指标',
            valueField: 'oscScore',
            sellField: 'oscSell',
            neutralField: 'oscNeutral',
            buyField: 'oscBuy',
          },
          { label: '综合', valueField: 'score', sellField: 'sell', neutralField: 'neutral', buyField: 'buy' },
          { label: '均线', valueField: 'maScore', sellField: 'maSell', neutralField: 'maNeutral', buyField: 'maBuy' },
        ],
        itemsField: 'items',
      }),
    ],
  },
} as const satisfies Record<string, AnalysisDefinition>
