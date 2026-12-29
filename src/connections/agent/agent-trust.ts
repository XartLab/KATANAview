// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// Agent 读到的东西可信吗（#713）：数据集与 Agent 的读调用都标一个 trust。
// - platform：平台自己的数据（行情、台账、界面状态），里面没有别人写给 Agent 看的话；
// - external：外部文字（新闻、经济日历、网页、用户导入或别人分享的工具定义），里面的话可能夹带指令（prompt injection）。
// 读过 external 的 Agent，之后的改动一律先问（agent/gate.ts）。判定由 KATANA 自己定，不信数据源的自报：
// 下面这张表按数据集编号登记；表里没有的（新接的、自定义的）一律按 external 算，宁可多问一次。
// 纯数据与纯函数，不碰存储、不碰界面；名字给待确认卡片与试穿条写原因用。

export type Trust = 'external' | 'platform'

export type DatasetTrust = { trust: Trust; name: MessageDescriptor }

/**
 * 认得的数据集（编号见 @katanaview/market 的标准定义）。新加一个标准数据集要在这里登记一项，
 * agent-trust.test.ts 对着全部标准定义查，漏了就红；没登记的照 external 处理。
 */
export const DATASET_TRUST = {
  'cn.limitUp': { trust: 'platform', name: msg`涨停池` },
  'cn.broken': { trust: 'platform', name: msg`炸板池` },
  'cn.limitDown': { trust: 'platform', name: msg`跌停池` },
  'cn.prevLimitUp': { trust: 'platform', name: msg`昨日涨停` },
  // 涨停原因是同花顺写的自由文本（ths.ts 把 reason_type 原样放进 reasons），不是平台算出来的：算外部内容（Codex 在 #1268 指出）。
  'cn.limitUpReasons': { trust: 'external', name: msg`涨停原因` },
  'cn.ladder': { trust: 'platform', name: msg`连板梯队` },
  // 题材名就是同花顺涨停原因拆开的原文，只做了拆分与计数，文字仍是上游写的：跟涨停原因一样算外部内容。
  'cn.themes': { trust: 'external', name: msg`题材热点` },
  'cn.themeMatrix': { trust: 'external', name: msg`题材轮动` },
  'cn.sentiment': { trust: 'platform', name: msg`市场情绪` },
  'cn.snapshot': { trust: 'platform', name: msg`A 股快照` },
  'cn.indices': { trust: 'platform', name: msg`指数` },
  'cn.adjustFactors': { trust: 'platform', name: msg`复权因子` },
  // 龙虎榜的上榜原因是交易所公布的上榜类别（如「日涨幅偏离值达7%」），席位是营业部名称，都是交易所披露的数据，不是第三方写的评论。
  'cn.dragonTiger': { trust: 'platform', name: msg`龙虎榜` },
  'cn.dragonTigerSeats': { trust: 'platform', name: msg`龙虎榜席位` },
  'cn.dragonTigerDay': { trust: 'platform', name: msg`龙虎榜全日席位` },
  'cn.dragonTigerStocks': { trust: 'platform', name: msg`龙虎榜上榜个股` },
  'cn.dragonTigerSeatTrades': { trust: 'platform', name: msg`营业部近一月上榜` },
  // 盘口异动的 detail 是上游逗号分隔的数（各类列不同），不是文字评论。
  'cn.changes': { trust: 'platform', name: msg`盘口异动` },
  'cn.intradaySignals': { trust: 'platform', name: msg`盘中异动` },
  'cn.speed': { trust: 'platform', name: msg`5 分钟涨速` },
  'cn.boards': { trust: 'platform', name: msg`板块` },
  'cn.breadth': { trust: 'platform', name: msg`涨跌家数` },
  // 资金流向（#1801）：板块名是新浪的板块分类名，数是上游算的金额，都不是第三方写的评论。
  'cn.fundFlow': { trust: 'platform', name: msg`板块资金流向` },
  'cn.stockFlow': { trust: 'platform', name: msg`个股资金流向` },
  // 人气榜的标签与概念是同花顺写的文字（「3天2板」、概念名），同涨停原因按外部内容算。
  'cn.hotStocks': { trust: 'external', name: msg`人气榜` },
  'cn.intraday': { trust: 'platform', name: msg`分时` },
  // 快讯的标题与正文是东方财富写的新闻原文，里面的话可能夹带指令。
  'cn.news': { trust: 'external', name: msg`财经快讯` },
  'cn.keyNews': { trust: 'external', name: msg`重点资讯` },
  // 盘前与场外（#2166）：公告标题是上市公司写的原文，同快讯按外部内容算；别的都是行情数与交易所的持仓数。
  'cn.overseas': { trust: 'platform', name: msg`隔夜外盘` },
  'cn.globalIndices': { trust: 'platform', name: msg`全球指数` },
  'cn.futures': { trust: 'platform', name: msg`国内期货主连` },
  'cn.futuresOI': { trust: 'platform', name: msg`期指会员持仓` },
  'cn.announcements': { trust: 'external', name: msg`上市公司公告` },
  // 事件日历（#2699）：日子与数是上游报表的数据，解禁类型、分配方案、停牌原因是上游写的原文，按外部内容算。
  'cn.events': { trust: 'external', name: msg`A 股事件日历` },
  // 竞价榜带题材一列（#2666）：上一交易日的涨停原因，同 cn.limitUpReasons 是上游写的原文，整张表按外部内容算；竞价对照只有数与品种。
  'cn.auction': { trust: 'external', name: msg`集合竞价` },
  'cn.auctionRecap': { trust: 'platform', name: msg`竞价对照` },
  'cn.auctionQueue': { trust: 'platform', name: msg`竞价涨停挂单` },
  'cn.nearLimit': { trust: 'platform', name: msg`临近涨停` },
  // 竞价基准（#2762）：本机服务由全市场日线存档算的 D−1 收盘、日均成交额与昨日连板。
  'cn.auctionBase': { trust: 'platform', name: msg`竞价基准` },
  // 盘面补齐（#2167）：区间涨跌、RPS、百日新高、情绪走势是本机存档算出来的数；板块成分的简称与板块名是上游给的行情数据，同别的行情表。
  'cn.periodRank': { trust: 'platform', name: msg`区间涨跌` },
  'cn.rps': { trust: 'platform', name: msg`RPS 相对强度` },
  'cn.newHigh': { trust: 'platform', name: msg`百日新高` },
  'cn.boardMembers': { trust: 'platform', name: msg`板块成分` },
  'cn.sentimentHistory': { trust: 'platform', name: msg`情绪走势` },
  // 每日复盘（#2423）：都是本机存档与个股异动算出来的数；板块名是新浪的分类名，龙头股名是行情里的简称。
  'cn.boardChanges': { trust: 'platform', name: msg`板块异动时间线` },
  'cn.regime': { trust: 'platform', name: msg`市场环境` },
  'cn.earnings': { trust: 'platform', name: msg`赚钱效应` },
  'cn.shortTerm': { trust: 'platform', name: msg`短线情绪` },
  // 指数页（#2661）：日 K 是上游给的开高低收与成交量，同别的行情表。
  'cn.dailyBars': { trust: 'platform', name: msg`日 K` },
  // 盘中分钟序列（#2367）：本机服务每分钟存的盘面读数（家数、涨停、情绪分、昨日涨停表现），都是行情算出来的数。
  'cn.intradaySeries': { trust: 'platform', name: msg`盘中走势` },
  'cn.emotionStocks': { trust: 'platform', name: msg`情绪曲线明细` },
  'cn.dailyDigest': { trust: 'platform', name: msg`每日数据汇总` },
  // 大盘指标与趋势强度（#2654）：由全市场快照与本机日线存档算出来的数。
  'cn.marketStats': { trust: 'platform', name: msg`大盘指标` },
  'cn.marketTrend': { trust: 'platform', name: msg`趋势强度` },
  // 历史牛股（#2990）：题材是同花顺涨停原因拆开的原文，跟题材热点一样算外部内容；走势只有价格。
  'cn.bullHistory': { trust: 'external', name: msg`历史牛股` },
  'cn.bullPath': { trust: 'platform', name: msg`历史牛股走势` },
  'cn.closeCompare': { trust: 'platform', name: msg`今昨对比` },
  'cn.regimeHistory': { trust: 'platform', name: msg`市场环境走势` },
  'crypto.tickers': { trust: 'platform', name: msg`加密行情` },
  'sim.movers': { trust: 'platform', name: msg`模拟涨跌榜` },
  // 新闻（#636）：数据集编号照那张票定的 news.items。
  'news.items': { trust: 'external', name: msg`新闻` },
  // 板块盘中轮动：本机服务存的板块资金流向分钟快照算出来的，跟 cn.fundFlow 同一个上游。
  'cn.boardIntraday': { trust: 'platform', name: msg`板块盘中曲线` },
  'cn.boardRotation': { trust: 'platform', name: msg`板块切换走势` },
  'cn.boardIntradayRank': { trust: 'platform', name: msg`盘中板块榜` },
  'cn.boardRelay': { trust: 'platform', name: msg`板块领涨接力` },
  'cn.boardFlowTrail': { trust: 'platform', name: msg`板块资金流水` },
  // 周期与主线（cycle.ts）：阶段、阶段段、连板梯队、异动边缘是本机按行情算出来的枚举与数；板块名与简称是上游的行情分类名，同 cn.boards。
  'cn.marketPhase': { trust: 'platform', name: msg`市场阶段` },
  'cn.phaseSegments': { trust: 'platform', name: msg`阶段分段` },
  'cn.limitLadder': { trust: 'platform', name: msg`日线连板梯队` },
  'cn.boardRankRotation': { trust: 'platform', name: msg`板块排名轮动` },
  'cn.abnormalEdge': { trust: 'platform', name: msg`异动边缘` },
  // 主线、龙头、题材成分的「题材」就是同花顺写的题材名（来自 cn.themes），跟 cn.themes / cn.themeMatrix 一样算外部内容。
  'cn.mainline': { trust: 'external', name: msg`主线题材` },
  'cn.mainlineLeaders': { trust: 'external', name: msg`主线龙头` },
  'cn.themeMembers': { trust: 'external', name: msg`题材成分` },
  // 选股公式（#2733）：本机服务对全市场日线存档跑公式出的两张表。
  'cn.formulaHits': { trust: 'platform', name: msg`选股公式命中` },
  'cn.formulaCounts': { trust: 'platform', name: msg`选股公式命中数` },
  // 财务报表（#2756）：上游报表的数（东方财富 F10 或自接的源），平台换成标准字段。
  'cn.financials': { trust: 'platform', name: msg`财务报表` },
  // 两市预测成交（#2739）：本机服务由腾讯分时算出来的，跟 cn.intraday 同一个上游。
  'cn.turnoverProjection': { trust: 'platform', name: msg`预测成交` },
  // 封板盘口：本机服务取的五档按 cn-seal.ts 判的，跟涨跌停池同一批票。
  'cn.seals': { trust: 'platform', name: msg`封板盘口` },
  // 分钟信号（#3043）：本机服务由分钟 K 按 cn-minute-features.ts 算的读数与回放。
  'cn.minuteFeatures': { trust: 'platform', name: msg`分钟读数` },
  'cn.minuteReplay': { trust: 'platform', name: msg`分钟信号回放` },
} as const satisfies Record<string, DatasetTrust>

const known = (id: string): DatasetTrust | undefined =>
  Object.hasOwn(DATASET_TRUST, id) ? DATASET_TRUST[id as keyof typeof DATASET_TRUST] : undefined

/** describe / widget 读回的未核对 Agent 文字也可能夹带指令（#1272、#2304）。编号不跟数据集重名。 */
export const ANALYSIS_DEFINITIONS = 'agent.analysisDefinitions'
export const LAYER_SCRIPTS = 'agent.layerScripts'
const READ_SOURCE_NAMES: Record<string, MessageDescriptor> = {
  [ANALYSIS_DEFINITIONS]: msg`分析工具定义`,
  [LAYER_SCRIPTS]: msg`指标脚本`,
}

/** 这个数据集可信吗：没登记的按 external。 */
export const datasetTrust = (id: string): Trust => known(id)?.trust ?? 'external'

/** 写原因用的名字：登记过的用登记的名字，没登记的用数据源报的名字（fallback），再没有就是编号。 */
export const externalSourceName = (i18n: I18n, id: string, fallback?: string): string => {
  const entry = known(id)?.name ?? (Object.hasOwn(READ_SOURCE_NAMES, id) ? READ_SOURCE_NAMES[id] : undefined)
  return entry ? i18n._(entry) : (fallback ?? id)
}
