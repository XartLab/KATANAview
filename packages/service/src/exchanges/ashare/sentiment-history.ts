// SPDX-License-Identifier: AGPL-3.0-only
// 情绪走势 cn.sentimentHistory（#2167，标准定义在 market wire/cn/history.ts）：一个交易日一行，从本机的存档里一天一天攒起来，不碰上游。
// - 涨停、跌停、炸板、封板率、连板高度、晋级率：读每日存档（archive.ts）里那天的涨停四池，用市场包的 cnSentimentRow（跟 cn.sentiment 同一个算法）算。
//   四池上游只留约 30 天，服务启动时 daily.ts 会补最近 30 天；没有四池存档的日子由全市场日线推算（limitStats，#2495），能回到日线存档的头（260 个交易日）。
// - 上涨、下跌、平盘家数与成交额：读日序列存档（day-series.ts）里那天的涨跌分布 cn.breadth；上游只给当天，存档从开始存的那天攒起，没存的日子是 null。
// - 百日新高只数：由全市场日线存档（day-bars.ts）算，日线存档里那天的前 99 个交易日不全就是 null。
// 分市场（#2368，market 参数：main / chinext / star / bse / sh / sz，默认全 A）：同一套算法，先按市场过滤四池（市场归属在 market 包的 cn-markets.ts，用板块规则 boardOf）；
//   成交额与涨跌家数读那天全市场快照存档（day-series 的 cn.snapshot）里该市场的票，全 A 仍读涨跌分布；百日新高只数按日线存档里该市场的票数。
//   快照存档从装机那天攒起，不补往日。缺报价（快照里有这只票、报价列是 null）不当停牌：涨跌家数、上涨占比与成交额是 null，missing 写缺几只、哪个市场；全市场停牌是已知的零。认不出板块的票（B 股、基金等）不在任何分市场里，missing 里写排除了几只。
// 缺哪一块，那几列是 null，missing 里写缺什么；行照样在（横轴不少一天、不连线）。不拿别的日子顶替，不插值。
// 情绪总分与六维这里不给：往日的全市场行情、指数、板块行情上游没有（cn.sentiment 对往日同样是空），而「周期阶段」的判定规则还没有出处，见 PR 的待定。

import { cnSentimentRow, cnSpeculationScore } from '@katanaview/market/cn-pools-derived'
import {
  filterCnMarket,
  filterPoolsByMarket,
  limitUpTierCounts,
  type CnMarketScope,
} from '@katanaview/market/cn-markets'
import { TSP_EMOTION_CONFIG } from '@katanaview/market/emotion-score'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_SENTIMENT_HISTORY } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { settledAt } from './archive.ts'
import type { LimitStats } from './day-bars-calc.ts'
import { wantedDays } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'

const POOLS = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const
const DEFAULT_DAYS = 30
/**
 * 投机分要的最少触板只数（涨停 + 炸板）：TSP 口径里涨停数 limit_up 的区间下限（5，emotion-score.ts），低于它这一项在全市场上也只拿 0 分；
 * 再少，封板率的分母就小到一只票翻一下就跳几十个百分点。算不出来是 null，不拿 0 或中性 50 顶。
 */
const MIN_TOUCHED = TSP_EMOTION_CONFIG.dimensions.speculation!.terms.find((term) => term.key === 'limit_up')!.low

/** missing 里的两句话，四池存档与日线推算两条路共用，措辞一样。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
const tooFewTouched = (touched: number) => `投机分：样本太少（触板 ${touched} 只，少于 ${MIN_TOUCHED} 只）`
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const unclassifiedNote = (count: number) => `有 ${count} 只票认不出板块，没计入这个市场`
const noQuoteNote = (market: string, count: number, total: number) =>
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  `${market} 市场快照里 ${count} 只票（共 ${total} 只）缺报价，涨跌家数与上涨占比算不出`
const noAmountNote = (market: string, count: number, total: number) =>
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  `${market} 市场快照里 ${count} 只票（共 ${total} 只）缺成交额，成交额算不出`
const allHaltedNote = (market: string, total: number) =>
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  `${market} 市场 ${total} 只票当天全部停牌，涨跌家数是 0，上涨占比没有分母`

export const sentimentHistorySpec = (): DatasetSpec =>
  describeDataset(CN_SENTIMENT_HISTORY, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Built from this machine’s daily archives (limit-up pools, market breadth, daily bars); days that were never stored are empty',
    },
  })

export type SentimentHistoryOptions = {
  archive: Archive
  /** 日序列存档（涨跌分布）；不给就没有上涨下跌家数。 */
  series?: SeriesStore
  /**
   * 某天由日线推算的涨停统计（day-bars-calc.ts 的 limitStatsAt）：那天没有涨停四池的存档时用它；那天也没有日线是 null。
   * market 同四池那条路，只算那个市场的票。
   */
  limitStats?: (date: string, market: CnMarketScope) => Promise<LimitStats | null>
  /** 某天的百日新高只数；那天算不了是 null。 */
  newHigh?: (date: string, market: CnMarketScope) => Promise<number | null>
  now?: () => number
}

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 一只票在快照里的交易情况：停牌 = 成交量 0 且涨跌幅 0（同 cnMarketMetrics）；涨跌幅非 0 一定在交易；涨跌幅是 0 而成交量缺、或涨跌幅缺，是缺报价，不知道。
 * 缺报价不能当停牌：停牌是已知的零，缺报价是不知道，混在一起会让成交额与涨跌家数看着完整。
 */
const tradingState = (item: DatasetRow): 'traded' | 'halted' | 'unknown' => {
  const change = finite(item.changePercent)
  if (change === null) return 'unknown'
  if (change !== 0) return 'traded'
  const volume = finite(item.volume)
  if (volume === null) return 'unknown'
  return volume > 0 ? 'traded' : 'halted'
}

const cell = (table: DatasetTable | undefined, column: string): number | null => {
  const value = table?.rows[0]?.[column]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function createSentimentHistory(options: SentimentHistoryOptions) {
  const now = options.now ?? Date.now

  async function row(date: string, market: CnMarketScope): Promise<DatasetRow> {
    const missing: string[] = []
    const tables = await Promise.all(POOLS.map((pool) => options.archive.read(date, pool)))
    const lost = POOLS.filter((_, index) => !tables[index])
    const base: DatasetRow = {
      date,
      market,
      limitUp: null,
      limitDown: null,
      broken: null,
      sealRate: null,
      maxStreak: null,
      tier2Plus: null,
      tier1: null,
      tier2: null,
      tier3: null,
      tier4Plus: null,
      speculationScore: null,
      promote1to2: null,
      promote2to3: null,
      promote3plus: null,
      prevLimitUpChange: null,
      prevLimitUpRedRate: null,
      rising: null,
      unchanged: null,
      falling: null,
      risingShare: null,
      amount: null,
      newHigh100: null,
      missing: null,
    }
    if (lost.length > 0) {
      // 四池上游只留约 30 天：更早的日子由全市场日线推算（#2495，照 tick-stock-panel 的做法）。推算的没有封单与首封时间，照实标出来。
      const derived = (await options.limitStats?.(date, market)) ?? null
      if (derived) {
        Object.assign(base, derived)
        // 投机分只凭涨停、最高板、2 板及以上与封板率，推算出来的这几个数就够，跟四池那条路同一个算法与同一条「样本太少」的线。
        const touched = derived.limitUp + derived.broken
        base.speculationScore = touched < MIN_TOUCHED ? null : cnSpeculationScore(derived)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数的来历，给人看，不进界面的翻译
        missing.push('涨停几列由日线推算（没有涨停四池的存档）')
        if (touched < MIN_TOUCHED) missing.push(tooFewTouched(touched))
      } else {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
        missing.push(`没有涨停四池的存档（${lost.join('、')}）`)
      }
    } else {
      const [limitUp, broken, limitDown, prevLimitUp] = tables.map((table) => table!.rows)
      const split = filterPoolsByMarket({ limitUp, broken, limitDown, prevLimitUp }, market)
      const sentiment = cnSentimentRow(date, split.pools)
      for (const key of Object.keys(base))
        if (key in sentiment && key !== 'date' && key !== 'missing') base[key] = sentiment[key] ?? null
      Object.assign(base, limitUpTierCounts(split.pools.limitUp))
      const touched = split.pools.limitUp.length + split.pools.broken.length
      if (touched < MIN_TOUCHED) {
        base.speculationScore = null
        missing.push(tooFewTouched(touched))
      }
      if (split.unclassified > 0) missing.push(unclassifiedNote(split.unclassified))
    }
    if (market === 'all') {
      const breadth = options.series ? (await options.series.get(date, 'cn.breadth'))?.table : undefined
      if (breadth) {
        const rising = cell(breadth, 'rising')
        const unchanged = cell(breadth, 'unchanged')
        const falling = cell(breadth, 'falling')
        base.rising = rising
        base.unchanged = unchanged
        base.falling = falling
        base.amount = cell(breadth, 'amount')
        const total = (rising ?? 0) + (unchanged ?? 0) + (falling ?? 0)
        base.risingShare = rising !== null && total > 0 ? Math.round((rising / total) * 10_000) / 100 : null
      } else {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        missing.push('没有涨跌分布的存档')
      }
    } else {
      const snapshot = options.series ? (await options.series.get(date, 'cn.snapshot'))?.table : undefined
      const members = snapshot ? filterCnMarket(snapshot.rows, market) : []
      if (members.length > 0) {
        // 先看这个市场有没有票，再数交易情况：缺报价（腾讯没返回，快照里留着这只票、报价列是 null）与已知停牌（成交量 0、涨跌幅 0）不是一回事。
        const states = members.map(tradingState)
        const unknown = states.filter((state) => state === 'unknown').length
        const noAmount = members.filter((item) => finite(item.amount) === null).length
        if (unknown === 0) {
          const change = (item: DatasetRow) => finite(item.changePercent) ?? 0
          const traded = members.filter((_, index) => states[index] === 'traded')
          const rising = traded.filter((item) => change(item) > 0).length
          const falling = traded.filter((item) => change(item) < 0).length
          base.rising = rising
          base.falling = falling
          base.unchanged = traded.length - rising - falling
          base.risingShare = traded.length > 0 ? Math.round((rising / traded.length) * 10_000) / 100 : null
          if (traded.length === 0) {
            missing.push(allHaltedNote(market, members.length))
          }
        } else {
          missing.push(noQuoteNote(market, unknown, members.length))
        }
        if (noAmount === 0) base.amount = members.reduce((sum, item) => sum + (finite(item.amount) ?? 0), 0)
        else missing.push(noAmountNote(market, noAmount, members.length))
      } else {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        missing.push(snapshot ? '全市场快照存档里没有这个市场的票' : '没有全市场快照的存档（成交额与涨跌家数）')
      }
    }
    base.newHigh100 = (await options.newHigh?.(date, market)) ?? null
    if (base.newHigh100 === null) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      missing.push('日线存档不够算百日新高')
    }
    base.missing = missing.length > 0 ? missing.join('; ') : null
    return base
  }

  return {
    /**
     * 到 end 为止的 days 个已收盘的交易日，从早到晚；end 不写是最近一个已收盘的交易日（今天 15:05 之后才算今天）。
     * end 比它晚（还没收盘的今天、将来的日子）按最近一个已收盘的算；不是交易日的 end 落到它之前的那个交易日。
     * market 不写是全 A。
     */
    async query(days = DEFAULT_DAYS, end?: string, market: CnMarketScope = 'all'): Promise<DatasetTable> {
      const at = now()
      const today = beijingDate(at)
      const settled = isTradingDay(today, 'cn') && at >= settledAt(today) ? today : previousTradingDay(today, 'cn')
      const wanted = end === undefined || end > settled ? settled : end
      const latest = isTradingDay(wanted, 'cn') ? wanted : previousTradingDay(wanted, 'cn')
      const dates = wantedDays(latest, days).reverse()
      const rows = await Promise.all(dates.map((date) => row(date, market)))
      const last = dates.at(-1)
      return {
        dataset: CN_SENTIMENT_HISTORY.id,
        asOf: last ? closeOf(last) : at,
        availableAt: at,
        source: { provider: 'local-archive', fallback: false },
        rows,
      }
    },
  }
}
