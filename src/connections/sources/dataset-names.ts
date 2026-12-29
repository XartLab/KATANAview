// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { I18n, MessageDescriptor } from '@lingui/core'

// 内置 A 股数据集的界面名。服务与市场包按线协议报的名字是英文（packages/market/src/wire/cn/），界面不能直接用，
// 中文界面里会冒出英文；这里按编号换成走 Lingui 的名字，英文取市场包原有的 name（不另拟）。
// 服务报了这里没有的数据集（按配置接的、以后新增的）仍用服务报的名字。
const NAMES: Readonly<Record<string, MessageDescriptor>> = {
  'cn.snapshot': msg`A 股行情快照`,
  'cn.closeCompare': msg`今昨对比`,
  'cn.indices': msg`A 股主要指数`,
  'cn.adjustFactors': msg`A 股复权因子`,
  'cn.limitUp': msg`涨停池`,
  'cn.broken': msg`炸板池`,
  'cn.limitDown': msg`跌停池`,
  'cn.prevLimitUp': msg`昨日涨停今日表现`,
  'cn.limitUpReasons': msg`涨停原因`,
  'cn.ladder': msg`连板天梯`,
  'cn.themes': msg`题材热点`,
  'cn.themeMatrix': msg`题材轮动`,
  'cn.sentiment': msg`市场情绪`,
  'cn.boards': msg`板块`,
  'cn.breadth': msg`市场宽度`,
  'cn.changes': msg`盘口异动`,
  'cn.intradaySignals': msg`盘中异动聚合`,
  'cn.speed': msg`全市场 5 分钟涨速`,
  'cn.dragonTiger': msg`龙虎榜`,
  'cn.dragonTigerSeats': msg`龙虎榜席位`,
  'cn.dragonTigerDay': msg`龙虎榜全日席位`,
  'cn.dragonTigerStocks': msg`龙虎榜上榜个股`,
  'cn.dragonTigerSeatTrades': msg`营业部近一月上榜`,
  'cn.fundFlow': msg`板块资金流向`,
  'cn.stockFlow': msg`个股资金流向`,
  'cn.hotStocks': msg`个股人气排行`,
  'cn.intraday': msg`分时数据`,
  'cn.news': msg`财经快讯`,
  'cn.keyNews': msg`重点资讯`,
  'cn.overseas': msg`隔夜外盘`,
  'cn.globalIndices': msg`全球指数`,
  'cn.futures': msg`国内期货主连`,
  'cn.futuresOI': msg`期指会员持仓`,
  'cn.announcements': msg`上市公司公告`,
  'cn.events': msg`A 股事件日历`,
  'cn.auction': msg`开盘集合竞价`,
  'cn.auctionQueue': msg`竞价涨停挂单`,
  'cn.nearLimit': msg`临近涨停`,
  'cn.auctionRecap': msg`竞价对照`,
  'cn.auctionBase': msg`竞价基准`,
  'cn.periodRank': msg`区间涨跌`,
  'cn.rps': msg`RPS 相对强度`,
  'cn.newHigh': msg`百日新高`,
  'cn.bullHistory': msg`历史牛股`,
  'cn.bullPath': msg`历史牛股走势`,
  'cn.boardMembers': msg`板块成分`,
  'cn.sentimentHistory': msg`情绪走势`,
  'cn.boardChanges': msg`板块异动时间线`,
  'cn.regime': msg`市场环境`,
  'cn.earnings': msg`赚钱效应`,
  'cn.shortTerm': msg`短线情绪`,
  'cn.marketStats': msg`大盘指标`,
  'cn.marketTrend': msg`趋势强度`,
  'cn.dailyBars': msg`日 K（按日期区间）`,
  'cn.intradaySeries': msg`盘中走势`,
  'cn.marketPhase': msg`情绪周期`,
  'cn.mainline': msg`市场主线`,
  'cn.abnormalEdge': msg`异动边缘`,
  'cn.phaseSegments': msg`情绪周期阶段段`,
  'cn.mainlineLeaders': msg`主线排行`,
  'cn.limitLadder': msg`日线梯队`,
  'cn.boardRankRotation': msg`板块涨幅轮动`,
  'cn.themeMembers': msg`题材成分`,
  'cn.emotionStocks': msg`情绪曲线明细`,
  'cn.dailyDigest': msg`每日数据汇总`,
  'cn.boardIntraday': msg`板块盘中曲线`,
  'cn.boardRotation': msg`板块切换走势`,
  'cn.boardIntradayRank': msg`盘中板块榜`,
  'cn.formulaHits': msg`选股公式命中`,
  'cn.formulaCounts': msg`选股公式命中数`,
  'cn.boardRelay': msg`板块领涨接力`,
  'cn.boardFlowTrail': msg`板块资金流水`,
  'cn.financials': msg`财务报表`,
  'cn.turnoverProjection': msg`预测成交`,
  'cn.seals': msg`封板盘口`,
  'cn.minuteFeatures': msg`分钟读数`,
  'cn.minuteReplay': msg`分钟信号回放`,
  'cn.regimeHistory': msg`市场环境走势`,
}

/** 数据集在界面上写什么：内置的按编号翻，别的用服务报的名字（再没有就是编号）。 */
export function datasetName(i18n: I18n, id: string, reported?: string): string {
  const descriptor = NAMES[id]
  return descriptor ? i18n._(descriptor) : (reported ?? id)
}

/**
 * 同上，但给描述符：嵌进取不到的原因里（「市场宽度：上游超时」），显示时才按当前语言翻，给 Agent 的是中文（#2869）。
 * 服务报的名字不在目录里，id 就是原文，没有译文时 Lingui 原样返回它（同 i18n/problem.ts 的 serverProblem）。
 */
export function datasetNameMessage(id: string, reported?: string): MessageDescriptor {
  const text = reported ?? id
  return NAMES[id] ?? { id: text, message: text }
}

// 能事后核的那几张 A 股表（涨停四池、连板梯队、市场情绪、龙虎榜）的数值列：手写明日验证（#1802）的表单与那句话里用。
// 跟数据集名同一个做法：服务报的列名是英文（packages/market/src/wire/cn/），这里按列的编号换成走 Lingui 的名字，
// 英文取市场包原有的 label（不另拟）；这里没有的列仍用服务报的列名。按列编号不按数据集：同名的列在这几张表里意思一样。
const FIELDS: Readonly<Record<string, MessageDescriptor>> = {
  limitUp: msg`涨停家数`,
  limitDown: msg`跌停家数`,
  broken: msg`炸板家数`,
  sealRate: msg`封板率`,
  maxStreak: msg`最高连板`,
  tier2Plus: msg`二板以上家数`,
  promote1to2: msg`一进二晋级率`,
  promote2to3: msg`二进三晋级率`,
  promote3plus: msg`三板以上晋级率`,
  prevLimitUpChange: msg`昨日涨停今日平均涨幅`,
  prevLimitUpRedRate: msg`昨日涨停翻红率`,
  speculationScore: msg`投机分`,
  emotionScore: msg`情绪分`,
  tier: msg`连板数`,
  tierCount: msg`本档封住只数`,
  tierPromoted: msg`本档晋级只数`,
  tierCandidates: msg`本档候选只数`,
  changePercent: msg`涨跌幅`,
  price: msg`价格`,
  amount: msg`成交额`,
  amplitude: msg`振幅`,
  turnoverRate: msg`换手率`,
  floatMarketCap: msg`流通市值`,
  marketCap: msg`总市值`,
  limitPrice: msg`涨停价`,
  sealAmount: msg`封单额`,
  breaks: msg`开板次数`,
  opens: msg`开板次数`,
  prevStreak: msg`昨日连板数`,
  speed: msg`涨速`,
  sealSuccessRate: msg`封板成功率`,
  statDays: msg`统计天数`,
  statCount: msg`区间涨停次数`,
  rank: msg`排名`,
  netAmount: msg`龙虎榜净额`,
  netBuyAmount: msg`龙虎榜净买入`,
  netBuyRatio: msg`净买入占成交`,
  buyAmount: msg`龙虎榜买入`,
  buyRatio: msg`买入占成交`,
  sellAmount: msg`龙虎榜卖出`,
  sellRatio: msg`卖出占成交`,
  dealAmount: msg`龙虎榜成交额`,
  dealRatio: msg`龙虎榜成交占比`,
  change1d: msg`上榜后一日涨幅`,
  change2d: msg`上榜后两日涨幅`,
  change5d: msg`上榜后五日涨幅`,
  change10d: msg`上榜后十日涨幅`,
}

/** 列在界面上写什么：这几张表的列按编号翻，别的用服务报的列名。 */
export function fieldName(i18n: I18n, field: string, reported: string): string {
  const descriptor = FIELDS[field]
  return descriptor ? i18n._(descriptor) : reported
}
