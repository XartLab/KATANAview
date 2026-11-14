// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { isTradingDay, previousTradingDay } from '../rules'
import { cnLadderRows, cnSentimentRow, type CnMarket } from '../cn-pools-derived'
import { querySimCnBoards } from './cn-boards'
import { querySimCnSnapshot, simCnIndexRows } from './cn-snapshot'
import { cnThemeMatrixRows, cnThemeRows, themeMatrixDays } from '../cn-themes'
import { CN_DERIVED } from '../wire/cn/derived'
import { CN_LIMIT_UP_REASONS, CN_POOLS } from '../wire/cn/pools'
import { CN_THEME_MATRIX, CN_THEMES } from '../wire/cn/themes'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的涨停四池（#627）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/pools.ts），前端的 A 股看板与浏览器测试拿它当夹具：模拟 A 股品种各放进一个池，
// 价格是品种的基准价，涨跌幅是它那一板的涨跌停幅度，连板数随交易日变（1 到 3 循环），同一天取两次逐项相等。
// 连板梯队与市场情绪（#631）用同一组纯函数从这四个模拟池算，不另造数。情绪分另外五个维度要的全市场行情只有当天的（跟真实源一样）：
// 问的是今天，就拿模拟的快照、指数、板块行情一起算出六维与总分；问往日只有投机一维。涨停原因（#447）给涨停池里的两只各写一个模拟原因；题材热点（cn.themes）用这两行原因跑 cnThemeRows。
// 取不到的情形照真实源：日子还没到、09:25 之前的今天回 not_ready，不是交易日回 non_trading_day。

const DAY = 86_400_000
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

const byCode = (code: string) => SIM_INSTRUMENTS.find((instrument) => instrument.code === code)!

/** 那天北京时间 hh:mm 的毫秒 epoch。 */
const at = (date: string, hh: number, mm: number) => Date.parse(`${date}T00:00:00Z`) - BEIJING + (hh * 60 + mm) * 60_000

/** 上一个交易日。 */
function previousDay(date: string): string {
  let time = Date.parse(`${date}T00:00:00Z`)
  do time -= DAY
  while (!isTradingDay(new Date(time).toISOString().slice(0, 10), 'cn'))
  return new Date(time).toISOString().slice(0, 10)
}

/** 模拟的行业：两只票一个行业，联动板块（#444）的测试要能点出一个题材。 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 板块、行业、题材名是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const INDUSTRY: Readonly<Record<string, string>> = {
  '605990': '机器人',
  '309790': '半导体',
  '689990': '机器人',
  '004997': '半导体',
}
/* oxlint-enable katana-i18n/no-cjk-literal */

function common(code: string, changePercent: number): DatasetRow {
  const instrument = byCode(code)
  const price = instrument.sim.price
  return {
    symbol: instrument.ref,
    name: instrument.name ?? instrument.code,
    price,
    changePercent,
    amount: Math.round(price * instrument.sim.volume * 240),
    floatMarketCap: Math.round(price * 1e9),
    marketCap: Math.round(price * 2e9),
    turnoverRate: 3.5,
    industry: INDUSTRY[code] ?? null,
  }
}

/** 涨停原因的公共列（同花顺的口径：没有行业与市值）。 */
function reason(code: string, changePercent: number): DatasetRow {
  const instrument = byCode(code)
  return {
    symbol: instrument.ref,
    name: instrument.name ?? instrument.code,
    price: instrument.sim.price,
    changePercent,
    turnoverRate: 3.5,
    sealSuccessRate: 80,
  }
}

function rows(dataset: string, date: string): DatasetRow[] {
  const streak = 1 + (Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY) % 3)
  switch (dataset) {
    case 'cn.limitUp':
      return [
        {
          ...common('605990', 10),
          streak,
          firstSealedAt: at(date, 9, 30),
          lastSealedAt: at(date, 10, 15),
          sealAmount: 3e8,
          breaks: 1,
          statDays: streak,
          statCount: streak,
        },
        {
          ...common('309790', 20),
          streak: 1,
          firstSealedAt: at(date, 9, 25),
          lastSealedAt: at(date, 9, 25),
          sealAmount: 8e7,
          breaks: 0,
          statDays: 1,
          statCount: 1,
        },
      ]
    case 'cn.broken':
      return [
        {
          ...common('689990', 12.5),
          limitPrice: Math.round(byCode('689990').sim.price * 1.2 * 100) / 100,
          firstSealedAt: at(date, 10, 0),
          breaks: 3,
          amplitude: 15.2,
          speed: -0.8,
        },
      ]
    case 'cn.limitDown':
      return [{ ...common('004997', -5), streak: 2, lastSealedAt: at(date, 14, 5), sealAmount: 3e6, opens: 0 }]
    case 'cn.prevLimitUp': {
      // 昨天涨停的：沪主板（连板数大于 1 时，今天接着封）、科创板（今天炸板）、北交所（今天没涨停）。
      const prev = (code: string, changePercent: number, prevStreak: number, limit: number): DatasetRow => ({
        ...common(code, changePercent),
        limitPrice: Math.round(byCode(code).sim.price * limit * 100) / 100,
        prevStreak,
        prevSealedAt: at(previousDay(date), 14, 30),
        amplitude: 8,
        speed: 0.2,
        statDays: prevStreak,
        statCount: prevStreak,
      })
      return [
        ...(streak > 1 ? [prev('605990', 10, streak - 1, 1.1)] : []),
        prev('689990', 12.5, 1, 1.2),
        prev('920999', 8, 1, 1.3),
      ]
    }
    case 'cn.limitUpReasons':
      return [
        {
          ...reason('605990', 10),
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 涨停原因是行情数据，不是界面文案
          reasons: '模拟题材 A+模拟题材 B',
          boardType: 'turnover',
          streakLabel: `${streak}/${streak}`,
          firstSealedAt: at(date, 9, 30),
          lastSealedAt: at(date, 10, 15),
          opens: 1,
          sealAmount: 3e8,
        },
        {
          ...reason('309790', 20),
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 涨停原因是行情数据，不是界面文案
          reasons: '模拟题材 A',
          boardType: 'one-price',
          streakLabel: 'first',
          firstSealedAt: at(date, 9, 25),
          lastSealedAt: at(date, 9, 25),
          opens: null,
          sealAmount: 8e7,
        },
      ]
    default:
      return []
  }
}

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

/** 取一个模拟池；参数不对抛 invalid_request。 */
export async function querySimCnPool(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = SIM_DEFINITIONS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, (parsed.data as { date?: string }).date)
  const asOf = Math.min(now, at(date, 15, 0))
  const pools = {
    limitUp: rows('cn.limitUp', date),
    broken: rows('cn.broken', date),
    limitDown: rows('cn.limitDown', date),
    prevLimitUp: rows('cn.prevLimitUp', date),
  }
  const today = new Date(now + BEIJING).toISOString().slice(0, 10)
  const market: CnMarket | undefined =
    dataset === 'cn.sentiment' && date === today
      ? {
          snapshot: (await querySimCnSnapshot(clock, {})).rows,
          indices: simCnIndexRows(now),
          concepts: (await querySimCnBoards(clock, 'cn.boards', { type: 'concept' })).rows,
          industries: (await querySimCnBoards(clock, 'cn.boards', { type: 'industry' })).rows,
        }
      : undefined
  const table =
    dataset === 'cn.ladder'
      ? cnLadderRows(pools)
      : dataset === 'cn.sentiment'
        ? [cnSentimentRow(date, pools, { market })]
        : dataset === 'cn.themes'
          ? cnThemeRows(rows('cn.limitUpReasons', date))
          : dataset === 'cn.themeMatrix'
            ? cnThemeMatrixRows(themeMatrixDays(date).map((day) => rows('cn.limitUpReasons', day)))
            : rows(dataset, date)
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows: table }
}
