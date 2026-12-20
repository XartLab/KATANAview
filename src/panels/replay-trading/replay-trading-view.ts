// SPDX-License-Identifier: AGPL-3.0-only
import {
  type JournalStats,
  type NavSummary,
  type Dec,
  type JournalRow,
  type Money,
  REPLAY_SIDES,
  type ReplayReport,
  type ReplaySide,
  formatAmount,
  formatMoneyAmount,
  formatSignedMoney,
} from '@katanaview/ledger'
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import type { LcdTone } from '../../ui/Lcd'
import { formatDuration, formatPercent, formatRatio, pnlClass } from '../ledger-tables/journal-view'
import { translateMessage } from '../../i18n/translate-message'
import { tableCsv } from '@katana-ui/react/blocks'
import { textOf } from '../../i18n/text'
import type { DataColumn } from '../kit/table/DataTable'
import type { ColumnSpec } from '../kit/types'

// 「回放交易」面板的纯函数（#253）：报告 → 四页指标表（绩效、交易分析、风险与绩效比率各三列：全部 / 多头 / 空头）、概览的数字、导出。
// 页签名与"Performance 和 List of trades 能导出"照 TradingView 帮助中心 support/solutions/43000691889（2026-10-11 读）；
// 每页放哪些指标帮助中心没写，下面的挑法是我们按交易日志已有的指标定的（待核对）。所有数字来自 ledger/replay-report.ts，
// 那里用的是交易日志的统计，这里只排版，不再算一遍。

// 页签名是描述符（msg），渲染处用 i18n._ 翻（SessionView 的 Segmented、设置的字段选项）。
export const PAGES = [
  ['overview', msg`概览`],
  ['performance', msg`绩效`],
  ['analysis', msg`交易分析`],
  ['ratios', msg`风险比率`],
  ['trades', msg`交易列表`],
] as const
export type ReplayPage = (typeof PAGES)[number][0]
export const isPage = (value: unknown): value is ReplayPage => PAGES.some(([id]) => id === value)

export type Tone = '' | 'is-up' | 'is-down'
export type Cell = { text: string; tone: Tone }
export type MetricRow = {
  id: string
  label: string
  hint: string
  /** 全部 / 多头 / 空头；只对「全部」有意义的指标（占初始资金的比例）后两格是 null。 */
  cells: [Cell, Cell | null, Cell | null]
}

const plain = (text: string): Cell => ({ text, tone: '' })
// 金额按账户币种的位数写（#336）；手续费不截位（小额的按币种位数会写成 0.00）
const pnl = (value: Dec | null, currency: string): Cell =>
  value === null ? { text: '—', tone: '' } : { text: formatSignedMoney(value, currency), tone: pnlClass(value) as Tone }
const money = (list: readonly Money[]): string => {
  if (list.length === 0) return '0'
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 列表的分隔符（顿号式的逗号），不是文案
  return list.map((fee) => `${formatAmount(fee.amount)} ${fee.currency}`).join('，')
}

type Metric = {
  id: string
  label: MessageDescriptor
  hint: MessageDescriptor
  of: (stats: JournalStats, currency: string) => Cell
  /** 只给「全部」那一列（多头 / 空头的占比没有定义）。 */
  allOnly?: (report: ReplayReport) => Cell
}

const row = (report: ReplayReport, metric: Metric): MetricRow => {
  const sides = REPLAY_SIDES.map(([side]) => metric.of(report.stats[side], report.currency)) as [Cell, Cell, Cell]
  return {
    id: metric.id,
    label: i18n._(metric.label),
    hint: i18n._(metric.hint),
    cells: metric.allOnly ? [metric.allOnly(report), null, null] : sides,
  }
}

const PERFORMANCE: Metric[] = [
  {
    id: 'net',
    label: msg`净盈亏`,
    hint: msg({ message: '已平仓的盈亏合计，已扣同币种手续费', context: 'tooltip' }),
    of: (s, c) => pnl(s.netPnl, c),
  },
  {
    id: 'return',
    label: msg`收益率`,
    hint: msg({ message: '净盈亏 ÷ 初始资金；没设初始资金时没有', context: 'tooltip' }),
    of: () => plain('—'),
    allOnly: (r) => ({
      text: formatPercent(r.returnRatio, 2),
      tone: pnlClass(r.returnRatio === null ? null : String(r.returnRatio)) as Tone,
    }),
  },
  {
    id: 'gross-profit',
    label: msg`总盈利`,
    hint: msg({ message: '盈利笔的净盈亏合计', context: 'tooltip' }),
    of: (s, c) => pnl(s.grossProfit, c),
  },
  {
    id: 'gross-loss',
    label: msg`总亏损`,
    hint: msg({ message: '亏损笔的净盈亏合计', context: 'tooltip' }),
    of: (s, c) => ({
      text: s.grossLoss.isZero() ? '0' : formatSignedMoney(s.grossLoss.negated(), c),
      tone: s.grossLoss.isZero() ? '' : 'is-down',
    }),
  },
  {
    id: 'fees',
    label: msg`佣金合计`,
    hint: msg({ message: '进了统计的这些平仓分摊到的手续费', context: 'tooltip' }),
    of: (s) => plain(money(s.fees)),
  },
  {
    id: 'profit-factor',
    label: msg`盈亏比`,
    hint: msg({ message: '盈利笔合计 ÷ 亏损笔合计的绝对值', context: 'tooltip' }),
    of: (s) => plain(formatRatio(s.profitFactor)),
  },
  {
    id: 'max-drawdown',
    label: msg`最大回撤`,
    hint: msg({ message: '已平盈亏的累计曲线上，从高点到之后低点的最大跌幅（金额，不含浮动）', context: 'tooltip' }),
    of: (s, c) => ({
      text: s.maxDrawdown.isZero() ? '0' : formatSignedMoney(s.maxDrawdown.negated(), c),
      tone: s.maxDrawdown.isZero() ? '' : 'is-down',
    }),
  },
  {
    id: 'max-drawdown-ratio',
    label: msg`最大回撤占初始资金`,
    hint: msg({ message: '最大回撤 ÷ 初始资金（分母怎么取：待核对）；没设初始资金时没有', context: 'tooltip' }),
    of: () => plain('—'),
    allOnly: (r) => plain(formatPercent(r.drawdownRatio, 2)),
  },
]

const ANALYSIS: Metric[] = [
  {
    id: 'trades',
    label: msg`总笔数`,
    hint: msg({ message: '一次平仓对一次开仓算一笔', context: 'tooltip' }),
    of: (s) => plain(String(s.trades)),
  },
  {
    id: 'wins',
    label: msg`盈利笔数`,
    hint: msg({ message: '净盈亏大于 0', context: 'tooltip' }),
    of: (s) => plain(String(s.wins)),
  },
  {
    id: 'losses',
    label: msg`亏损笔数`,
    hint: msg({ message: '净盈亏小于 0', context: 'tooltip' }),
    of: (s) => plain(String(s.losses)),
  },
  {
    id: 'breakeven',
    label: msg`平局笔数`,
    hint: msg({ message: '净盈亏等于 0', context: 'tooltip' }),
    of: (s) => plain(String(s.breakeven)),
  },
  {
    id: 'win-rate',
    label: msg`胜率`,
    hint: msg({ message: '盈利笔数 ÷ 总笔数', context: 'tooltip' }),
    of: (s) => plain(formatPercent(s.winRate)),
  },
  {
    id: 'avg-win',
    label: msg`平均盈利`,
    hint: msg({ message: '盈利笔净盈亏的平均', context: 'tooltip' }),
    of: (s, c) => pnl(s.avgWin, c),
  },
  {
    id: 'avg-loss',
    label: msg`平均亏损`,
    hint: msg({ message: '亏损笔净盈亏的平均', context: 'tooltip' }),
    of: (s, c) => pnl(s.avgLoss, c),
  },
  {
    id: 'payoff',
    label: msg`平均盈亏比`,
    hint: msg({ message: '平均盈利 ÷ 平均亏损的绝对值', context: 'tooltip' }),
    of: (s) => plain(formatRatio(s.payoffRatio)),
  },
  {
    id: 'best',
    label: msg`最大单笔盈利`,
    hint: msg({ message: '净盈亏最大的一笔', context: 'tooltip' }),
    of: (s, c) => pnl(s.best, c),
  },
  {
    id: 'worst',
    label: msg`最大单笔亏损`,
    hint: msg({ message: '净盈亏最小的一笔', context: 'tooltip' }),
    of: (s, c) => pnl(s.worst, c),
  },
  {
    id: 'consec-wins',
    label: msg`最长连赢`,
    hint: msg({ message: '按平仓时间排，连续盈利的最多笔数', context: 'tooltip' }),
    of: (s) => plain(String(s.maxConsecWins)),
  },
  {
    id: 'consec-losses',
    label: msg`最长连亏`,
    hint: msg({ message: '按平仓时间排，连续亏损的最多笔数', context: 'tooltip' }),
    of: (s) => plain(String(s.maxConsecLosses)),
  },
  {
    id: 'avg-hold',
    label: msg`平均持仓时长`,
    hint: msg({ message: '平仓时间 − 开仓时间的平均', context: 'tooltip' }),
    of: (s) => plain(formatDuration(s.avgHoldMs)),
  },
]

const RATIOS: Metric[] = [
  {
    id: 'sharpe',
    label: msg`夏普比率`,
    hint: msg({
      message:
        '日盈亏的平均 ÷ 标准差 × √年化天数，无风险利率 0；少于 2 个交易日没有（口径与 TradingView 是否一致：待核对）',
      context: 'tooltip',
    }),
    of: (s) => plain(formatRatio(s.sharpe)),
  },
  {
    id: 'profit-factor',
    label: msg`盈亏比`,
    hint: msg({ message: '盈利笔合计 ÷ 亏损笔合计的绝对值', context: 'tooltip' }),
    of: (s) => plain(formatRatio(s.profitFactor)),
  },
  {
    id: 'payoff',
    label: msg`平均盈亏比`,
    hint: msg({ message: '平均盈利 ÷ 平均亏损的绝对值', context: 'tooltip' }),
    of: (s) => plain(formatRatio(s.payoffRatio)),
  },
  {
    id: 'recovery',
    label: msg`恢复系数`,
    hint: msg({ message: '净盈亏 ÷ 最大回撤', context: 'tooltip' }),
    of: (s) => plain(formatRatio(s.recoveryFactor)),
  },
  {
    id: 'win-rate',
    label: msg`胜率`,
    hint: msg({ message: '盈利笔数 ÷ 总笔数', context: 'tooltip' }),
    of: (s) => plain(formatPercent(s.winRate)),
  },
  {
    id: 'max-drawdown-ratio',
    label: msg`最大回撤占初始资金`,
    hint: msg({ message: '最大回撤 ÷ 初始资金；没设初始资金时没有', context: 'tooltip' }),
    of: () => plain('—'),
    allOnly: (r) => plain(formatPercent(r.drawdownRatio, 2)),
  },
]

export type MetricTables = { performance: MetricRow[]; analysis: MetricRow[]; ratios: MetricRow[] }

export function metricTables(report: ReplayReport): MetricTables {
  return {
    performance: PERFORMANCE.map((metric) => row(report, metric)),
    analysis: ANALYSIS.map((metric) => row(report, metric)),
    ratios: RATIOS.map((metric) => row(report, metric)),
  }
}

/**
 * 概览顶上的一行读数（组件卡 PerformanceReport 的 KPI 行：最多 6 格，每格点阵标签、LCD 大数、一行小字）。
 * tag：点阵小标签（≤ 8 个大写拉丁字母，照组件卡 LCDReadout）；hint：悬停提示，写中文名与口径；value：已格式化的数字，没有是 null；
 * note：数字下面的小字（币种、对比、口径）。数字颜色只有收益与回撤用涨跌色（PerformanceReport 的规则），其余中性。
 */
export type OverviewCard = {
  id: string
  tag: string
  hint: string
  value: string | null
  tone: LcdTone
  note: string
}

const toneOf = (tone: Tone): LcdTone => (tone === 'is-up' ? 'up' : tone === 'is-down' ? 'down' : 'neutral')
const signedPercent = (ratio: number | null, digits = 2): string =>
  ratio === null ? '—' : `${ratio > 0 ? '+' : ''}${formatPercent(ratio, digits)}`

/**
 * 概览页额外给的（#2710、#2716）：FIFO 回合数、按定版净值的最大回撤（还没有定版日时 null）、最新的净值点（权益格用）。
 * 结束弹窗没有行情，不给。
 */
export type OverviewNav = {
  rounds: number | null
  drawdown: Pick<NavSummary, 'maxDrawdown' | 'maxDrawdownRatio'> | null
  equity: Dec | null
}

/** 还没平的仓位（方向与已按数量步长写好的数量）：笔数那格的小字多写一行，免得「多 0」被读成没有多头仓位（#1680）。 */
export type OpenPosition = { long: boolean; qty: string }

/**
 * open：当前未平仓的仓位；有就在笔数那格多写一行「未平仓：多 1」，没有就不写。
 * floating：持仓的浮动盈亏合计（读 Gateway 的持仓，回放到的最新价算的；没有持仓或没有最新价是 null，权益那格的小字写 0）。
 * withFloating 是 false 时（结束弹窗：回放停了，没有最新价可算）权益那格的小字写初始资金。
 * 六格：净盈亏、权益、最大回撤、胜率、盈亏比、笔数；原来的初始资金并进权益与头部的起点一行。
 */
export function overviewCards(
  report: ReplayReport,
  floating: Dec | null,
  withFloating = true,
  open: OpenPosition | null = null,
  nav: OverviewNav | null = null,
): OverviewCard[] {
  const all = report.stats.all
  const unit = report.currency
  const net = pnl(all.netPnl, unit)
  const noTrades = all.trades === 0
  // 有净值序列时（概览页）权益取最新的净值点：已平盈亏按笔算会漏掉还没回到空仓的那一笔里已平掉的部分，跟净值对不上（#2716）
  const equity =
    report.finalEquity === null
      ? null
      : formatMoneyAmount(
          (
            nav?.equity ?? (withFloating && floating ? report.finalEquity.plus(floating) : report.finalEquity)
          ).toFixed(),
          unit,
        )
  const byTrip = nav !== null
  // 读数格窄（6 格一行时约 100px），小字要短，写不下的放进提示
  const noTripText = byTrip ? t`未回到空仓` : t`还没有平仓`
  const dd = nav?.drawdown ?? null
  const floatingText = floating === null ? formatMoneyAmount('0', unit) : formatSignedMoney(floating, unit)
  const drawdownTone: Tone = all.maxDrawdown.isZero() ? '' : 'is-down'
  return [
    {
      id: 'net',
      tag: 'NET',
      hint: byTrip
        ? t({
            message: `已平净盈亏，按笔（空仓到空仓）：回到空仓的那几笔的盈亏合计，已扣同币种手续费；还没回到空仓的那一笔里已平掉的部分不算，在下面的回合表里；小字是占初始资金的比例`,
            context: 'tooltip',
          })
        : t({
            message: `已平净盈亏：已平仓的盈亏合计，已扣同币种手续费；小字是占初始资金的比例`,
            context: 'tooltip',
          }),
      value: net.text,
      tone: toneOf(net.tone),
      note: byTrip
        ? `${t`按笔`} · ${report.returnRatio === null ? t`未设初始资金` : signedPercent(report.returnRatio)}`
        : `${report.returnRatio === null ? t`未设初始资金` : signedPercent(report.returnRatio)} · ${unit}`,
    },
    {
      id: 'equity',
      tag: 'EQUITY',
      hint: nav?.equity
        ? t({
            message: `权益：最新的净值点（初始资金 + 全部已实现盈亏 − 手续费 + 持仓按回放最新价的浮动盈亏），跟下面净值对基准同一份`,
            context: 'tooltip',
          })
        : withFloating && floating !== null
          ? t({ message: `权益：初始资金 + 已平净盈亏 + 浮动盈亏`, context: 'tooltip' })
          : t({
              message: `权益：初始资金 + 已平净盈亏；浮动盈亏是仓位按回放到的最新价算的盈亏，还没落袋，没有仓位时写 0`,
              context: 'tooltip',
            }),
      value: equity,
      tone: 'neutral',
      note:
        report.cash === null
          ? t`未设初始资金`
          : withFloating
            ? t`浮动 ${floatingText} ${unit}`
            : t`初始 ${formatMoneyAmount(report.cash.toFixed(), unit)} ${unit}`,
    },
    {
      id: 'drawdown',
      tag: 'MAX DD',
      hint: dd
        ? t({
            message: `最大回撤：每日定版净值（含浮动）从高点到之后低点的最大跌幅，跟下面净值对基准同一份；小字是比例，峰值从初始资金算起`,
            context: 'tooltip',
          })
        : t({
            message: `最大回撤：已平盈亏的累计曲线上，从高点到之后低点的最大跌幅（金额，不含浮动）；小字是占初始资金的比例`,
            context: 'tooltip',
          }),
      // 按定版净值时读数写比例（短，跟净值图回撤副区同一种写法），金额在小字；没设初始资金没有比例时写金额
      value: dd
        ? dd.maxDrawdownRatio !== null
          ? signedPercent(dd.maxDrawdownRatio)
          : dd.maxDrawdown.isZero()
            ? formatMoneyAmount('0', unit)
            : formatSignedMoney(dd.maxDrawdown, unit)
        : all.maxDrawdown.isZero()
          ? formatMoneyAmount('0', unit)
          : formatSignedMoney(all.maxDrawdown.negated(), unit),
      tone: dd ? (dd.maxDrawdown.isZero() ? 'neutral' : 'down') : toneOf(drawdownTone),
      note: dd
        ? dd.maxDrawdownRatio === null
          ? t`定版净值`
          : `${t`定版净值`}\n${dd.maxDrawdown.isZero() ? formatMoneyAmount('0', unit) : formatSignedMoney(dd.maxDrawdown, unit)}`
        : `${report.drawdownRatio === null ? '' : `${formatPercent(report.drawdownRatio, 2)} · `}${unit}`,
    },
    {
      id: 'win-rate',
      tag: 'WIN',
      hint: byTrip
        ? t({ message: `胜率，按笔（空仓到空仓）：盈利笔数 ÷ 总笔数；按回合的胜率在回合表头`, context: 'tooltip' })
        : t({ message: `胜率：盈利笔数 ÷ 总笔数`, context: 'tooltip' }),
      value: all.winRate === null ? null : formatPercent(all.winRate),
      tone: 'neutral',
      note: noTrades
        ? noTripText
        : all.breakeven
          ? t`${all.wins} 盈 / ${all.losses} 亏 / ${all.breakeven} 平`
          : t`${all.wins} 盈 / ${all.losses} 亏`,
    },
    {
      id: 'profit-factor',
      tag: 'PF',
      hint: t({ message: `盈亏比：盈利笔合计 ÷ 亏损笔合计的绝对值；没有亏损单时除数是 0，不写数`, context: 'tooltip' }),
      value: all.profitFactor === null || !Number.isFinite(all.profitFactor) ? null : formatRatio(all.profitFactor),
      tone: 'neutral',
      note: noTrades ? noTripText : all.profitFactor === Number.POSITIVE_INFINITY ? t`无亏损单` : t`盈利 ÷ 亏损`,
    },
    {
      id: 'trades',
      tag: 'TRADES',
      hint: byTrip
        ? t({
            message: `已平仓笔数，按笔（空仓到空仓）：回到空仓算一笔，还没平的仓位不计；小字另起一行写未平仓与 FIFO 回合数（一次平仓吃掉一个开仓批次的一段算一个回合）`,
            context: 'tooltip',
          })
        : t({
            message: `已平仓笔数：一次平仓对一次开仓算一笔，还没平的仓位不计，在小字里另写一行`,
            context: 'tooltip',
          }),
      value: String(all.trades),
      tone: 'neutral',
      note: openNote(
        t`已平仓 多 ${report.stats.long.trades} / 空 ${report.stats.short.trades}`,
        open,
        nav?.rounds ?? null,
      ),
    },
  ]
}

/** 读数窗小字的第二行（ReportCards 的样式按换行显示）：回合数（概览页才有）与未平仓仓位「未平仓：多 1」。 */
const openNote = (note: string, open: OpenPosition | null, rounds: number | null = null): string =>
  [
    note,
    open ? (open.long ? t`未平仓：多 ${open.qty}` : t`未平仓：空 ${open.qty}`) : null,
    rounds === null ? null : t`回合 ${rounds}`,
  ]
    .filter((part) => part !== null)
    .join('\n')

/** 持仓时长的 LCD 写法：读数窗里不放汉字（typography.md），写 3.2d、5.4h、1m40s、45s（组件卡 TradeStats 写 3.2d）。 */
export function formatHoldShort(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds >= 86_400) return `${(seconds / 86_400).toFixed(1)}d`
  if (seconds >= 3600) return `${(seconds / 3600).toFixed(1)}h`
  if (seconds >= 60) return seconds % 60 === 0 ? `${seconds / 60}m` : `${Math.floor(seconds / 60)}m${seconds % 60}s`
  return `${seconds}s`
}

/** 样本少于这么多笔，KPI 旁标「样本少」（组件卡 TradeStats 的规则：不隐藏，只标出来）。 */
export const FEW_TRADES = 30

/**
 * 交易分析页顶上的一行读数（组件卡 TradeStats 的 KPI 行，6 格）：笔数、胜率、盈亏比、期望（费后）、平均持仓、最大单笔亏损。
 * 标签照组件卡 TradeStats 的预览页写（比 LCDReadout 写的 8 个字母长，卡里就是这么写的）。只有期望与最大单笔亏损用涨跌色（组件卡的规则）。组件卡写的「平均持仓含中位」「胜率多空拆」里，中位数统计里没有：待补，先写平均。
 */
export function analysisCards(report: ReplayReport): OverviewCard[] {
  const { all, long, short } = report.stats
  const unit = report.currency
  const none = all.trades === 0
  const expectancy = none ? null : all.netPnl.div(all.trades)
  const expectancyCell = pnl(expectancy, unit)
  const loss = all.worst !== null && all.worst.lt(0) ? all.worst : null
  return [
    {
      id: 'trades',
      tag: 'TRADES',
      hint: t({ message: `交易数：一次平仓对一次开仓算一笔（先进先出配对）`, context: 'tooltip' }),
      value: String(all.trades),
      tone: 'neutral',
      note:
        all.trades < FEW_TRADES
          ? t`多 ${long.trades} / 空 ${short.trades} · 样本少`
          : t`多 ${long.trades} / 空 ${short.trades}`,
    },
    {
      id: 'win-rate',
      tag: 'WIN RATE',
      hint: t({ message: `胜率：盈利笔数 ÷ 总笔数；小字是多头、空头各自的胜率`, context: 'tooltip' }),
      value: all.winRate === null ? null : formatPercent(all.winRate),
      tone: 'neutral',
      note: none ? t`还没有平仓` : t`多 ${formatPercent(long.winRate)} / 空 ${formatPercent(short.winRate)}`,
    },
    {
      id: 'profit-factor',
      tag: 'PROFIT FACTOR',
      hint: t({ message: `盈亏比：盈利笔合计 ÷ 亏损笔合计的绝对值；没有亏损单时除数是 0，不写数`, context: 'tooltip' }),
      value: all.profitFactor === null || !Number.isFinite(all.profitFactor) ? null : formatRatio(all.profitFactor),
      tone: 'neutral',
      note: none
        ? t`还没有平仓`
        : all.profitFactor === Number.POSITIVE_INFINITY
          ? t`无亏损单`
          : t`平均盈亏比 ${formatRatio(all.payoffRatio)}`,
    },
    {
      id: 'expectancy',
      tag: 'EXPECTANCY',
      hint: t({ message: `期望：每笔平仓的平均净盈亏（费后）`, context: 'tooltip' }),
      value: expectancy === null ? null : expectancyCell.text,
      tone: toneOf(expectancyCell.tone),
      note: t`每笔 · ${unit}`,
    },
    {
      id: 'avg-hold',
      tag: 'AVG HOLD',
      hint: t({ message: `平均持仓时长：平仓时间 − 开仓时间的平均`, context: 'tooltip' }),
      value: all.avgHoldMs === null ? null : formatHoldShort(all.avgHoldMs),
      tone: 'neutral',
      note: t`平均`,
    },
    {
      id: 'worst',
      tag: 'MAX LOSS',
      hint: t({ message: `最大单笔亏损：净盈亏最小的一笔；小字是最长连亏`, context: 'tooltip' }),
      value: loss === null ? null : formatSignedMoney(loss, unit),
      tone: loss === null ? 'neutral' : 'down',
      note: none
        ? t`还没有平仓`
        : loss === null
          ? t`无亏损单`
          : t`最长连亏 ${plural(all.maxConsecLosses, { other: '# 笔' })}`,
    },
  ]
}

/** 绩效页导出的 CSV：指标、全部、多头、空头（TradingView 的绩效页能导出）。 */
export function performanceCsv(report: ReplayReport): string {
  const rows = metricTables(report).performance
  return tableCsv(
    [t`指标`, ...REPLAY_SIDES.map(([, name]) => t`${translateMessage(name)}（${report.currency}）`)],
    rows.map((metric) => [metric.label, ...metric.cells.map((cell) => cell?.text ?? '')]),
  )
}

export const SIDE_NAMES: Readonly<Record<ReplaySide, MessageDescriptor>> = {
  all: msg`全部`,
  long: msg`多头`,
  short: msg`空头`,
}

/** 交易列表导出的 CSV：列和顺序跟交易日志的日志页一样，行按平仓时间从早到晚。 */
export function tradesCsv(
  rows: readonly JournalRow[],
  columns: readonly DataColumn<JournalRow>[],
  specs: readonly ColumnSpec[],
): string {
  const byId = new Map(columns.map((column) => [column.id, column]))
  const sorted = [...rows].sort((a, b) => a.closeTime - b.closeTime)
  return tableCsv(
    specs.map((spec) => textOf(spec.label)),
    sorted.map((row) => specs.map((spec) => byId.get(spec.id)?.text(row) ?? '')),
  )
}

/** 结束弹窗里的数字：概览的那一行；回放停了，没有最新价可算浮动盈亏，权益不含它。 */
export const resultCards = (report: ReplayReport): OverviewCard[] => overviewCards(report, null, false)
