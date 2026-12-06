// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「选股公式」（#2733，复盘吧 Z94「公式库」、tick-stock-panel S03 / S09）：一个 FormulaScreen 件（公式卡片、策略池、合并结果）加一句口径。
// 数据集是本机服务对全市场日线存档跑公式出的两张表（wire/cn/formulas.ts），交易日绑联动组的 /tradeDate（回放）；
// 范围与本机阈值作为参数交给服务（服务按它们算命中与走势），策略池、盯着、筛哪条只在界面里用。

const DATE = { '@path': '/tradeDate' }
const query = (dataset: string) => ({
  '@call': 'query',
  args: {
    dataset,
    params: { date: DATE, scope: { '@path': '/params/scope' }, settings: { '@path': '/params/settings' } },
  },
})

export const cnFormulaScreen = (): AnalysisDefinition => ({
  title: t`选股公式`,
  dataModel: {
    params: { scope: 'filtered', hidden: '', watch: '', focus: '', settings: '', display: 'table', sort: 'hits' },
  },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'screen', 'note'] },
    { id: 'controls', component: 'Row', children: ['scope'] },
    {
      id: 'scope',
      component: 'Select',
      label: t`范围`,
      value: { '@path': '/params/scope' },
      options: [
        { value: 'filtered', label: t`排除 ST 与北交所` },
        { value: 'all', label: t`全部` },
      ],
    },
    {
      id: 'screen',
      component: 'FormulaScreen',
      hits: query('cn.formulaHits'),
      counts: query('cn.formulaCounts'),
      ...Object.fromEntries(
        ['hidden', 'watch', 'focus', 'settings', 'display', 'sort'].map((name) => [
          name,
          { '@path': `/params/${name}` },
        ]),
      ),
      date: DATE,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`第一批 18 条公式（复盘吧「公式库」52 条里的 18 条），由本机服务对全市场日线存档逐只算：价格按交易所昨收后复权，每天只用那天以前的日线（选往日的交易日就是回放），新股上市头几天不算，日线不够根数的票判不了、不算没命中。有 tick-stock-panel 同名策略的照它的条件与默认阈值，其余的口径是我们定的，选一条公式就在上面看口径、展开改阈值（只在本机）。「新」是前一个交易日没命中、今天命中；盯着的公式新命中排在同条数的前面。只是选股条件，不是买卖建议。`,
    },
  ],
})
