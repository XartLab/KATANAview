// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simPoolRows } from './cn-pool-rows'
import {
  emptySealHistory,
  recordSeal,
  sealLimits,
  sealRow,
  sealVerdict,
  type SealHistory,
  type SealLevel,
  type SealSide,
  type SealVerdict,
} from '../cn-seal'
import type { Instrument } from '../instruments'
import type { Board, InstrumentFlag } from '../rules'
import { isTradingDay, previousTradingDay } from '../rules'
import { CN_SEALS } from '../wire/cn/seals'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股封板盘口（cn.seals，#2768）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 真实源由本机服务在连续竞价时段每 10 秒批量取两池的五档再判（service 的 seal-book.ts）；模拟源按脚本造每只票每一刻的五档，
// 走同一份判定与记录（cn-seal.ts 的 sealVerdict、recordSeal、sealRow），所以真封 / 假封、骤减、开板这些口径跟真实源是一套。
// 数全是时间的纯函数：同一时刻取两次逐项相等。最近一个交易日（盘中只算到「现在」）当作服务开了一整天；更早的日子照真实源写 historical。
// 故意放进去的最坏情况（break-ui）：一百多只的涨停池、真封、假封（板价上还有卖单）、板价上无买单、封单骤减、炸板、炸板后回封、
// 跌停封死、翘板、停牌、一直没取到盘口的、带 *ST 的超长简称。模拟池的两只涨停、一只跌停（cn-pool-rows.ts）在最前面，后面是造出来的。

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'
/** 模拟的取数间隔：30 秒一刻（真实源是 10 秒；模拟只要事件的时刻对得上，一天约 460 刻，一百多只算得快）。 */
const STEP_MS = 30_000

export const simCnSealsSpecs = (): DatasetSpec[] => [
  describeDataset(CN_SEALS, {
    refresh: { kind: 'interval', seconds: 10 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnSeals = (dataset: string): boolean => dataset === CN_SEALS.id

/**
 * 一只票的脚本：solid 封死（封单慢慢变少）、fake 板价上一直有卖单、noBid 卖盘清了但板价上没有买单、drop 10:30 封单骤减七成、
 * blowup 13:45 炸板不回、reseal 10:40 开板 10:55 回封、suspended 停牌、dark 一直取不到盘口；跌停一侧 solid、fake、blowup（翘板）。
 */
type Script = 'solid' | 'fake' | 'noBid' | 'drop' | 'blowup' | 'reseal' | 'suspended' | 'dark'
type Stock = {
  instrument: Instrument
  side: SealSide
  prevClose: number
  script: Script
  size: number
  pool: DatasetRow
}

const UP_SCRIPTS: readonly Script[] = [
  'solid',
  'fake',
  'drop',
  'solid',
  'blowup',
  'reseal',
  'noBid',
  'solid',
  'suspended',
]
const DOWN_SCRIPTS: readonly Script[] = ['solid', 'blowup', 'fake', 'solid']
/** 造出来的涨停只数：加上模拟池的两只，一百只以上（break-ui 的「长列表」）。 */
const SYNTH_UP = 112
const SYNTH_DOWN = 8

/* oxlint-disable katana-i18n/no-cjk-literal -- 品种名、行业是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const LONG_NAMES = [
  '*ST 模拟超长简称新能源动力电池科技',
  '*ST 模拟退市风险警示长名字控股集团',
  'ST 模拟风险警示简称特别长的一只',
]
const INDUSTRIES = ['机器人', '半导体', '算力', '固态电池', '低空经济', '有色金属', '医药', '银行']
/* oxlint-enable katana-i18n/no-cjk-literal */

const synthetic = (venue: string, code: string, board: Board, flags: readonly InstrumentFlag[] = []): Instrument =>
  ({ ref: `${code}.${venue}`, code, symbol: code, venue, board, flags, tickSize: 0.01, precision: 2 }) as Instrument

/** 当天的全部模拟票：模拟池的在前，造出来的在后；涨停一侧在前、跌停在后。 */
function stocksOf(date: string): Stock[] {
  const out: Stock[] = []
  const byRef = new Map(SIM_INSTRUMENTS.map((instrument) => [instrument.ref, instrument]))
  const scriptOfBase: Record<string, Script> = { '605990': 'reseal', '309790': 'solid', '004997': 'solid' }
  for (const [side, dataset] of [
    ['up', 'cn.limitUp'],
    ['down', 'cn.limitDown'],
  ] as const)
    for (const row of simPoolRows(dataset, date)) {
      const instrument = byRef.get(String(row.symbol))
      if (!instrument?.sim) continue
      out.push({
        instrument,
        side,
        prevClose: instrument.sim.price,
        script: scriptOfBase[instrument.code] ?? 'solid',
        size: 2_000_000,
        pool: row,
      })
    }
  for (let index = 0; index < SYNTH_UP; index++) {
    // 主板、创业板、科创板轮着来，每 37 只一只带风险警示的超长简称。
    const kind = index % 3
    const long = index % 37 === 5
    const code =
      kind === 0 ? `60${String(1000 + index)}` : kind === 1 ? `30${String(1000 + index)}` : `68${String(8000 + index)}`
    const instrument = synthetic(
      kind === 1 ? 'XSHE' : 'XSHG',
      code,
      kind === 0 ? 'main' : kind === 1 ? 'chinext' : 'star',
      long ? ['delist_risk'] : [],
    )
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，模拟品种名
    const name = long ? LONG_NAMES[index % LONG_NAMES.length]! : `模拟涨停${String(index + 1).padStart(3, '0')}`
    const script: Script = index === SYNTH_UP - 1 ? 'dark' : UP_SCRIPTS[index % UP_SCRIPTS.length]!
    out.push({
      instrument,
      side: 'up',
      prevClose: 5 + ((index * 7) % 40),
      script,
      // 封单量从几万股到几千万股，按封单额排序时拉得开。
      size: 20_000 * (1 + ((index * 13) % 97)) * (index % 11 === 0 ? 30 : 1),
      pool: {
        symbol: instrument.ref,
        name,
        streak: 1 + (index % 5),
        firstSealedAt: Date.parse(`${date}T00:00:00Z`) - BEIJING + (9 * 60 + 30 + (index % 50)) * MINUTE,
        industry: INDUSTRIES[index % INDUSTRIES.length]!,
        sealAmount: 1e6 * (1 + (index % 30)),
      },
    })
  }
  for (let index = 0; index < SYNTH_DOWN; index++) {
    const code = `00${String(2100 + index)}`
    const instrument = synthetic('XSHE', code, 'main', index === 3 ? ['delist_risk'] : [])
    out.push({
      instrument,
      side: 'down',
      prevClose: 3 + index,
      script: DOWN_SCRIPTS[index % DOWN_SCRIPTS.length]!,
      size: 500_000 * (1 + index),
      pool: {
        symbol: instrument.ref,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，模拟品种名
        name: index === 3 ? LONG_NAMES[1]! : `模拟跌停${String(index + 1).padStart(2, '0')}`,
        streak: 1 + (index % 3),
        industry: INDUSTRIES[(index + 3) % INDUSTRIES.length]!,
        sealAmount: 2e6 * (1 + index),
      },
    })
  }
  return out
}

/** 北京时间那天 hh:mm 的毫秒 epoch。 */
const clockAt = (date: string, hh: number, mm: number) =>
  Date.parse(`${date}T00:00:00Z`) - BEIJING + (hh * 60 + mm) * MINUTE

/** 一只票在 time 那一刻的结论（按脚本造五档，再走 sealVerdict）。 */
function verdictAt(stock: Stock, date: string, time: number): SealVerdict {
  const { limit, tick } = sealLimits(stock.instrument, time, stock.prevClose)
  if (!limit) return { status: 'none' }
  const side = stock.side
  if (stock.script === 'suspended') return { status: 'pending', side, reason: 'suspended' }
  const board = side === 'up' ? limit.up : limit.down
  const away = side === 'up' ? board - 0.12 : board + 0.12
  // 封单量随时间慢慢少一点，带一点确定性的抖动（真实的封单一格一格跳）。
  const minute = Math.floor((time - clockAt(date, 9, 30)) / MINUTE)
  const wobble = 1 + 0.04 * Math.sin(minute * 1.7 + stock.prevClose)
  let qty = Math.round((stock.size * (1 - minute / 600) * wobble) / 100) * 100
  let against = 0
  let last = board
  let ownAtBoard = true
  const s = stock.script
  if (s === 'fake') against = 1_000 + ((minute * 37 + Math.round(stock.prevClose * 13)) % 23) * 900
  if (s === 'noBid') ownAtBoard = false
  if (s === 'drop' && time >= clockAt(date, 10, 30)) qty = Math.round((qty * 0.3) / 100) * 100
  if (s === 'blowup' && time >= clockAt(date, side === 'up' ? 13 : 14, side === 'up' ? 45 : 10)) last = away
  if (s === 'reseal' && time >= clockAt(date, 10, 40) && time < clockAt(date, 10, 55)) against = 15_000
  const level = (price: number, size: number): SealLevel => ({ price: Math.round(price * 100) / 100, qty: size })
  const step = side === 'up' ? -tick : tick
  const own: SealLevel[] =
    last === board
      ? [
          ...(ownAtBoard ? [level(board, qty)] : []),
          ...[1, 2, 3, 4].map((n) => level(board + step * n, 1_000 * n)),
        ].slice(0, 5)
      : [1, 2, 3, 4, 5].map((n) => level(away + step * (n - 1), 3_000 * n))
  const opposite: SealLevel[] =
    last === board
      ? against > 0
        ? [level(board, against)]
        : []
      : [1, 2, 3, 4, 5].map((n) => level(away - step * n, 2_000 * n))
  const book = side === 'up' ? { bids: own, asks: opposite } : { bids: opposite, asks: own }
  return sealVerdict({ last, limit, tick, book, side })
}

/** 那天连续竞价里从 09:30 到 until 的每一刻（30 秒一刻，午休不算，14:57 起的收盘集合竞价不算）。 */
function stepsOf(date: string, until: number): number[] {
  const out: number[] = []
  for (const [from, to] of [
    [clockAt(date, 9, 30), clockAt(date, 11, 30)],
    [clockAt(date, 13, 0), clockAt(date, 14, 57)],
  ] as const)
    for (let time = from; time < to && time <= until; time += STEP_MS) out.push(time)
  return out
}

/** 最近一次算过的那一天、那一刻：一轮刷新里几个格子同时问，不重算（模拟源一天约 460 刻 × 一百多只）。 */
let memo: { key: string; histories: Map<string, SealHistory> } | null = null

function historiesOf(date: string, stocks: readonly Stock[], until: number): Map<string, SealHistory> {
  const steps = stepsOf(date, until)
  const key = `${date}@${steps.at(-1) ?? 0}`
  if (memo?.key === key) return memo.histories
  const histories = new Map<string, SealHistory>()
  for (const stock of stocks) {
    if (stock.script === 'dark') continue
    let history = emptySealHistory()
    for (const time of steps) history = recordSeal(history, time, verdictAt(stock, date, time))
    if (history.at !== null) histories.set(stock.instrument.ref, history)
  }
  memo = { key, histories }
  return histories
}

class SimSealError extends WireError {
  constructor(code: 'not_ready' | 'non_trading_day', text: string) {
    super('source_error', text, { code, text })
  }
}

export async function querySimCnSeals(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_SEALS.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const local = new Date(now + BEIJING)
  const today = local.toISOString().slice(0, 10)
  const opened = local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 30
  const latest = isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn')
  const date = parsed.data.date ?? latest
  if (date > today) throw new SimSealError('not_ready', `${date} 还没到`)
  if (!isTradingDay(date, 'cn')) throw new SimSealError('non_trading_day', `${date} 不是交易日`)
  const stocks = stocksOf(date)
  const historical = date < latest
  const until = Math.min(now, clockAt(date, 15, 0))
  const histories = historical ? null : historiesOf(date, stocks, until)
  const rows = stocks.map((stock) =>
    sealRow(stock.pool, stock.side, histories?.get(stock.instrument.ref) ?? null, historical ? 'historical' : null),
  )
  // 表的时刻是最后一刻取盘口的时刻（同真实源的 lastRound）；开盘前没有一刻时是 09:30。
  const asOf = historical ? clockAt(date, 15, 0) : (stepsOf(date, until).at(-1) ?? clockAt(date, 9, 30))
  return {
    dataset: CN_SEALS.id,
    asOf,
    availableAt: asOf,
    source: {
      provider: PROVIDER,
      fallback: false,
      ...(historical
        ? {
            incomplete: `The order book of ${date} was not kept: past days cannot be filled in (simulated, same as the real source)`,
          }
        : {}),
    },
    rows,
  }
}
