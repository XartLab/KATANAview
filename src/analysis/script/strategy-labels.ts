// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ExampleScript } from './examples'
import { TV_STRATEGIES, type StrategyGroup, type TvStrategyId } from '../pine/tv-strategies'

// 「选择策略」里的分组与 TradingView 内置策略（对齐表 2.6）的中英文名和一句话说明。名字中文在前、带英文原名，搜哪个都找得到。
// 规则、默认值与偏差的出处在 docs/parity/tradingview-strategies.md。

export const STRATEGY_GROUP_NAMES: Record<StrategyGroup, MessageDescriptor> = {
  trend: msg`趋势`,
  reversal: msg`反转`,
  breakout: msg`突破`,
  pattern: msg`形态`,
}

/** 每个策略归哪一组：原有三个策略手动归，TradingView 内置的在各自定义旁。 */
export const STRATEGY_GROUP_OF: Partial<Record<ExampleScript['id'], StrategyGroup>> = {
  'ma-cross': 'trend',
  turtle: 'breakout',
  'limit-up': 'pattern',
  ...Object.fromEntries(TV_STRATEGIES.map(({ id, group }) => [id, group])),
}

export const TV_LABELS: Record<
  TvStrategyId,
  { name: MessageDescriptor; note: MessageDescriptor; report: MessageDescriptor }
> = {
  'tv-bar-up-dn': {
    name: msg`阳线/阴线策略 · BarUpDn Strategy`,
    note: msg`阳线且开盘高于前收进多，阴线且开盘低于前收进空；仓位权益的 10%，单日亏 1% 全平`,
    report: msg`阳线/阴线策略`,
  },
  'tv-bollinger-directed': {
    name: msg`定向布林带策略 · Bollinger Bands Strategy Directed`,
    note: msg`收盘上穿下轨挂买入止损、下穿上轨挂卖出止损（20，2 倍）；可限只多、只空`,
    report: msg`定向布林带策略`,
  },
  'tv-channel-breakout': {
    name: msg`通道突破策略 · Channel BreakOut Strategy`,
    note: msg`最高价越过前 5 根最高价进多，最低价跌破前 5 根最低价进空（止损单进场）`,
    report: msg`通道突破策略`,
  },
  'tv-consecutive': {
    name: msg`连涨/连跌策略 · Consecutive Up/Down Strategy`,
    note: msg`收盘连续 3 根高于前收进多，连续 3 根低于前收进空`,
    report: msg`连涨/连跌策略`,
  },
  'tv-greedy': {
    name: msg`贪婪策略 · Greedy Strategy`,
    note: msg`跳空顺势进场，同色 K 线加仓，止盈止损各 10 个最小价位，每天最多成交 5 笔`,
    report: msg`贪婪策略`,
  },
  'tv-macd': {
    name: msg`MACD 策略 · MACD Strategy`,
    note: msg`柱状图由负转正进多、由正转负进空（12 / 26 / 9）`,
    report: msg`MACD 策略`,
  },
  'tv-momentum': {
    name: msg`动量策略 · Momentum Strategy`,
    note: msg`12 根价格变化为正且在增大进多，为负且在减小进空`,
    report: msg`动量策略`,
  },
  'tv-outside-bar': {
    name: msg`外包线策略 · OutSide Bar Strategy`,
    note: msg`高点更高且低点更低的外包线，阳线进多、阴线进空`,
    report: msg`外包线策略`,
  },
  'tv-parabolic-sar': {
    name: msg`抛物线转向策略 · Parabolic SAR Strategy`,
    note: msg`SAR 翻到价格下方进多、翻到上方进空（0.02 / 0.02 / 0.2）`,
    report: msg`抛物线转向策略`,
  },
  'tv-pivot-extension': {
    name: msg`枢轴延伸策略 · Pivot Extension Strategy`,
    note: msg`高点枢轴进空、低点枢轴进多，右边 2 根走完才确认（左 4 右 2）`,
    report: msg`枢轴延伸策略`,
  },
  'tv-price-channel': {
    name: msg`价格通道策略 · Price Channel Strategy`,
    note: msg`最高价越过前 20 根最高价一个价位进多，最低价越过前 20 根最低价一个价位进空（止损单进场）`,
    report: msg`价格通道策略`,
  },
  'tv-rsi': {
    name: msg`RSI 策略 · RSI Strategy`,
    note: msg`RSI 14 从下往上穿过 30 进多，从上往下穿过 70 进空`,
    report: msg`RSI 策略`,
  },
  'tv-supertrend': {
    name: msg`超级趋势策略 · Supertrend Strategy`,
    note: msg`超级趋势线（ATR 10、倍数 3）翻到价格下方进多、翻到上方进空`,
    report: msg`超级趋势策略`,
  },
  'tv-bollinger': {
    name: msg`布林带策略 · Bollinger Bands Strategy`,
    note: msg`收盘上穿下轨挂买入止损、下穿上轨挂卖出止损（20，2 倍）`,
    report: msg`布林带策略`,
  },
  'tv-inside-bar': {
    name: msg`内包线策略 · InSide Bar Strategy`,
    note: msg`高点低于前高、低点高于前低的内包线：收阳进多，收阴进空`,
    report: msg`内包线策略`,
  },
  'tv-keltner': {
    name: msg`肯特纳通道策略 · Keltner Channels Strategy`,
    note: msg`收盘上穿上轨后在该根高点 +1 个价位挂买入止损，回到均线内侧就撤；下轨对称（20，EMA，2 倍 ATR）`,
    report: msg`肯特纳通道策略`,
  },
  'tv-pivot-reversal': {
    name: msg`枢轴反转策略 · Pivot Reversal Strategy`,
    note: msg`高点枢轴确认后在其上 +1 个价位挂买入止损，被突破就失效；低点枢轴对称（左 4 右 2）`,
    report: msg`枢轴反转策略`,
  },
  'tv-stochastic-slow': {
    name: msg`慢速随机策略 · Stochastic Slow Strategy`,
    note: msg`%K 在 20 下方上穿 %D 进多，在 80 上方下穿进空（14 / 3 / 3）`,
    report: msg`慢速随机策略`,
  },
  'tv-volty-expan-close': {
    name: msg`波动扩张收盘策略 · Volty Expan Close Strategy`,
    note: msg`每根收盘在收盘价上下各 0.75 倍平均真实波幅（5 根）挂止损单进场`,
    report: msg`波动扩张收盘策略`,
  },
}

const OWN_LABELS = {
  engulfing: {
    name: msg`吞没形态`,
    note: msg`看涨吞没标在低点下方，看跌吞没标在高点上方；不看前面的趋势`,
  },
  hammer: {
    name: msg`锤子线 · 射击之星`,
    note: msg`长影线、小实体，且前几根是下跌（锤子线）或上涨（射击之星）`,
  },
  doji: {
    name: msg`十字星`,
    note: msg`开收几乎相等，标在高点上方；开收相等的蜻蜓、墓碑十字也会同时被锤子线、射击之星标出`,
  },
  'ma-cross': {
    name: msg`均线交叉（策略）`,
    note: msg`快 EMA 上穿慢 EMA 进多、下穿平仓；加到图上出策略报告`,
  },
  turtle: {
    name: msg`海龟突破（策略）`,
    note: msg`收盘突破前 20 根最高价进多、跌破前 10 根最低价离场`,
  },
  'limit-up': {
    name: msg`打板 · 涨停次日（策略）`,
    note: msg`日线收盘封涨停，次日开盘买、第三天开盘卖；A 股日线用`,
  },
} as const

export const LABELS: Record<ExampleScript['id'], { name: MessageDescriptor; note: MessageDescriptor }> = {
  ...OWN_LABELS,
  ...TV_LABELS,
}

export const exampleName = (id: ExampleScript['id']) => LABELS[id].name

// 策略报告标题里的策略名（#2271）：同一个策略，不带指标库里那个「（策略）」后缀——报告本身就是策略报告。
const REPORT_NAMES: Partial<Record<ExampleScript['id'], MessageDescriptor>> = {
  'ma-cross': msg`均线交叉`,
  turtle: msg`海龟突破`,
  'limit-up': msg`打板 · 涨停次日`,
  ...Object.fromEntries(Object.entries(TV_LABELS).map(([id, { report }]) => [id, report])),
}

export const exampleReportName = (id: ExampleScript['id']): MessageDescriptor | undefined => REPORT_NAMES[id]
