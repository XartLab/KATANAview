// SPDX-License-Identifier: AGPL-3.0-only
import { DATASET_SHAPES, type DatasetShape } from '@katanaview/market/wire/dataset'
import type { Intent } from './definition'
import { KIT_VIEWS } from './kit-views'

// 视图按数据形状挂（决策记录 0058）：目录里每个组件声明它吃哪种形状的表，或者它不吃表（排版、文字、输入、单个读数）。
// 同一形状的数据集能在这些视图之间换着画；要一个新功能时先找形状对得上的视图，做成工具（数据集 + 定义），不加组件。
// 只有出现新的形状或新的交互，才往目录里加组件（0030 第 4 条「按需加组件」的判据）。
// 参照：Grafana dataplane 的数据种类（timeseries、numeric、logs、heatmap）与 TradingView「任何序列都能画在图上」，见 0058。

/** 不吃表的组件：排版、文字、输入，或者只读一个数（值来自平台函数，跟表的形状无关）。 */
type NotRows = 'layout' | 'text' | 'input' | 'value'

/** 目录里每个组件吃什么：形状清单，或者不吃表。新加组件必须在这里登记（shapes.test.ts 查）。 */
export const VIEW_SHAPES: Readonly<Record<string, readonly DatasetShape[] | NotRows>> = {
  Column: 'layout',
  Row: 'layout',
  Grid: 'layout',
  Sidebar: 'layout',
  Text: 'text',
  Headline: 'text',
  Badge: 'text',
  NumberInput: 'input',
  TextInput: 'input',
  Select: 'input',
  DateRange: 'input',
  FilterPills: 'input',
  Button: 'input',
  Readout: 'value',
  Gauge: 'value',
  Sparkline: 'value',
  // 任何表都能先出一张表格（0030 第 3 条）。
  Table: DATASET_SHAPES,
  GroupedList: ['table'],
  BarList: ['table'],
  Treemap: ['table'],
  SegmentBar: ['table'],
  Histogram: ['table'],
  Attribution: ['table'],
  Rating: ['table'],
  Ladder: ['table'],
  Waterfall: ['table', 'series'],
  Series: ['series'],
  AiInsightCard: ['series'],
  // Vega-Lite 子集（0039）：按编码画，表、序列、热力格都能画。
  Plot: ['table', 'series', 'matrix'],
  Feed: ['event'],
  Timeline: ['event'],
  Calendar: ['event'],
  // A 股件（#2194）：要的是字段角色推不出的东西（题材与成员两张表、封板时刻、涨停原因），view-switch.ts 的 BINDERS 不登记它们，所以不进「换个画法」的候选。
  MarketPulse: 'value',
  Sentiment: 'value',
  EmotionRadar: 'value',
  ThemeCards: ['table'],
  LimitTimeline: ['table'],
  // 指数页（#2661）：日 K 要开高低收、分时要昨收，字段角色推不出，不进「换个画法」的候选（同上）。
  Candles: ['series'],
  Intraday: ['series'],
  // RPS 强度的整格（#2674）：只认 cn.rps 的列（redHistory、listed365），同样不进「换个画法」的候选。
  RpsBoard: ['table'],
  // 恐贪指数的整格（#2679）：只认 cn.sentimentHistory 的列，同样不进「换个画法」的候选。
  FearGreedBoard: ['series'],
  // 每日数据汇总与今昨对比（#2681）：只认 cn.dailyDigest 的列，同样不进候选。
  DailyDigest: ['table'],
  CloseCompare: ['table'],
  // 板块盘中轮动（#2675）：三张表（曲线、切换走势、榜单）一起画，同上不进「换个画法」的候选；主表 lines 是长表的 series。
  BoardRotation: ['series'],
  // 资金轮动（#3124）：只认 cn.boardFlowTrail 的列（一个板块一行带全天流水），同上不进「换个画法」的候选。
  MoneyShift: ['table'],
  // 连板回放（#3124）：只认 cn.ladder 的列，同上不进「换个画法」的候选。
  LadderReplay: ['table'],
  // 板块强弱图（#3124）：只认 cn.boardRankRotation 的列，同上不进「换个画法」的候选。
  BoardQuadrant: ['table'],
  // 点开的板块里的票（#3124）：只认 cn.themeMembers 的列，同上不进「换个画法」的候选。
  BoardMembers: ['table'],
  // 明日连板概率（#3124）：只认 cn.ladder 的列，同上不进「换个画法」的候选。
  NextSeal: ['table'],
  // 涨停留存（#3124）：只认 cn.auctionQueue 的列，同上不进「换个画法」的候选。
  AuctionHold: ['table'],
  // 临近涨停（#2453）：只认 cn.nearLimit 的列，同上。
  NearLimit: ['table'],
  // 看板报头、题材龙头、打板盈亏（#3124）：各认几张固定的 A 股表，同上。
  MarketHead: ['table'],
  ThemeLanes: ['table'],
  SealOutcome: ['table'],
  // 概念强度（#2856）：只认 cn.fundFlow 的列（板块代码与涨跌幅），成分由件自己取，同上不进「换个画法」的候选。
  BoardStrength: ['table'],
  // 选股公式（#2733）：命中表与命中数两张一起画，只认 cn.formulaHits / cn.formulaCounts 的列，同上不进「换个画法」的候选。
  FormulaScreen: ['table'],
  // 财务分析（#2756）：只认 cn.financials 的列（报告期、公告日、三表科目），同上不进「换个画法」的候选。
  Financials: ['table'],
  // 题材涨停（#2739）：四池一起画、预测成交只认 cn.turnoverProjection 的列，同上不进「换个画法」的候选。
  LimitDesk: ['table'],
  TurnoverForecast: ['series'],
  // 封板盘口（#2768）：只认 cn.seals 的列，同上不进「换个画法」的候选。
  SealBook: ['table'],
  // 「盘前盘中盘后」照样例加的三格（#3124）：只认各自那几张表的列，同上。
  DeskFocus: ['table'],
  PrevSealed: ['table'],
  RecapHead: ['table'],
  // 情绪走势（#2703）：逐日序列加某天的明细两张表、叠指数日 K，同上不进「换个画法」的候选。
  EmotionCurves: ['series'],
  // A 股事件日历（#2699）：周视图、列表、读数都在件里，只认 cn.events 的列，同上不进「换个画法」的候选。
  CnEvents: ['event'],
  // 重点资讯：只认 cn.keyNews 的列，同上不进「换个画法」的候选。
  KeyNews: ['event'],
  // 历史牛股（#2990）：排行加选中那只的走势两张表，只认 cn.bullHistory / cn.bullPath 的列，同上不进「换个画法」的候选。
  BullHistory: ['table'],
  // 今日重要提醒（#2745）：只认 cn.announcements 的列与表头的 coverage，同上不进「换个画法」的候选。
  ReminderList: ['event'],
  // 最强题材的池子明细（#3004）：只认 cn.ladder 的列（涨停原因、连板、成交额、几天几板），同上不进「换个画法」的候选。
  ThemePool: ['table'],
  // 竞价（#2666）：对照卡、药丸、竞价榜都在件里，只认 cn.auction 的列，同上不进「换个画法」的候选。
  AuctionDesk: ['table'],
  // 竞价评分（#2762）：竞价榜与基准两张表一起打分，同上不进「换个画法」的候选。
  AuctionScore: ['table'],
  // 盘中异动聚合、5 分钟涨速、行情明细（#2689）：只认各自数据集的列（signals、speed 与 sampleMinutes），同上不进「换个画法」的候选。
  IntradaySignals: ['table'],
  SpeedBoard: ['table'],
  QuotesGrid: ['table'],
  // 分钟信号（#3043）：只认 cn.minuteFeatures 的列，回放由件自己取，同上不进「换个画法」的候选。
  MinuteSignals: ['series'],
  // 分数周期（#2643）：要阶段的 id 与语气、阈值，同样不进「换个画法」的候选。
  ScoreCycle: ['series'],
  ...Object.fromEntries(
    Object.entries(KIT_VIEWS).map(([name, { kind }]) => [
      name,
      kind === 'layout' || kind === 'input' || kind === 'text' || kind === 'value' ? kind : [kind],
    ]),
  ),
}

/** 能画这种形状的组件，目录里的顺序。 */
export function viewsFor(shape: DatasetShape): string[] {
  return Object.entries(VIEW_SHAPES).flatMap(([name, takes]) =>
    Array.isArray(takes) && takes.includes(shape) ? [name] : [],
  )
}

/**
 * 意图 → 能画它的组件，按推荐顺序（决策记录 0059，意图九类照 FT Visual Vocabulary，见 definition.ts 的 INTENTS）。
 * 同一个意图常有几种画法：第一个是默认，Agent 与「换个画法」按这个顺序列候选。
 * 空间（spatial）没有：目录里没有地图，要做是新的形状或新交互，先照 0058 第 3 条改 `DATASET_SHAPES` 或 `VIEW_SHAPES`。
 * 组件名必须在目录里（shapes.test.ts 钉住）。
 */
export const INTENT_VIEWS: Readonly<Record<Intent, readonly string[]>> = {
  ranking: ['BarList', 'Table', 'KatanaCompsTable'],
  change: ['Series', 'Sparkline', 'Plot'],
  partToWhole: ['Treemap', 'SegmentBar'],
  distribution: ['Histogram', 'Plot'],
  deviation: ['Waterfall', 'BarList', 'Plot'],
  correlation: ['Plot'],
  magnitude: ['BarList', 'Readout', 'Gauge'],
  flow: ['Attribution', 'Waterfall'],
  spatial: [],
}
