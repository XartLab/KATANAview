// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { i18n } from '../i18n/i18n'
import type { AnalysisDefinition } from './definition'

// 还没接数据源的 A 股模块（#1801）：复盘吧各个模板里有、我们的本机服务还没有对应标准数据集的那些块（84x.cn「更多」里的 46 个页面与看盘工作台的
// 三个模板，2026-11-12 读）。看板里先占着位置，照实写缺哪家的什么数据，不放样本数据（AGENTS.md 产品底线）。接上以后换成真的工具，编号不变。
// 它们不进组件库与工具下拉（tools.ts 里标 pending）：只在内置看板里出现。要写稿的（早报、复盘总结）等 Agent 写稿流程定了再接。

export type PendingModule = { id: string; name: MessageDescriptor; need: MessageDescriptor }

export const CN_PENDING: readonly PendingModule[] = [
  {
    id: 'cn-fund-flow',
    name: msg`资金流向`,
    need: msg`要接行业与概念的主力资金净流入（东方财富板块资金流，非官方公开数据）：净流入与净流出的前几名、累计资金曲线。`,
  },
  {
    id: 'cn-stock-flow',
    name: msg`个股资金`,
    need: msg`要接个股主力资金净流入（东方财富个股资金流）：今日、3 日、5 日的净流入排行。`,
  },
  {
    id: 'cn-popularity',
    name: msg`人气榜`,
    need: msg`要接个股人气排行（东方财富人气榜、同花顺热榜、通达信、财联社）：一小时热度前 100，带几天几板、题材与涨幅。`,
  },
  {
    id: 'cn-soaring',
    name: msg`飙升榜`,
    need: msg`要接人气排名的变化（东方财富飙升榜）：一小时里排名升得最快的票。`,
  },
  {
    id: 'cn-intraday',
    name: msg`分时`,
    need: msg`要接指数的一分钟线：上证、深成、创业板、科创 50 四个小分时，今天与昨天同一时段的成交对比。`,
  },
  { id: 'cn-news', name: msg`大盘直播`, need: msg`要接财经快讯源：盘中快讯一条一行，新的在上面。` },
  {
    id: 'cn-announcements',
    name: msg`公告与增减持`,
    need: msg`要接上市公司公告源（巨潮资讯或交易所披露）：时间、公司、类型、要点，增减持单列。`,
  },
  {
    id: 'cn-auction',
    name: msg`竞价`,
    need: msg`要接集合竞价数据：竞价金额、竞价涨幅、抢筹、未匹配量、竞价涨停与即将涨停。`,
  },
  {
    id: 'cn-overseas',
    name: msg`隔夜外盘`,
    need: msg`要接外盘行情：美股三大指数、纳指期货、恒生与恒生科技、日经、韩国综指、VIX、原油、黄金，逐项写报价时刻。`,
  },
  { id: 'cn-us-themes', name: msg`美股主题`, need: msg`要接美股主题板块的收盘涨跌与成员（如半导体、AI 应用、中概）。` },
  {
    id: 'cn-futures',
    name: msg`期货涨幅`,
    need: msg`要接国内期货主连行情：今日、3 日、7 日涨幅榜。`,
  },
  {
    id: 'cn-futures-oi',
    name: msg`期指持仓`,
    need: msg`要接中金所股指期货的会员持仓（多空前 20 名的增减）。`,
  },
  { id: 'cn-etf', name: msg`ETF`, need: msg`要接场内 ETF 行情与申赎：按涨幅、成交额排，带跟踪指数。` },
  { id: 'cn-fund-estimate', name: msg`基金估值`, need: msg`要接场外基金的盘中估值（预估净值，与实际净值有差距）。` },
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
    need: msg`要接板块与题材的成分股（东方财富板块成分），点一个板块列出它的票。`,
  },
  {
    id: 'cn-global-indices',
    name: msg`全球指数`,
    need: msg`要接全球主要国家与地区的指数行情，分中国、亚洲、美洲、欧非。`,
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
