// SPDX-License-Identifier: AGPL-3.0-only
import type { DeviationRule, RuleLayer, SessionSpan, TradingRules } from './rules'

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

const SSE_RULE =
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与链接），写给读代码的人，不进界面
  '上交所《交易规则（2026年修订）》5.4.2、5.4.3（2026-07-06 施行，上证发〔2026〕41号）https://www.sse.com.cn/lawandrules/sselawsrules2025/trade/universal/c/c_20260424_10816492.shtml'
const SZSE_RULE =
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与链接），写给读代码的人，不进界面
  '深交所《交易规则（2026年修订）》5.4.3、5.4.4、5.4.5（2026-07-06 施行，深证上〔2026〕551号）https://www.szse.cn/lawrules/rule/trade/current/t20260424_620190.html'
const BSE_RULE =
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与链接），写给读代码的人，不进界面
  '《北京证券交易所交易规则》5.4.2–5.4.5（2026-07-06 施行，北证公告〔2026〕17号）https://www.bse.cn/jygl_list/200028217.html'
const ST_RULE =
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与链接），写给读代码的人，不进界面
  '2026-07-06 以前主板风险警示股票 3 日 ±12%：上交所《交易规则（2023年修订）》4.4.11 https://www.sse.com.cn/lawandrules/sselawsrules2025/repeal/rules/c/c_20250612_10824490.shtml ；深交所投资者问答 https://investor.szse.cn/knowledge/t20230406_599705.html'

/** 异常波动 3 日阈值 three；严重异常波动 10 日、30 日的正负阈值 severe。 */
function deviation(
  benchmarks: readonly string[],
  three: number,
  severe: readonly [readonly [number, number], readonly [number, number]] = [
    [1, 0.5],
    [2, 0.7],
  ],
): DeviationRule {
  return {
    benchmarks,
    windows: [
      { days: 3, group: 'abnormal', up: three, down: three },
      { days: 10, group: 'severe', up: severe[0][0], down: severe[0][1] },
      { days: 30, group: 'severe', up: severe[1][0], down: severe[1][1] },
    ],
  }
}

/** 基准指数（头一个是交易所规定的，第二个是取不到时的回退）：上证 A 指、深证 A 指、科创 50、创业板综、北证 50。 */
const SH_MAIN_BENCH = ['000002.XSHG', '000001.XSHG']
const SZ_MAIN_BENCH = ['399107.XSHE', '399001.XSHE']
const STAR_BENCH = ['000688.XSHG', '000002.XSHG']
const CHINEXT_BENCH = ['399102.XSHE', '399107.XSHE']
const BSE_BENCH = ['899050.BJSE', '000001.XSHG']

export const DEVIATION_BENCHMARKS: readonly string[] = [
  ...new Set([...SH_MAIN_BENCH, ...SZ_MAIN_BENCH, ...STAR_BENCH, ...CHINEXT_BENCH, ...BSE_BENCH]),
]

/** 异常波动的分层：阈值与基准按板块，主板 ST 按日期。 */
const DEVIATION_LAYERS: readonly RuleLayer[] = [
  {
    when: { venues: ['XSHG'], boards: ['main'] },
    rules: { deviation: deviation(SH_MAIN_BENCH, 0.2) },
    source: SSE_RULE,
  },
  { when: { boards: ['star'] }, rules: { deviation: deviation(STAR_BENCH, 0.3) }, source: SSE_RULE },
  {
    when: { venues: ['XSHE'], boards: ['main'] },
    rules: { deviation: deviation(SZ_MAIN_BENCH, 0.2) },
    source: SZSE_RULE,
  },
  { when: { boards: ['chinext'] }, rules: { deviation: deviation(CHINEXT_BENCH, 0.3) }, source: SZSE_RULE },
  {
    when: { venues: ['XSHG'], boards: ['main'], flags: ['st', 'delist_risk'] },
    until: '2026-07-06',
    rules: { deviation: deviation(SH_MAIN_BENCH, 0.12) },
    source: ST_RULE,
  },
  {
    when: { venues: ['XSHE'], boards: ['main'], flags: ['st', 'delist_risk'] },
    until: '2026-07-06',
    rules: { deviation: deviation(SZ_MAIN_BENCH, 0.12) },
    source: ST_RULE,
  },
  {
    when: { boards: ['bse'] },
    rules: {
      deviation: deviation(BSE_BENCH, 0.4, [
        [1.5, 0.6],
        [3, 0.75],
      ]),
    },
    source: BSE_RULE,
  },
  // 北交所 2026-07-06 以前的异常波动规则没对过原文，不判。
  { when: { boards: ['bse'] }, until: '2026-07-06', rules: { deviation: null }, source: BSE_RULE },
]

/** 板块、标记、品种类别的分层，按顺序叠（后面的盖前面的）。 */
export const RULE_LAYERS: readonly RuleLayer[] = [
  {
    when: { boards: ['chinext'] },
    from: '2020-08-24',
    rules: { priceLimitPercent: 20, lot: { min: 100, step: 100, max: 300_000 } },
    source:
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
      '深交所《交易规则（2026年修订）》3.3.13（20%）、3.3.9（创业板限价单笔 30 万股）；2020-08-24 注册制改革起（TSP price_limits.py，2026-12-05 读）',
  },
  // 创业板 2020-08-24 以前：ST 与 *ST 是 5%（TSP price_limits.py，2026-12-05 读）；非 ST 的 10% 由交易所默认值给。
  {
    when: { boards: ['chinext'], flags: ['st', 'delist_risk'] },
    until: '2020-08-24',
    rules: { priceLimitPercent: 5 },
    source:
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
      '创业板注册制改革前（2020-08-24 以前）的 ST、*ST 为 5%，非 ST 为 10%（TSP backend/app/price_limits.py，条号待核对）',
  },
  {
    when: { boards: ['chinext'], listedBefore: '2020-08-24' },
    rules: { noLimitListingDays: 0 },
    source:
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
      '创业板注册制首批 2020-08-24 起才有上市初期不设涨跌幅的窗口；更早上市的老股不适用（TSP price_limits.py，2026-12-05 读）',
  },
  {
    when: { boards: ['star'] },
    rules: { priceLimitPercent: 20, lot: { min: 200, step: 1, max: 100_000 } },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
    source: '科创板 20%；限价 200 股起、超出部分 1 股递增、单笔 10 万股（上交所投教，2019 规则；2026 版条号待核对）',
  },
  {
    when: { boards: ['star'], listedBefore: '2019-07-22' },
    rules: { noLimitListingDays: 0 },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
    source: '科创板开板即注册制，2019-07-22 起才有上市初期不设涨跌幅的窗口（TSP price_limits.py，2026-12-05 读）',
  },
  {
    when: { boards: ['main'], listedBefore: '2023-02-17' },
    rules: { noLimitListingDays: 0 },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
    source: '沪深主板 2023-02-17 全面注册制起才有上市初期不设涨跌幅的窗口（TSP price_limits.py，2026-12-05 读）',
  },
  // 主板 ST：2026-07-06 起 5% → 10%（三所 2026-04-24 定稿）；创业板、科创板、北交所的 ST 不变。
  {
    when: { boards: ['main'], flags: ['st', 'delist_risk'] },
    until: '2026-07-06',
    rules: { priceLimitPercent: 5 },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
    source: '上证发〔2026〕41号、深交所《交易规则（2026年修订）》10.9（2026-07-06 施行）',
  },
  {
    when: { boards: ['bse'], listedBefore: '2021-11-15' },
    rules: { noLimitListingDays: 0 },
    source:
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
      '北交所 2021-11-15 开市即注册制才有上市首日不设涨跌幅；更早上市的老股不适用（TSP price_limits.py，2026-12-05 读）',
  },
  {
    when: { kinds: ['fund'] },
    rules: { tickSize: 0.001 },
    source:
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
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
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 规则的出处（条号与来源），写给读代码的人，不进界面
      '深交所《可转换公司债券交易实施细则（2025年修订）》第5、6、13、17条；首日 +57.3%/−43.3% 由数据源覆盖（沪市原文待核对）',
  },
  ...DEVIATION_LAYERS,
]

/**
 * 休市日历：每年交易所公告的休市日（周末本来就不开，不列）。没有机器可读的官方源，所以写成这张表。
 * 2027：预排，待交易所公告核对（#2791）。由国务院办公厅《关于2027年部分节假日安排的通知》（国办发明电〔2026〕10号，2026-11-05，
 * gov.cn/zhengce/content/202611/content_7085101.htm）换算：放假的日子休市，调休上班的周六、周日照常不开市——2015–2026 每年的交易所公告都是这个规矩。
 * 交易所的正式公告往年在 12 月下旬（2026 年那份是 2025-12-22），出来后逐日核对，对不上以公告为准。
 * 2026：上证公告〔2025〕45号、〔2026〕22号（深交所同步），手写。
 * 2015–2025：照搬 exchange_calendars 4.13.2（Apache-2.0）的 XSHG 预置休市日（exchange_calendar_xshg.py，2026-10-22 读）；
 * 它的 2026 年与上面手写的工作日逐日一致。K 线、盘后包按交易日找上一个交易日要用到；更早的年份按周一至周五算（isTradingDay）。
 */
export const TRADING_CALENDARS: Readonly<Record<string, Readonly<Record<number, readonly string[]>>>> = {
  cn: {
    2015: [
      '2015-01-01',
      '2015-01-02',
      '2015-02-18',
      '2015-02-19',
      '2015-02-20',
      '2015-02-23',
      '2015-02-24',
      '2015-04-06',
      '2015-05-01',
      '2015-06-22',
      '2015-09-03',
      '2015-09-04',
      '2015-10-01',
      '2015-10-02',
      '2015-10-05',
      '2015-10-06',
      '2015-10-07',
    ],
    2016: [
      '2016-01-01',
      '2016-02-08',
      '2016-02-09',
      '2016-02-10',
      '2016-02-11',
      '2016-02-12',
      '2016-04-04',
      '2016-05-02',
      '2016-06-09',
      '2016-06-10',
      '2016-09-15',
      '2016-09-16',
      '2016-10-03',
      '2016-10-04',
      '2016-10-05',
      '2016-10-06',
      '2016-10-07',
    ],
    2017: [
      '2017-01-02',
      '2017-01-27',
      '2017-01-30',
      '2017-01-31',
      '2017-02-01',
      '2017-02-02',
      '2017-04-03',
      '2017-04-04',
      '2017-05-01',
      '2017-05-29',
      '2017-05-30',
      '2017-10-02',
      '2017-10-03',
      '2017-10-04',
      '2017-10-05',
      '2017-10-06',
    ],
    2018: [
      '2018-01-01',
      '2018-02-15',
      '2018-02-16',
      '2018-02-19',
      '2018-02-20',
      '2018-02-21',
      '2018-04-05',
      '2018-04-06',
      '2018-04-30',
      '2018-05-01',
      '2018-06-18',
      '2018-09-24',
      '2018-10-01',
      '2018-10-02',
      '2018-10-03',
      '2018-10-04',
      '2018-10-05',
      '2018-12-31',
    ],
    2019: [
      '2019-01-01',
      '2019-02-04',
      '2019-02-05',
      '2019-02-06',
      '2019-02-07',
      '2019-02-08',
      '2019-04-05',
      '2019-05-01',
      '2019-05-02',
      '2019-05-03',
      '2019-06-07',
      '2019-09-13',
      '2019-10-01',
      '2019-10-02',
      '2019-10-03',
      '2019-10-04',
      '2019-10-07',
    ],
    2020: [
      '2020-01-01',
      '2020-01-24',
      '2020-01-27',
      '2020-01-28',
      '2020-01-29',
      '2020-01-30',
      '2020-01-31',
      '2020-04-06',
      '2020-05-01',
      '2020-05-04',
      '2020-05-05',
      '2020-06-25',
      '2020-06-26',
      '2020-10-01',
      '2020-10-02',
      '2020-10-05',
      '2020-10-06',
      '2020-10-07',
      '2020-10-08',
    ],
    2021: [
      '2021-01-01',
      '2021-02-11',
      '2021-02-12',
      '2021-02-15',
      '2021-02-16',
      '2021-02-17',
      '2021-04-05',
      '2021-05-03',
      '2021-05-04',
      '2021-05-05',
      '2021-06-14',
      '2021-09-20',
      '2021-09-21',
      '2021-10-01',
      '2021-10-04',
      '2021-10-05',
      '2021-10-06',
      '2021-10-07',
    ],
    2022: [
      '2022-01-03',
      '2022-01-31',
      '2022-02-01',
      '2022-02-02',
      '2022-02-03',
      '2022-02-04',
      '2022-04-04',
      '2022-04-05',
      '2022-05-02',
      '2022-05-03',
      '2022-05-04',
      '2022-06-03',
      '2022-09-12',
      '2022-10-03',
      '2022-10-04',
      '2022-10-05',
      '2022-10-06',
      '2022-10-07',
    ],
    2023: [
      '2023-01-02',
      '2023-01-23',
      '2023-01-24',
      '2023-01-25',
      '2023-01-26',
      '2023-01-27',
      '2023-04-05',
      '2023-05-01',
      '2023-05-02',
      '2023-05-03',
      '2023-06-22',
      '2023-06-23',
      '2023-09-29',
      '2023-10-02',
      '2023-10-03',
      '2023-10-04',
      '2023-10-05',
      '2023-10-06',
    ],
    2024: [
      '2024-01-01',
      '2024-02-09',
      '2024-02-12',
      '2024-02-13',
      '2024-02-14',
      '2024-02-15',
      '2024-02-16',
      '2024-04-04',
      '2024-04-05',
      '2024-05-01',
      '2024-05-02',
      '2024-05-03',
      '2024-06-10',
      '2024-09-16',
      '2024-09-17',
      '2024-10-01',
      '2024-10-02',
      '2024-10-03',
      '2024-10-04',
      '2024-10-07',
    ],
    2025: [
      '2025-01-01',
      '2025-01-28',
      '2025-01-29',
      '2025-01-30',
      '2025-01-31',
      '2025-02-03',
      '2025-02-04',
      '2025-04-04',
      '2025-05-01',
      '2025-05-02',
      '2025-05-05',
      '2025-06-02',
      '2025-10-01',
      '2025-10-02',
      '2025-10-03',
      '2025-10-06',
      '2025-10-07',
      '2025-10-08',
    ],
    2026: [
      ...range('2026-01-01', '2026-01-03'),
      ...range('2026-02-15', '2026-02-23'),
      ...range('2026-04-04', '2026-04-06'),
      ...range('2026-05-01', '2026-05-05'),
      ...range('2026-06-19', '2026-06-21'),
      ...range('2026-09-25', '2026-09-27'),
      ...range('2026-10-01', '2026-10-07'),
    ],
    2027: [
      ...range('2027-01-01', '2027-01-03'),
      ...range('2027-02-05', '2027-02-13'),
      ...range('2027-04-03', '2027-04-05'),
      ...range('2027-05-01', '2027-05-05'),
      '2027-06-09',
      '2027-09-15',
      ...range('2027-10-01', '2027-10-07'),
    ],
  },
}
