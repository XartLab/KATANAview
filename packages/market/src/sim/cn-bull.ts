// SPDX-License-Identifier: AGPL-3.0-only
import { cnBullHistory, type CnBullBar, type CnBullDay, type CnBullReasons } from '../cn-bull-history'
import { limitPrices, previousTradingDay } from '../rules'
import { CN_BULL_TOP } from '../wire/cn/history'
import type { DatasetRow } from '../wire/dataset'
import { SIM_INSTRUMENTS } from './sim-market'

// 模拟的近一年牛股（#2724）：造一份合成的全市场日线存档（260 个交易日，到最近一个交易日），交给真的纯函数（cn-bull-history.ts）算，
// 不另写一套模拟的排名。只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 每只票每天的涨幅由（品种种子、那天的日期）定，跟今天是哪天无关：同一天取两次逐项相等，存档往后多一天时旧日子的涨幅不变。
// 故意留的形状（界面要扛得住）：
// - 存档第 4 个交易日整天没存（从它之前起涨的窗口见顶接不上，写「—」）；一只票中间停牌 5 天；一只票有一次除权（10 送 3）。
// - 一只超长名字的票最近 15 个交易日戴了 *ST（之前那波照样进榜，名字写今天的）；一只次新股最近 40 个交易日才上市（头 5 天不算）；
//   一只创业板票的 20 日窗口天天 20% 涨停（区间涨幅上千个百分点）；一只北交所票（默认不进榜）。
// - 涨停原因只存了最近 30 个交易日：更早的涨停日写「早于存档」。

const DAY = 86_400_000
/** 存档天数：同本机服务 day-bars.ts 的 KEEP_DAYS。 */
const ARCHIVE_DAYS = 260
/** 第几个交易日整天没存档（从存档头数，0 起）。 */
const GAP_AT = 3
/** 涨停原因存档的天数（真实源的涨停池上游约 30 天）。 */
const REASON_DAYS = 30

type SimStock = {
  ref: string
  name: (offsetFromEnd: number) => string
  seed: number
  price: number
  limit: number
  /** 一轮行情多少天一次、每轮几天。 */
  cycle: number
  rally: number
  theme: string
  /** 最近多少个交易日才上市（没有是老股）。 */
  listedDaysAgo?: number
  /** 这一轮从最近第几个交易日起（最坏形状的几只要一直落在存档里，按离最新一天的距离定，不按日期转）；这一轮天天涨停。 */
  rallyAgo?: number
  suspendAt?: number
  exRightsAt?: number
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 品种名与涨停原因是行情数据（照交易所的中文简称、同花顺的原因写法），不是界面文案 */
const WORDS = [
  '华芯',
  '东材',
  '天元',
  '中科',
  '宏达',
  '新能',
  '金桥',
  '盛弘',
  '远望',
  '海川',
  '晶合',
  '同创',
  '恒光',
  '长风',
  '锦泰',
  '安和',
]
const KINDS = ['科技', '电子', '股份', '智能', '材料']
const THEMES = [
  '算力+液冷服务器',
  '机器人+减速器',
  '固态电池',
  '低空经济+无人机',
  '创新药+减肥药',
  '半导体设备',
  '商业航天',
  '并购重组',
]
const PREFIX = '模拟'
const NAMES = {
  long: '模拟超长简称退市整理股份',
  fresh: '模拟次新',
  moon: '模拟妖股',
  ex: '模拟除权',
  halt: '模拟停牌',
}
/* oxlint-enable katana-i18n/no-cjk-literal */

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
/** 0..1 的确定数（整数哈希，同 seed 与 n 永远一样）。 */
function unit(seed: number, n: number): number {
  let x = (seed * 374_761_393 + n * 668_265_263) | 0
  x = Math.imul(x ^ (x >>> 13), 1_274_126_177)
  return ((x ^ (x >>> 16)) >>> 0) / 4_294_967_296
}

function universe(): SimStock[] {
  const out: SimStock[] = []
  const add = (
    ref: string,
    name: string | ((offset: number) => string),
    seed: number,
    limit: number,
    extra: Partial<SimStock> = {},
  ) =>
    out.push({
      ref,
      name: typeof name === 'string' ? () => name : name,
      seed,
      price: 4 + (seed % 37),
      limit,
      cycle: 37 + (seed % 61),
      rally: 4 + (seed % 9),
      theme: THEMES[seed % THEMES.length]!,
      ...extra,
    })
  // 模拟品种目录里的 A 股（点了联动得到 K 线）。
  for (const instrument of SIM_INSTRUMENTS)
    if (instrument.quote === 'CNY' && instrument.board)
      add(
        instrument.ref,
        instrument.name ?? instrument.code,
        instrument.sim.seed,
        instrument.board === 'main' ? 10 : instrument.board === 'bse' ? 30 : 20,
      )
  WORDS.forEach((word, i) =>
    KINDS.forEach((kind, k) => {
      const n = i * KINDS.length + k
      const [code, venue, limit] =
        n % 5 === 3
          ? [`3097${String(n).padStart(2, '0')}`, 'XSHE', 20]
          : n % 7 === 4
            ? [`6899${String(n).padStart(2, '0')}`, 'XSHG', 20]
            : n % 2 === 0
              ? [`6059${String(n).padStart(2, '0')}`, 'XSHG', 10]
              : [`0049${String(n).padStart(2, '0')}`, 'XSHE', 10]
      add(`${code}.${venue}`, `${PREFIX}${word}${kind}`, 0x1000 + n * 31, limit)
    }),
  )
  add('605899.XSHG', (offset) => (offset < 15 ? `*ST${NAMES.long}` : NAMES.long), 0x2001, 10, {
    rallyAgo: 60,
    rally: 9,
  })
  add('309799.XSHE', NAMES.fresh, 0x2002, 20, { listedDaysAgo: 40 })
  add('309798.XSHE', NAMES.moon, 0x2003, 20, { rallyAgo: 150, rally: 22 })
  add('605898.XSHG', NAMES.ex, 0x2004, 10, { exRightsAt: 120 })
  add('605897.XSHG', NAMES.halt, 0x2005, 10, { suspendAt: 90 })
  return out
}

/** 存档的日历：到 latest 为止的 ARCHIVE_DAYS 个交易日，从早到晚。 */
function calendarTo(latest: string): string[] {
  const out = [latest]
  while (out.length < ARCHIVE_DAYS) out.unshift(previousTradingDay(out[0]!, 'cn'))
  return out
}

type Built = { calendar: string[]; days: CnBullDay[]; reasons: CnBullReasons }
let cached: { latest: string; built: Built } | null = null

function build(latest: string): Built {
  if (cached?.latest === latest) return cached.built
  const calendar = calendarTo(latest)
  const days: { date: string; rows: CnBullBar[] }[] = calendar.map((date) => ({ date, rows: [] }))
  const reasonFrom = calendar.length - REASON_DAYS
  const reasonDays: Record<string, Record<string, string>> = {}
  const last = calendar.length - 1
  for (const stock of universe()) {
    let close = stock.price
    const first = stock.listedDaysAgo === undefined ? 0 : last - stock.listedDaysAgo + 1
    for (let at = first; at <= last; at++) {
      const date = calendar[at]!
      const n = dayIndex(date)
      if (stock.suspendAt !== undefined && at >= stock.suspendAt && at < stock.suspendAt + 5) continue
      // 除权：昨收是交易所的除权参考价（10 送 3：前收 ÷ 1.3）。
      const prev = at === stock.exRightsAt ? Math.round((close / 1.3) * 100) / 100 : close
      const phase =
        stock.rallyAgo === undefined ? (n + stock.seed * 13) % stock.cycle : at - (last - stock.rallyAgo + 1)
      const roll = unit(stock.seed, n)
      // 上市头 5 天不设涨跌幅：模拟大涨（纯函数不算这些天）。
      const listing = stock.listedDaysAgo !== undefined && at - first < 5
      let ratio = listing ? 1.3 + roll : 1 + (roll - 0.5) * 0.06
      const rallying = phase >= 0 && phase < stock.rally
      const up = !listing && rallying && (stock.rallyAgo !== undefined || roll < 0.8)
      if (!listing && rallying && !up) ratio = 1.03 + roll * 0.04
      if (!listing && !rallying && phase >= 0 && phase < stock.rally + 6) ratio = 1 - roll * 0.05
      close = up
        ? limitPrices({ priceLimitPercent: stock.limit }, prev, 0.01)!.up
        : Math.max(0.5, Math.round(prev * ratio * 100) / 100)
      if (at === GAP_AT) continue
      const name = stock.name(last - at)
      days[at]!.rows.push([stock.ref, name, prev, Math.max(prev, close), Math.min(prev, close), close, prev])
      if (up && at >= reasonFrom) (reasonDays[date] ??= {})[stock.ref] = stock.theme
    }
  }
  const built = {
    calendar,
    days: days.filter((_, at) => at !== GAP_AT),
    reasons: { from: calendar[reasonFrom] ?? null, days: reasonDays },
  }
  cached = { latest, built }
  return built
}

/** 模拟的近一年牛股表：latest 是存档最新的交易日，end 是回放日（PIT）；archiveDays 是到 end 为止存了档的天数（凑不齐 N 天由调用方写原因）。 */
export function simBullRows(
  latest: string,
  end: string,
  window: number,
  includeBse: boolean,
): { rows: DatasetRow[]; archiveDays: number } {
  const { calendar, days, reasons } = build(latest)
  const result = cnBullHistory(calendar, days, { end, window, includeBse, limit: CN_BULL_TOP, reasons })
  return {
    archiveDays: result.archiveDays,
    rows: result.rows.map(({ path, ...row }) => ({
      ...row,
      path: path.join(','),
      reasonFrom:
        reasons.from !== null && result.endDate !== null && reasons.from <= result.endDate ? reasons.from : null,
      archiveFrom: result.archiveFrom,
      archiveDays: result.archiveDays,
      archiveWanted: ARCHIVE_DAYS,
    })),
  }
}
