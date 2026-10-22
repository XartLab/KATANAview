// SPDX-License-Identifier: AGPL-3.0-only
import type { RuleLayer, SessionSpan, TradingRules } from './rules'

// A 股（沪、深、北）的交易规则数据：交易所默认值、板块 / 标记 / 类别的分层、休市日历。事实与出处见 #454 的调研笔记（2026-10-21 读）；
// 规则的形状与计算在 rules.ts。加别的市场照这个文件另写一份，不改 rules.ts。

const DAY = 86_400_000

function range(from: string, to: string): string[] {
  const days: string[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY)
    days.push(new Date(at).toISOString().slice(0, 10))
  return days
}

/**
 * 沪深的一个交易日（2026-07-06 起的现行规则，深交所《交易规则（2026年修订）》2.3.2、3.3.1、3.6.x）：
 * 09:15–09:25 开盘集合竞价，09:20 起不接受撤单；09:25–09:30 只收申报不撮合（撤单与否待核对，这里按不可撤）；连续竞价 09:30–11:30、13:00–14:57；
 * 14:57–15:00 收盘集合竞价、不可撤单（沪市基金 2026-07-06 起同样）；15:05–15:30 盘后固定价格交易（2026-07-06 起扩到沪深全部 A 股和 ETF）。
 */
const SH_SZ_SESSIONS: readonly SessionSpan[] = [
  { phase: 'open_auction', from: '09:15', to: '09:20', cancellable: true },
  { phase: 'open_auction', from: '09:20', to: '09:30', cancellable: false },
  { phase: 'continuous', from: '09:30', to: '11:30', cancellable: true },
  { phase: 'break', from: '11:30', to: '13:00', cancellable: true },
  { phase: 'continuous', from: '13:00', to: '14:57', cancellable: true },
  { phase: 'close_auction', from: '14:57', to: '15:00', cancellable: false },
  { phase: 'after_hours', from: '15:05', to: '15:30', cancellable: true },
]

/** 北交所：集合竞价、连续竞价、收盘集合竞价的时段与沪深相同；盘后固定价格交易尚未上线（2026-04 草案「择机」，媒体转述，待核对）。 */
const BSE_SESSIONS: readonly SessionSpan[] = SH_SZ_SESSIONS.filter((span) => span.phase !== 'after_hours')

/** 沪深主板普通股的默认规则：涨跌幅 10%（深 3.3.13），新股前 5 个交易日不设（深 3.3.15），100 股整数倍（深 3.3.8）、单笔 100 万股（深 3.3.9），T+1（深 3.1.4）。 */
export const SH_SZ_RULES: TradingRules = {
  timeZone: 'Asia/Shanghai',
  sessions: SH_SZ_SESSIONS,
  calendar: 'cn',
  priceLimitPercent: 10,
  noLimitListingDays: 5,
  lot: { min: 100, step: 100, max: 1_000_000 },
  tickSize: 0.01,
  settlement: 'T+1',
}

/** 北交所：涨跌幅 30%、只有上市首日不设，100 股起 1 股递增、单笔 100 万股（2021 版规则的转述，2026 版条号待核对）；T+1 待核对，先照沪深。 */
export const BSE_RULES: TradingRules = {
  ...SH_SZ_RULES,
  sessions: BSE_SESSIONS,
  priceLimitPercent: 30,
  noLimitListingDays: 1,
  lot: { min: 100, step: 1, max: 1_000_000 },
}

/** 板块、标记、品种类别的分层，按顺序叠（后面的盖前面的）。 */
export const RULE_LAYERS: readonly RuleLayer[] = [
  {
    when: { boards: ['chinext'] },
    rules: { priceLimitPercent: 20, lot: { min: 100, step: 100, max: 300_000 } },
    source: '深交所《交易规则（2026年修订）》3.3.13（20%）、3.3.9（创业板限价单笔 30 万股）',
  },
  {
    when: { boards: ['star'] },
    rules: { priceLimitPercent: 20, lot: { min: 200, step: 1, max: 100_000 } },
    source: '科创板 20%；限价 200 股起、超出部分 1 股递增、单笔 10 万股（上交所投教，2019 规则；2026 版条号待核对）',
  },
  // 主板 ST：2026-07-06 起 5% → 10%（三所 2026-04-24 定稿）；创业板、科创板、北交所的 ST 不变。
  {
    when: { boards: ['main'], flags: ['st', 'delist_risk'] },
    until: '2026-07-06',
    rules: { priceLimitPercent: 5 },
    source: '上证发〔2026〕41号、深交所《交易规则（2026年修订）》10.9（2026-07-06 施行）',
  },
  {
    when: { kinds: ['fund'] },
    rules: { tickSize: 0.001 },
    source:
      '深交所《交易规则（2026年修订）》3.3.11（基金 0.001 元）；跟踪 20% 品种的 ETF、T+0 的基金由数据源按品种覆盖',
  },
  {
    when: { kinds: ['convertible'] },
    rules: {
      priceLimitPercent: 20,
      noLimitListingDays: 0,
      tickSize: 0.001,
      lot: { min: 10, step: 10 },
      settlement: 'T+0',
    },
    source:
      '深交所《可转换公司债券交易实施细则（2025年修订）》第5、6、13、17条；首日 +57.3%/−43.3% 由数据源覆盖（沪市原文待核对）',
  },
]

/**
 * 休市日历：每年交易所公告的休市日（周末本来就不开，不列）。没有机器可读的官方源，第三方日历未核验（#454 笔记第 7 节），所以手写这张表。
 * 2026：上证公告〔2025〕45号、〔2026〕22号（深交所同步）。
 */
export const TRADING_CALENDARS: Readonly<Record<string, Readonly<Record<number, readonly string[]>>>> = {
  cn: {
    2026: [
      ...range('2026-01-01', '2026-01-03'),
      ...range('2026-02-15', '2026-02-23'),
      ...range('2026-04-04', '2026-04-06'),
      ...range('2026-05-01', '2026-05-05'),
      ...range('2026-06-19', '2026-06-21'),
      ...range('2026-09-25', '2026-09-27'),
      ...range('2026-10-01', '2026-10-07'),
    ],
  },
}
