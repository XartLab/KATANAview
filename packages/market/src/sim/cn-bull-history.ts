// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_EPOCH } from './minute'
import { SIM_INSTRUMENTS } from './sim-market'
import { dayReference } from './ashare'
import { simTradeDate } from './cn-pools'
import { simPoolRows } from './cn-pool-rows'
import { bullSegments, bullTheme, rankBullSegments, type BullSegment } from '../cn-bull-history'
import { previousTradingDay } from '../rules'
import { CN_BULL_HISTORY, CN_BULL_TOP } from '../wire/cn/bull-history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的历史牛股（#2729）：跟真实源同一份算法（cn-bull-history.ts）。日线是模拟市场自己的日收盘与交易所口径昨收（ashare.ts 的 dayReference，
// 夹过涨跌停、带一次除权），所以表里的段跟图上模拟品种的日 K 对得上，点一行图上框出的就是那一段涨。涨停 = 收盘碰到涨停价（半分钱容差，同服务）。
// 题材取模拟涨停原因表（cn-pool-rows.ts）里这只票的原因；不在表里的票是「—」。只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 故意留的最坏形状（给界面压测，break-ui）：两只不在模拟品种目录里的票——带 *ST 的超长简称、四位数涨幅、超长题材名；一只次新、段到今天还没见顶（进行中）、没有题材。

const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const BEIJING = 8 * 3_600_000
/** 模拟的「日线存档」存多少个交易日：同真实服务的 KEEP_DAYS（day-bars.ts 的 260）。 */
const ARCHIVE_DAYS = 260

export const simCnBullHistorySpecs = (): DatasetSpec[] => [
  describeDataset(CN_BULL_HISTORY, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
]

export const isSimCnBullHistory = (dataset: string): boolean => dataset === CN_BULL_HISTORY.id

const stocks = () => SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board)
const epochDay = new Date(SIM_EPOCH).toISOString().slice(0, 10)

/** 到 date 为止的模拟存档日历（从早到晚）；date 当天还没收盘的不算（收盘价还没定）。 */
function calendarOf(date: string, now: number): string[] {
  const out: string[] = []
  let at = Date.parse(`${date}T07:00:00Z`) > now ? previousTradingDay(date, 'cn') : date
  while (out.length < ARCHIVE_DAYS && at >= epochDay) {
    out.push(at)
    at = previousTradingDay(at, 'cn')
  }
  return out.reverse()
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 品种名与题材是行情数据（照交易所中文简称写），不是界面文案 */
const EXTRA = [
  {
    symbol: '600999.XSHG',
    name: '*ST模拟超长简称退市整理股份',
    board: 'main',
    gain: 1234.56,
    limitUps: 18,
    maxStreak: 12,
    theme: '超长题材名用来压测表格列宽固态电池低空经济',
    back: [70, 20],
  },
  {
    symbol: '301999.XSHE',
    name: '模拟次新',
    board: 'chinext',
    gain: 3.21,
    limitUps: 0,
    maxStreak: 0,
    theme: null,
    back: [2, 0],
  },
] as const
/* oxlint-enable katana-i18n/no-cjk-literal */

const cache = new Map<string, DatasetRow[]>()

function rowsOf(date: string, days: number, now: number): DatasetRow[] {
  const calendar = calendarOf(date, now)
  const key = `${calendar.at(-1) ?? ''}:${days}`
  const known = cache.get(key)
  if (known) return known
  const archiveFrom = calendar[0] ?? null
  const reasons = calendar.map(
    (day) => new Map(simPoolRows('cn.limitUpReasons', day).map((row) => [String(row.symbol), row.reasons])),
  )
  const found: { symbol: string; name: string; board: string | null; segment: BullSegment; theme: string | null }[] = []
  for (const instrument of stocks()) {
    const close = new Float64Array(calendar.length).fill(Number.NaN)
    const prev = new Float64Array(calendar.length).fill(Number.NaN)
    const limitUp = new Uint8Array(calendar.length)
    for (const [at, day] of calendar.entries()) {
      const reference = dayReference(instrument, Date.parse(`${day}T00:00:00Z`))
      if (!reference) continue
      close[at] = reference.close
      prev[at] = reference.prevClose
      limitUp[at] = reference.limits && reference.close >= reference.limits.up - 0.005 ? 1 : 0
    }
    const series = { dates: calendar, stored: calendar.map(() => true), close, prev, limitUp }
    for (const segment of bullSegments(series, days)) {
      const theme = bullTheme(
        reasons.slice(segment.start, segment.peak + 1).map((map) => {
          const reason = map.get(instrument.ref)
          return typeof reason === 'string' ? reason : null
        }),
      )
      found.push({
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        board: instrument.board ?? null,
        segment,
        theme,
      })
    }
  }
  const last = calendar.length - 1
  for (const extra of EXTRA) {
    const [from, to] = extra.back
    if (last - from < 1) continue
    const base = last - from - 1
    const peak = last - to
    found.push({
      symbol: extra.symbol,
      name: extra.name,
      board: extra.board,
      theme: extra.theme,
      segment: {
        base,
        start: base + 1,
        peak,
        baseDate: calendar[base],
        startDate: calendar[base + 1],
        peakDate: calendar[peak],
        gain: extra.gain,
        limitUps: extra.limitUps,
        maxStreak: extra.maxStreak,
        ongoing: peak === last,
      },
    })
  }
  const rows = rankBullSegments(found, CN_BULL_TOP).map((item, index): DatasetRow => ({
    rank: index + 1,
    symbol: item.symbol,
    name: item.name,
    board: item.board,
    st: /^\*?ST/.test(item.name),
    startDate: item.segment.startDate,
    peakDate: item.segment.peakDate,
    changePercent: Math.round(item.segment.gain * 100) / 100,
    limitUps: item.segment.limitUps,
    maxStreak: item.segment.maxStreak,
    theme: item.theme,
    ongoing: item.segment.ongoing,
    archiveFrom,
  }))
  cache.set(key, rows)
  return rows
}

/** 取模拟的历史牛股；参数不对抛 invalid_request。 */
export async function querySimCnBullHistory(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (!isSimCnBullHistory(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_BULL_HISTORY.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, parsed.data.date)
  const rows = rowsOf(date, Number(parsed.data.days), now)
  const asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * 60 * 60_000)
  return { dataset, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
