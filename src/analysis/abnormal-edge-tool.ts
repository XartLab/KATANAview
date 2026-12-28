// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 异动边缘的排版；数来自标准数据集 cn.abnormalEdge（算法在市场包 cn-abnormal.ts）。比例列是小数，按 percent 显示。

/** 异动边缘：离交易所异常波动披露阈值近的票。 */
export const cnAbnormalEdge = (): AnalysisDefinition => ({
  title: t`异动边缘`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: { '@call': 'query', args: { dataset: 'cn.abnormalEdge', params: { date: { '@path': '/tradeDate' } } } },
      link: 'symbol',
      sortBy: 'maxCloseness',
      descending: true,
      empty: t`这一天没有接近异常波动阈值的票`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        {
          key: 'board',
          label: t`板块`,
          item: 'badge',
          map: { main: t`主板`, chinext: t`创业板`, star: t`科创板`, bse: t`北交所` },
        },
        {
          key: 'status',
          label: t`状态`,
          item: 'badge',
          map: { triggered: t`已触发`, edge: t`边缘`, watch: t`观察`, na: t`判不了` },
        },
        {
          key: 'maxCloseness',
          label: t`接近度`,
          format: 'percent',
          signed: false,
          pin: true,
          rules: [
            { gte: 1, tone: 'down', fill: true },
            { lt: 0.7, tone: 'muted' },
          ],
        },
        { key: 'nextMove', label: t`下一收盘触发`, format: 'percent' },
        { key: 'nextDate', label: t`触发交易日` },
        {
          key: 'reason',
          label: t`判不了的原因`,
          item: 'badge',
          map: {
            suspended: t`停牌`,
            newListing: t`新股不设涨跌幅`,
            archiveGap: t`缺日线`,
            noBenchmark: t`指数缺数据`,
            oldRules: t`旧规则未核对`,
          },
        },
        { key: 'change', label: t`涨跌幅`, format: 'percent' },
        { key: 'deviate3', label: t`3 日偏离`, format: 'percent' },
        { key: 'closeness3', label: t`3 日接近度`, format: 'percent', signed: false },
        { key: 'deviate10', label: t`10 日偏离`, format: 'percent' },
        { key: 'closeness10', label: t`10 日接近度`, format: 'percent', signed: false },
        { key: 'deviate30', label: t`30 日偏离`, format: 'percent' },
        { key: 'closeness30', label: t`30 日接近度`, format: 'percent', signed: false },
        { key: 'count', label: t`另有只数` },
        { key: 'date', label: t`数据日期` },
        {
          key: 'benchmark',
          label: t`基准指数`,
          item: 'badge',
          map: {
            '000002.XSHG': t`上证A指`,
            '000001.XSHG': t`上证指数`,
            '399107.XSHE': t`深证A指`,
            '399001.XSHE': t`深证成指`,
            '000688.XSHG': t`科创50`,
            '399102.XSHE': t`创业板综`,
            '899050.BJSE': t`北证50`,
          },
        },
      ],
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`偏离值 = 个股涨跌幅 − 基准指数涨跌幅。触发涨跌按指数不动估，空着是够不着或数据没到。没算换手率和「10 日内多次异动」；回看 90 个交易日，判不了的每种原因最多列 20 只。`,
    },
  ],
})
