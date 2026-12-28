// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simTradeDate } from './cn-pools'
import { auction, querySimCnPremarket } from './cn-premarket'
import { AUCTION_LAST, beijingClock } from '../cn-auction'
import { auctionBaseOf } from '../cn-auction-score'
import { isTradingDay, previousTradingDay } from '../rules'
import { CN_AUCTION_BASE } from '../wire/cn/auction-base'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟的竞价评分数据（#2762）：给 cn.auction 补一批竞价票（四档都有、各种边界），再造一张对得上的竞价基准 cn.auctionBase。
// 只给开发与测试，是模拟，不是真实数据（决策记录 0009）；正式构建碰不到（依赖规则 no-sim-in-product）。数全是写死的或由（交易日、序号）算出来的，
// 同一天取两次逐项相等。名字是行情数据（照 A 股简称的写法），代码用各板块号段末尾的模拟号段，撞了真实号段的待核对（同 sim-market.ts）。
// 故意放进的情形（break-ui）：一字涨停（主板、20cm）、恰好高开 5%、北交所 30%、科创板低开、ST 与 *ST、带 *ST 的超长简称、停牌（没有竞价价、金额 0）、
// 新股（没有基准）、停过牌的（五天凑不齐、日均是 null）、没有 09:20 快照的（lateAmount null）。
// 压测日 SIM_AUCTION_STRESS_DATE 的竞价榜有一万行；SIM_AUCTION_MISSING_DATE 那天服务「没存竞价快照」，回原因。

const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }

/** 压测日：竞价榜一万行（break-ui 的「一万行」）。周一，交易日。 */
export const SIM_AUCTION_STRESS_DATE = '2026-09-28'
/** 这一天模拟「服务没开着、没存竞价快照」：cn.auction 回原因。周四，交易日（25 日起中秋休市）。 */
export const SIM_AUCTION_MISSING_DATE = '2026-09-24'
const STRESS_ROWS = 10_000

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/**
 * 一只补进竞价榜的模拟票：昨收、竞价涨幅（%）、竞价金额、09:20 后新增（null 是没有 09:20 快照）、前 5 日日均成交额（'none' 是基准里没有这只：新股；
 * null 是五天凑不齐）、昨日连板。
 */
type AuctionPick = readonly [
  ref: string,
  name: string,
  prevClose: number,
  changePercent: number | null,
  amount: number,
  late: number | null,
  avg5: number | null | 'none',
  streak: number | null,
  /** 上市了几个交易日（含竞价那天，1 是上市首日）；不写是老股。基准的 listedOn 由它推（规则表按上市日判不设涨跌幅）。 */
  listedDays?: number,
]

/* oxlint-disable katana-i18n/no-cjk-literal -- 简称是行情数据（模拟源照 A 股简称写中文），不是界面文案 */
const PICKS: readonly AuctionPick[] = [
  // 强信号：一字涨停、放量、09:20 后大半是新增、昨日连板。
  ['605901.XSHG', '模拟一字连板', 10, 10, 6e8, 4e8, 3e8, 3],
  ['309701.XSHE', '模拟创业一字', 25, 20, 2.4e8, 1.5e8, 2e8, 2],
  ['605902.XSHG', '模拟首板放量', 8.5, 6, 1.2e8, 8.4e7, 2e8, 1],
  ['689901.XSHG', '模拟科创强势', 60, 12, 2e8, 1.2e8, 4e8, 2],
  // 较强信号。
  ['605903.XSHG', '模拟高开五点', 10, 5, 2e7, 8e6, 1e8, 0],
  ['004901.XSHE', '模拟深主板接力', 12, 3, 9e7, 4.5e7, 1e9, 1],
  ['920901.BJSE', '模拟北交高开', 15, 9, 3e7, 1.5e7, 2.4e8, 1],
  ['605904.XSHG', '模拟二板加速', 18, 4.5, 6e7, 2.4e7, 6e8, 2],
  ['004902.XSHE', '模拟放量平开', 22, 0.8, 3e8, 2.1e8, 1.2e9, 0],
  // 一般关注。
  ['605905.XSHG', '模拟温和高开', 9, 1.5, 3e7, 1e7, 2.4e9, 0],
  ['309702.XSHE', '模拟创业温和', 33, 2.5, 4e7, 1.4e7, 2.4e9, 0],
  ['004903.XSHE', '模拟首板分歧', 14, -0.5, 5e7, 2.5e7, 3e9, 1],
  ['605906.XSHG', '模拟竞价抢筹', 7, 1.1, 1.6e7, 1.2e7, 1.9e9, 0],
  ['689902.XSHG', '模拟科创平开', 80, 0.3, 2e7, 1e7, 1.6e9, 0],
  ['920902.BJSE', '模拟北交温和', 9, 3, 6e6, 2e6, 2.88e8, 0],
  // 偏弱。
  ['605907.XSHG', '模拟缩量低开', 11, -2, 2e6, 4e5, 2.4e9, 0],
  ['004904.XSHE', '模拟竞价弱', 6, -0.8, 3e6, 3e5, 1.8e9, 0],
  ['309703.XSHE', '模拟创业低开', 41, -3.5, 5e6, 1e6, 6e9, 0],
  ['689903.XSHG', '模拟科创低开', 55, -2, 1e7, 2e6, 5e8, 0],
  ['605908.XSHG', '模拟高位断板', 30, -6, 8e7, 1.6e7, 9.6e9, 4],
  // 边界：ST 与 *ST（2026-07-06 起主板 ST 是 10%）、带 *ST 的超长简称、复牌（五天凑不齐）、没有 09:20 快照、新股（没有基准）。
  ['605960.XSHG', 'ST模拟风险', 3.2, 5, 4e6, 1.6e6, 2e7, 1],
  ['004960.XSHE', '*ST模拟退市风险警示控股集团股份', 2.05, 4.88, 1.2e6, 3e5, 1e7, 0],
  ['605909.XSHG', '模拟停牌复牌', 13, 7, 9e7, 3e7, null, 0],
  ['004905.XSHE', '模拟缺快照', 10, 2, 4e7, null, 1e9, 0],
  ['309704.XSHE', 'N模拟新股', 28, 35, 1.5e8, 6e7, 'none', null],
  ['309705.XSHE', 'C模拟次新', 40, 2, 2e7, null, 'none', null],
  // 上市第 3 个交易日、简称不带 C（有的行情源不给前缀）：只能靠基准的上市日判不设涨跌幅，涨 20% 不算竞价涨停（#2765 审查）。
  ['309706.XSHE', '模拟上市三日', 30, 20, 1.1e8, 4e7, null, null, 3],
]
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 停牌：在竞价榜里，但没有竞价价、金额是 0（cn.auction 照实给 null 与 0，评分把它放进「无竞价成交」）。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 简称是行情数据
const SUSPENDED = { ref: '605910.XSHG', name: '模拟停牌', prevClose: 16 }

const boardOfRef = (ref: string): string => {
  const [code, venue] = ref.split('.')
  if (venue === 'BJSE') return 'bse'
  if (code.startsWith('30')) return 'chinext'
  if (code.startsWith('68')) return 'star'
  return 'main'
}

function pickRow([ref, name, prevClose, change, amount, late]: AuctionPick): DatasetRow {
  return {
    symbol: ref,
    name,
    board: boardOfRef(ref),
    price: change === null ? null : round(prevClose * (1 + change / 100)),
    changePercent: change,
    amount,
    volume: change === null ? 0 : Math.round(amount / (prevClose * (1 + change / 100)) / 100) * 100,
    lateAmount: late,
  }
}

/** 压测日的第 i 只（i 从 0 起）：代码用沪深主板号段顺排，涨幅、金额、09:20 后占比、连板按序号铺开，四档都有。 */
function stressRow(index: number): { row: DatasetRow; avg5: number; streak: number; prevClose: number } {
  const ref = index < 5000 ? `${600000 + index}.XSHG` : `${String(index - 5000 + 1).padStart(6, '0')}.XSHE`
  const prevClose = round(5 + (index % 97) * 0.37)
  const change = round(((index * 37) % 201) / 10 - 10, 2)
  const amount = 1e6 + ((index * 7919) % 400) * 5e5
  const avg5 = 2e8 + ((index * 104729) % 50) * 1e8
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 简称是行情数据
  const name = `模拟压测${String(index + 1).padStart(5, '0')}`
  return {
    row: {
      symbol: ref,
      name,
      board: 'main',
      price: round(prevClose * (1 + change / 100)),
      changePercent: change,
      amount,
      volume: Math.round(amount / prevClose / 100) * 100,
      lateAmount: round(amount * (((index * 13) % 10) / 10)),
    },
    avg5,
    streak: index % 50 === 0 ? (index / 50) % 4 : 0,
    prevClose,
  }
}

/** 模拟品种目录里沪深的股票（cn.auction 原来的行，同 cn-premarket.ts 的筛法）在基准里的样子：昨收是品种基准价，日均与连板按次序写死。 */
const instrumentBase = () =>
  SIM_INSTRUMENTS.filter((item) => (item.venue === 'XSHG' || item.venue === 'XSHE') && item.kind !== 'fund').map(
    (item, index) => ({
      symbol: item.ref,
      name: item.name ?? item.code,
      prevClose: item.sim.price,
      avg5: (index + 2) * 25_000_000 * [3, 12, 0.6, 40][index % 4],
      streak: [0, 1, 2, 0][index % 4],
    }),
  )

/**
 * 补进 cn.auction 的行（不含模拟品种目录里原有的那几只）。压测日是一万行（只供评分件压测，竞价榜那几列不带）；别的交易日是 PICKS 加一只停牌，
 * 题材、连板、涨跌停、走势与收益跟别的行走同一份算法（cn-premarket.ts 的 auction）。竞价出结果后，价、涨幅、金额与 09:20 后新增换回上面写的数。
 */
function simAuctionExtraRows(date: string, now: number): DatasetRow[] {
  if (date === SIM_AUCTION_STRESS_DATE) return Array.from({ length: STRESS_ROWS }, (_, index) => stressRow(index).row)
  const { date: today, minute } = beijingClock(now)
  const done = date !== today || minute > AUCTION_LAST
  const picks = new Map(PICKS.map((pick) => [pick[0], pick]))
  const computed = auction(
    date,
    now,
    PICKS.map(([ref, name, prev, change, amount, , , streak]) => {
      const [code, venue] = ref.split('.') as [string, 'XSHG' | 'XSHE' | 'BJSE']
      return { venue, code, name, prev, final: change ?? 0, streak: streak ?? 0, amount }
    }),
  ).map((row) => {
    const pick = picks.get(String(row.symbol))!
    const [, name, , , , , , , listedDays] = pick
    // 新股上市初期不设涨跌幅：判不了涨跌停（竞价榜这张表不知道上市日，这里按情形给）。
    const noLimit = listedDays !== undefined || /^[NC][^A-Za-z]/.test(name)
    return { ...row, ...(done ? pickRow(pick) : {}), ...(noLimit ? { limit: null } : {}) }
  })
  return [
    ...computed,
    {
      symbol: SUSPENDED.ref,
      name: SUSPENDED.name,
      board: 'main',
      price: null,
      changePercent: null,
      amount: 0,
      volume: 0,
      lateAmount: null,
      themes: null,
      prevStreak: 0,
      limit: null,
      trail: null,
      trailAmount: null,
      fromOpen: null,
      dayChange: null,
      nextChange: null,
      dayNote: 'suspended',
      nextNote: 'suspended',
    },
  ]
}

/** 「没存竞价快照」的那天：同本机服务的原因（auction.ts）。 */
function simAuctionMissing(date: string): void {
  if (date === SIM_AUCTION_MISSING_DATE)
    throw new WireError('source_error', `本机服务没有存 ${date} 的竞价快照（模拟：那天服务没开着）`, {
      code: 'source_unsupported',
      text: `${date} 没有竞价快照`,
    })
}

/** 基准的五天：前四天的成交额围着日均上下摆，最后一天是昨收那天；凑不齐的（null）让中间一天没数。 */
function baseRow(
  symbol: string,
  name: string,
  prevClose: number,
  avg5: number | null,
  streak: number | null,
  listedOn: string | null = null,
) {
  const wobble = [0.8, 1.1, 0.9, 1.3, 0.9]
  const days = wobble.map((factor, at) => ({
    close: at === wobble.length - 1 ? prevClose : round(prevClose * (0.96 + at * 0.01)),
    amount: avg5 === null ? (at === 2 ? null : 1e8) : avg5 * factor,
  }))
  return { symbol, name, ...auctionBaseOf(days, streak, listedOn) }
}

/** 竞价那天往前数，上市第 listedDays 个交易日是竞价那天时的上市日。 */
function listedOnFor(date: string, listedDays: number | undefined): string | null {
  if (listedDays === undefined) return null
  let day = date
  for (let step = 1; step < listedDays; step++) day = previousTradingDay(day, 'cn')
  return day
}

/**
 * 模拟的 cn.auction 加上竞价评分要的那批行。这里在 cn-premarket.ts 的表后面拼上 simAuctionExtraRows；
 * 先让它验参数、报 09:25 之前与非交易日的原因，再判「没存快照」的那天。模拟源与测试夹具里 cn.auction 都走这里。
 */
export async function querySimCnAuctionScored(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const table = await querySimCnPremarket(clock, 'cn.auction', params)
  // 竞价那天取表的 asOf（北京时间的日子）：不另判一次，跟它报的那天一定是同一天。
  const date = new Date(table.asOf + BEIJING).toISOString().slice(0, 10)
  simAuctionMissing(date)
  return { ...table, rows: [...table.rows, ...simAuctionExtraRows(date, clock.now())] }
}

export const simCnAuctionBaseSpecs = (): DatasetSpec[] => [
  describeDataset(CN_AUCTION_BASE, { refresh: { kind: 'once' }, origin: ORIGIN }),
]

export const isSimCnAuctionBase = (dataset: string): boolean => dataset === CN_AUCTION_BASE.id

/**
 * 模拟的竞价基准。D 的基准在 D−1 收盘后就有，所以今天 09:25 之前点名要今天的也给（不写日期时跟 cn.auction 一样取最近一个有竞价的交易日）；
 * 以后的日子是 not_ready，不是交易日是 non_trading_day。asOf 是 D−1 15:00，availableAt 是取数那一刻（同别的模拟数据集）。
 */
export async function querySimCnAuctionBase(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_AUCTION_BASE.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const today = new Date(now + BEIJING).toISOString().slice(0, 10)
  const requested = parsed.data.date
  if (requested && requested > today)
    throw new WireError('source_error', `${requested} 的数据还没出`, {
      code: 'not_ready',
      text: `${requested} 的数据还没出`,
    })
  if (requested && !isTradingDay(requested, 'cn'))
    throw new WireError('source_error', `${requested} 不是交易日`, {
      code: 'non_trading_day',
      text: `${requested} 不是交易日`,
    })
  const date = requested ?? simTradeDate(now, undefined)
  const prev = previousTradingDay(date, 'cn')
  const rows =
    date === SIM_AUCTION_STRESS_DATE
      ? Array.from({ length: STRESS_ROWS }, (_, index) => {
          const item = stressRow(index)
          return baseRow(String(item.row.symbol), String(item.row.name), item.prevClose, item.avg5, item.streak)
        })
      : [
          ...instrumentBase().map((item) => baseRow(item.symbol, item.name, item.prevClose, item.avg5, item.streak)),
          ...PICKS.filter((pick) => pick[6] !== 'none').map(([ref, name, prevClose, , , , avg5, streak, listedDays]) =>
            baseRow(ref, name, prevClose, avg5 === 'none' ? null : avg5, streak, listedOnFor(date, listedDays)),
          ),
          baseRow(SUSPENDED.ref, SUSPENDED.name, SUSPENDED.prevClose, 1e8, 0),
        ]
  const asOf = Date.parse(`${prev}T00:00:00Z`) - BEIJING + 15 * 3_600_000
  return { dataset: CN_AUCTION_BASE.id, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
