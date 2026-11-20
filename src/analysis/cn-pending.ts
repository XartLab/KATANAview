// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { i18n } from '../i18n/i18n'
import type { AnalysisDefinition } from './definition'

// 还没接数据源的 A 股模块（#1801）：复盘吧各个模板里有、我们的本机服务还没有对应标准数据集的那些块（84x.cn「更多」里的 46 个页面与看盘工作台的
// 三个模板，2026-11-12 读）。看板里先占着位置，照实写缺哪家的什么数据，不放样本数据（AGENTS.md 产品底线）。接上以后换成真的工具，编号不变。
// 2026-11-20 接上了公告、竞价、隔夜外盘、期货涨幅、期指持仓、全球指数（#2166，premarket-tools.ts）。
// 它们不进组件库与工具下拉（tools.ts 里标 pending）：只在内置看板里出现。要写稿的（早报、复盘总结）等 Agent 写稿流程定了再接。
// 2026-11-12 接上了资金流向、个股资金、人气榜、飙升榜、分时、大盘直播（#1801，换成 ashare-tools.ts 里的真工具）；「本机实测能取到」是同一天从这台机器（境外出口）探的。

export type PendingModule = { id: string; name: MessageDescriptor; need: MessageDescriptor }

export const CN_PENDING: readonly PendingModule[] = [
  {
    id: 'cn-us-themes',
    name: msg`美股主题`,
    need: msg`要接美股主题板块的收盘涨跌与成员（如半导体、AI 应用、中概），还没找到能用的公开来源。`,
  },
  {
    id: 'cn-etf',
    name: msg`ETF`,
    need: msg`要接场内 ETF 行情与申赎：全市场快照这一版只收股票，要把 ETF 加进快照，申赎与跟踪指数还没有来源。`,
  },
  {
    id: 'cn-fund-estimate',
    name: msg`基金估值`,
    need: msg`要接场外基金的盘中估值（预估净值，与实际净值有差距）。东方财富天天基金的估值接口本机实测回「页面未找到」，还没有能用的来源。`,
  },
  {
    id: 'cn-sentiment-history',
    name: msg`情绪走势`,
    need: msg`要把每天的涨停、跌停、炸板、连板高度、打板成功率存成一条日序列（本机存档逐日算），再画成趋势。`,
  },
  {
    id: 'cn-fear-greed',
    name: msg`恐贪指数`,
    need: msg`要定 A 股恐贪指数的算法（涨跌比、新高新低、成交、涨停跌停、波动），并按历史校准。`,
  },
  {
    id: 'cn-period-rank',
    name: msg`区间涨跌`,
    need: msg`要接全市场的多日行情：5、10、20、30、60 日的区间涨幅与跌幅排名。`,
  },
  {
    id: 'cn-board-members',
    name: msg`板块成分`,
    need: msg`要接板块与题材的成分股，点一个板块列出它的票。东方财富的板块成分（push2）在部分网络连不上；新浪的板块成分本机实测能取到，但新浪的板块名跟板块排行（东方财富）对不上，还没接。`,
  },
  {
    id: 'cn-rps',
    name: msg`RPS 强度`,
    need: msg`要用全市场日线算相对强度（RPS 50/120/250），列三线红、新入池与出池。`,
  },
  {
    id: 'cn-bull-history',
    name: msg`历史牛股`,
    need: msg`要用全市场日线找出历史上 10、20、60 日最大涨幅的票，按年份与题材归档。`,
  },
  {
    id: 'cn-morning-brief',
    name: msg`早报`,
    need: msg`要由 Agent 用昨日数据与资讯写：题材强弱、开盘观察方向、盘前催化与风险，每句带来源。写稿流程待定。`,
  },
  {
    id: 'cn-recap',
    name: msg`复盘总结`,
    need: msg`要由 Agent 用全天数据写：一句话总结与四个时段的盘面解读，每句带来源。写稿流程待定。`,
  },
  {
    id: 'cn-next-day',
    name: msg`明日验证`,
    need: msg`要设计：盘前写下要验证的条件，收盘自动核对，事后补的不计（产品稿「明日验证」）。`,
  },
]

/** 一块还没接的模块的定义：一句「未接数据源」，一句缺什么。 */
export const pendingDefinition = (module: PendingModule): AnalysisDefinition => ({
  title: i18n._(module.name),
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['what', 'todo'] },
    { id: 'what', component: 'Text', variant: 'body', text: i18n._(msg`未接数据源`) },
    { id: 'todo', component: 'Text', variant: 'note', text: i18n._(module.need) },
  ],
})
