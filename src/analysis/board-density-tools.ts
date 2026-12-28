// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 「盘前盘中盘后」看板用的几个内置工具（#3124）：市场状态（报头）、题材龙头、打板盈亏、涨停明细。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: unknown) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})

/** 市场状态条（#782）：一眼看出今天的盘面，每个数旁边都有一个能比的。 */
export const cnMarketStrip = (): AnalysisDefinition => ({
  title: t`市场状态`,
  components: [
    {
      id: 'root',
      component: 'MarketHead',
      indices: query('cn.indices', DATE),
      breadth: query('cn.breadth', DATE),
      sentiment: query('cn.sentiment', DATE),
      history: query('cn.sentimentHistory', { ...DATE, days: 2 }),
      intraday: query('cn.intraday', DATE),
      ...DATE,
    },
  ],
})

export const cnThemeLanes = (): AnalysisDefinition => ({
  title: t`题材龙头`,
  components: [
    { id: 'root', component: 'Column', children: ['lanes', 'note'] },
    {
      id: 'lanes',
      component: 'ThemeLanes',
      reasons: query('cn.limitUpReasons', DATE),
      limitUp: query('cn.limitUp', DATE),
      matrix: query('cn.themeMatrix', DATE),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`题材取自同花顺的涨停原因；一只个股有几个题材，就出现在几条跑道里。小柱是该题材最近 5 个交易日每天的涨停只数。只有一只个股的题材合并在最后一条。只有边框、没有底色的，表示中途开过板。`,
    },
  ],
})

export const cnSealOutcome = (): AnalysisDefinition => ({
  title: t`打板盈亏`,
  components: [
    { id: 'root', component: 'Column', children: ['outcome', 'note'] },
    {
      id: 'outcome',
      component: 'SealOutcome',
      prev: query('cn.prevLimitUp', DATE),
      limitUp: query('cn.limitUp', DATE),
      broken: query('cn.broken', DATE),
      limitDown: query('cn.limitDown', DATE),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`盈亏按涨停价买入计算，不含手续费，也没有考虑排队买不到的情况。昨天的个股只算封到收盘的，横轴取最后一次封板的时刻；今天的取首次封板的时刻。昨天炸板的不计入。`,
    },
  ],
})

/** 涨停明细：一只票一行，最近封上的在上面；下面是炸板的，跌得最多的在上面。 */
export const cnLimitUpList = (): AnalysisDefinition => ({
  title: t`涨停明细`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['sealed', 'broken'] },
    {
      id: 'sealed',
      component: 'Table',
      link: 'symbol',
      rows: {
        '@call': 'transform',
        args: { input: query('cn.ladder', DATE), steps: [{ filter: "datum.status === 'sealed'" }] },
      },
      sortBy: 'firstSealedAt',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
        { key: 'tier', label: t`连板`, item: 'streak' },
        { key: 'spark', label: t`分时`, item: 'spark', pin: true },
        { key: 'theme', label: t`题材`, format: 'text' },
        { key: 'sealAmount', label: t`封单额`, format: 'cnAmount', signed: false },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
      ],
      empty: t`这一天没有涨停`,
    },
    {
      id: 'broken',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.broken', DATE),
      sortBy: 'changePercent',
      descending: false,
      columns: [
        { key: 'name', label: t`炸板`, item: 'symbol' },
        { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
        { key: 'changePercent', label: t`现在`, format: 'percent' },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
        { key: 'industry', label: t`行业`, format: 'text' },
      ],
      empty: t`这一天没有炸板`,
    },
  ],
})
