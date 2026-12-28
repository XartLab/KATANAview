// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { isTradingDay, previousTradingDay } from '../rules'
import { cnLadderRows, cnSentimentRow, type CnMarket, type CnPools } from '../cn-pools-derived'
import { querySimCnBoards } from './cn-boards'
import { at, simPoolRows } from './cn-pool-rows'
import { querySimCnSnapshot, simCnIndexRows } from './cn-snapshot'
import { cnThemeMatrixRows, cnThemeRows, themeMatrixDays } from '../cn-themes'
import { CN_DERIVED } from '../wire/cn/derived'
import { CN_LIMIT_UP_REASONS, CN_POOLS } from '../wire/cn/pools'
import { CN_THEME_MATRIX, CN_THEMES } from '../wire/cn/themes'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import type { SimAshareRows } from './ashare-rows'

// 模拟 A 股的涨停四池（#627）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/pools.ts），前端的 A 股看板与浏览器测试拿它当夹具：模拟 A 股品种各放进一个池，
// 价格是品种的基准价，涨跌幅是它那一板的涨跌停幅度，连板数随交易日变（1 到 3 循环），同一天取两次逐项相等。
// 连板梯队与市场情绪（#631）用同一组纯函数从这四个模拟池算，不另造数。情绪分另外五个维度要的全市场行情只有当天的（跟真实源一样）：
// 问的是今天，就拿模拟的快照、指数、板块行情一起算出六维与总分；问往日只有投机一维。涨停原因（#447）给涨停池里的两只各写一个模拟原因；题材热点（cn.themes）用这两行原因跑 cnThemeRows。
// 取不到的情形照真实源：日子还没到、09:25 之前的今天回 not_ready，不是交易日回 non_trading_day。

const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'

const SIM_DEFINITIONS = [...CN_POOLS, ...CN_DERIVED, CN_LIMIT_UP_REASONS, CN_THEMES, CN_THEME_MATRIX]

/** 能力声明里的四项。 */
export const simCnPoolSpecs = (): DatasetSpec[] =>
  SIM_DEFINITIONS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 60 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnPool = (dataset: string): boolean => SIM_DEFINITIONS.some((definition) => definition.id === dataset)

/**
 * 模拟源的交易日核对（龙虎榜的模拟也用），照服务的 tradeDate：不写是最近一个有数据的交易日（今天是交易日且过了 09:25 是今天，否则是上一个交易日）；
 * 写了的还没到、09:25 前的今天抛 not_ready，不是交易日抛 non_trading_day。
 */
export function simTradeDate(now: number, requested: string | undefined): string {
  const local = new Date(now + BEIJING)
  const today = local.toISOString().slice(0, 10)
  const opened = local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 25
  const date = requested ?? (isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn'))
  if (date > today || (date === today && !opened))
    throw new WireError('source_error', `${date} 的数据还没出`, { code: 'not_ready', text: `${date} 的数据还没出` })
  if (!isTradingDay(date, 'cn'))
    throw new WireError('source_error', `${date} 不是交易日`, { code: 'non_trading_day', text: `${date} 不是交易日` })
  return date
}

/** 梯队的题材（#2463）：模拟涨停原因表里每只票的第一条原因。 */
type PoolRows = SimAshareRows['poolRows']
function simThemes(date: string, now: number, rowsOf: PoolRows = simPoolRows): Map<string, string> {
  return new Map(
    rowsOf('cn.limitUpReasons', date, now).flatMap((row): [string, string][] =>
      typeof row.reasons === 'string' && row.reasons
        ? [[String(row.symbol), row.reasons.split(/[+,]/)[0]!.trim()]]
        : [],
    ),
  )
}

/** 梯队的涨停原因全文：模拟涨停原因表的 reasons 原样。 */
function simReasons(date: string, now: number, rowsOf: PoolRows = simPoolRows): Map<string, string> {
  return new Map(
    rowsOf('cn.limitUpReasons', date, now).flatMap((row): [string, string][] =>
      typeof row.reasons === 'string' && row.reasons ? [[String(row.symbol), row.reasons]] : [],
    ),
  )
}

/**
 * 梯队的分时小图（#2463）：每只票 24 个点的涨跌幅走势，由代码的字符定死的锯齿，最后一点落在这只票今天的涨跌幅上（封住的收在涨停、炸板的冲高回落）。
 * 故意留的形状：昨日涨停里今天没接上的最后一只没有分时（null），界面那一格要写「—」。
 */
function simSparks(pools: CnPools) {
  const sparks = new Map<string, number[]>()
  const all = [...pools.limitUp, ...pools.broken, ...pools.limitDown, ...pools.prevLimitUp]
  const skip = pools.prevLimitUp.at(-1)?.symbol
  for (const row of all) {
    const symbol = String(row.symbol)
    if (symbol === skip || sparks.has(symbol)) continue
    const end = typeof row.changePercent === 'number' ? row.changePercent : 0
    let seed = 0
    for (let index = 0; index < symbol.length; index++) seed += symbol.charCodeAt(index)
    const peakAt = 6 + (seed % 10)
    const points = Array.from({ length: 24 }, (_, index) => {
      const ramp = index <= peakAt ? index / peakAt : 1
      const wobble = (((seed * (index + 3)) % 7) - 3) * 0.15
      return Math.round((end * ramp + (index === 23 ? 0 : wobble)) * 100) / 100
    })
    sparks.set(symbol, points)
  }
  return sparks
}

/** 取一个模拟池；参数不对抛 invalid_request。 */
export async function querySimCnPool(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
  source?: SimAshareRows,
): Promise<DatasetTable> {
  const rowsOf: PoolRows = source ? (name, day, at) => source.poolRows(name, day, at) : simPoolRows
  const definition = SIM_DEFINITIONS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, (parsed.data as { date?: string }).date)
  const asOf = Math.min(now, at(date, 15, 0))
  const pools = {
    limitUp: rowsOf('cn.limitUp', date, now),
    broken: rowsOf('cn.broken', date, now),
    limitDown: rowsOf('cn.limitDown', date, now),
    prevLimitUp: rowsOf('cn.prevLimitUp', date, now),
  }
  const today = new Date(now + BEIJING).toISOString().slice(0, 10)
  const market: CnMarket | undefined =
    dataset === 'cn.sentiment' && date === today
      ? {
          snapshot: (await querySimCnSnapshot(clock, {}, undefined, source)).rows,
          indices: simCnIndexRows(now),
          concepts: (await querySimCnBoards(clock, 'cn.boards', { type: 'concept' }, source)).rows,
          industries: (await querySimCnBoards(clock, 'cn.boards', { type: 'industry' }, source)).rows,
        }
      : undefined
  const table =
    dataset === 'cn.ladder'
      ? cnLadderRows(pools, {
          themes: simThemes(date, now, rowsOf),
          reasons: simReasons(date, now, rowsOf),
          sparks: simSparks(pools),
        })
      : dataset === 'cn.sentiment'
        ? [cnSentimentRow(date, pools, { market })]
        : dataset === 'cn.themes'
          ? cnThemeRows(rowsOf('cn.limitUpReasons', date, now))
          : dataset === 'cn.themeMatrix'
            ? cnThemeMatrixRows(themeMatrixDays(date).map((day) => rowsOf('cn.limitUpReasons', day, now)))
            : rowsOf(dataset, date, now)
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows: table }
}
