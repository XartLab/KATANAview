// SPDX-License-Identifier: AGPL-3.0-only
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { ashareTools } from './ashare-tools'

beforeAll(() => activateLocale('zh-CN'))

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// 只看契约有 date 的查询。按日存档是否齐全、值何时可见还要经服务验证（0030、J10 第 4 步）。
const dated = new Set(
  CN_DATASETS.filter((definition) => {
    const { properties } = describeDataset(definition, {
      refresh: { kind: 'once' },
      origin: { provider: 'test', official: false, note: '' },
    }).params
    return record(properties) && 'date' in properties
  }).map((definition) => definition.id),
)

function missingDate(value: unknown, tool = ''): string[] {
  const seen = new Set<object>()
  function visit(item: unknown): string[] {
    if (!record(item) || seen.has(item)) return []
    seen.add(item)
    const { args } = item
    if (item['@call'] === 'query' && record(args)) {
      const dataset = args.dataset
      const date = record(args.params) && args.params.date
      const path = record(date) ? date['@path'] : undefined
      // 下面几处钻取读用户点的那一日，外层走势才读工作区交易日。
      if (tool === 'cn-daily-digest' && dataset === 'cn.limitUpReasons' && path === '/params/pickDate') return []
      if (tool === 'cn-sentiment-history' && dataset === 'cn.emotionStocks' && path === '/params/day') return []
      // 「看上一天估得准不准」读工作区交易日的前一个交易日；换了日子对不上时件里不用它（next-seal-catalog.tsx）。
      if (tool === 'cn-next-seal' && path === '/params/back') return []
      // 竞价基准跟竞价榜那一天：件把竞价榜（读工作区交易日）的日子写进 baseDate（auction-score-catalog.tsx）。
      if (tool === 'cn-auction-score' && path === '/params/baseDate') return []
      // 板块成分只有此刻的名单，写了往日服务就拒答（index.ts 的 refusePast）。这两件看往日时只拿它当名单，跟那天的涨停池求交，
      // 涨跌不取它的（money-shift-model.ts 的 flowStocks、board-relay-model.ts 的 limitUpMarks）；跟着交易日走反而整格没有数。
      if ((tool === 'cn-money-shift' || tool === 'cn-board-rotation') && dataset === 'cn.boardMembers' && !date)
        return []
      if (path !== '/tradeDate') {
        if (typeof dataset === 'string' && dated.has(dataset)) return [dataset]
        if (record(dataset) && dataset['@path'] === '/params/pool') return ['/params/pool']
      }
    }
    return Object.values(item).flatMap(visit)
  }
  return visit(value)
}

it('检查能检出新榜单深处漏传日期或写死日期，实时数据集不误报', () => {
  const query = (dataset: string, date?: unknown) => ({ '@call': 'query', args: { dataset, params: { date } } })
  expect(missingDate({ rows: [query('cn.ladder'), query('cn.breadth', '2026-12-22')] })).toEqual([
    'cn.ladder',
    'cn.breadth',
  ])
  expect(missingDate([query('cn.ladder', { '@path': '/tradeDate' }), query('cn.news')])).toEqual([])
})

it('J10 内置工具不能新增不跟随工作区交易日的按日查询', () => {
  // #2167 未完成。b8f1e8e7b 上逐个数过的欠账，共享同一个 query 对象只算一次。修一处删一处。
  const gaps: Record<string, string[]> = {}
  for (const tool of ashareTools) {
    const missing = missingDate(tool.definition, tool.id)
    if (missing.length) gaps[tool.id] = missing.sort()
  }
  expect(gaps).toEqual({
    'cn-amount': ['cn.snapshot'],
    'cn-board-strength': ['cn.fundFlow'],
    'cn-gainers': ['cn.snapshot'],
    'cn-hot-boards': ['cn.boards'],
    'cn-losers': ['cn.snapshot'],
    'cn-quotes': ['cn.snapshot'],
    'cn-sina-boards': ['cn.fundFlow'],
    'cn-turnover': ['cn.snapshot'],
  })
})
