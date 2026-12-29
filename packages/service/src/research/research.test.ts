// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_EPOCH } from '@katanaview/market/sim'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter, SIM_SOURCE_ID } from '../dev/sim-source.ts'
import { createService, type Service } from '../server.ts'
import { createScope } from '../sources.ts'
import { request } from 'node:http'
import { goodHeaders, send } from '../test-support.ts'
import type { DailyArchive } from './market-data.ts'
import { alignBenchmark, ashareBarLimits, routeResearch, tradingDayIndex } from './route.ts'
import { COMPILE_TIMEOUT, createScriptRunner } from './script-runner.ts'

// 研究工作流的 HTTP 接口（#1993）：回测在 Worker 线程里跑脚本、交给回放撮合成交；扫描按品种自己取 K 线，交回最后两根的输出。
// 跑的是真的编译器与真的 Worker 线程（同一份 @katanaview/script），不是替身。

const origin = 'http://127.0.0.1:5173'
const running: Service[] = []
afterEach(async () => {
  for (const service of running.splice(0)) await service.close()
})

// 收盘价交叉 12：上穿进多、下穿平仓。
const CROSS = `
let previous: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  out(0, close)
  if (!isNaN(previous) && previous <= 12 && close > 12) strategyEntry(0, 1, 0)
  if (!isNaN(previous) && previous >= 12 && close < 12) strategyClose(0)
  previous = close
}`

// 输出 0 就是收盘价。
const LAST = `
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  out(0, close)
}`

const LOOP = `export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { while (true) {} }`

async function start(
  options: {
    runTimeout?: number
    archive?: DailyArchive
    days?: number
    second?: { id: string; archive: DailyArchive }
  } = {},
) {
  const token = generateToken()
  // 停在一分钟的中间：最后一根已经走了半分钟，收盘价跟前一根不同（停在整分上，刚开的那根收 = 前收，前后两根分不出来）。
  const clock = createManualClock(SIM_EPOCH + (options.days ?? 0) * 86_400_000 + 3 * 3_600_000 + 30_000)
  const sim = simAdapter()
  // 带全市场日线存档读口的数据源：A 股数据源在服务里就是这样挂的（ashare/router.ts）。
  const adapter = options.archive
    ? { ...sim, open: (at: typeof clock) => ({ ...sim.open(at), dailyArchive: options.archive }) }
    : sim
  // 第二个数据源：同一份模拟行情换个 id，挂另一份存档（同一个代码挂在两个数据源下）。
  const second = options.second
  const others = second
    ? [
        {
          ...sim,
          info: () => ({ ...sim.info(), id: second.id }),
          open: (at: typeof clock) => ({ ...sim.open(at), dailyArchive: second.archive }),
        },
      ]
    : []
  const scope = createScope([adapter, ...others], clock)
  const service = createService({
    token,
    allowedOrigins: [origin],
    version: '0',
    hub: { scope: () => scope },
    research: createScriptRunner(options),
  })
  running.push(service)
  const port = await service.listen(0)
  const post = async (path: string, body: unknown, who = token) => {
    const reply = await send({
      port,
      path,
      method: 'POST',
      headers: { ...goodHeaders(port, origin, who), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> }
  }
  return { post, scope, port, token }
}

const strategy = { initial_capital: 1000, commission_percent: 0, slippage_ticks: 0, qty_type: 'fixed', qty_value: 1 }
const row = (index: number, open: number, close: number) => [
  index * 60_000,
  open,
  Math.max(open, close) + 0.5,
  Math.min(open, close) - 0.5,
  close,
  100,
]

// 前两条跑真的 AssemblyScript 编译器（每条新起一个 Worker 线程再编译）：空闲机器上 1 到 1.3 秒，CI 上同机还跑着别的任务时 5.3 秒
// （main 25925ee1 的两条红：Test timed out in 5000ms）。编译本身的预算是 COMPILE_TIMEOUT，用例不该比服务自己的编译预算先超时。
const compiles = { timeout: COMPILE_TIMEOUT }

describe('研究工作流的接口', () => {
  it('回测：意图在下一根开盘成交，交回交易、成交与权益', compiles, async () => {
    const { post } = await start()
    const bars = [row(0, 10, 10), row(1, 10, 13), row(2, 13, 14), row(3, 15, 11), row(4, 11, 10), row(5, 9, 9)]
    const reply = await post('/research/backtest', {
      source: CROSS,
      slots: 1,
      inputs: [],
      bars,
      strategy,
      tickSize: '0.01',
      qtyStep: '0',
    })
    expect(reply.status).toBe(200)
    // 第 1 根收 13 上穿 → 第 2 根开 13 买；第 3 根收 11 下穿 → 第 4 根开 11 卖：−2。
    expect(reply.body.trades).toMatchObject([
      { side: 'long', entryBar: 2, entryPrice: 13, exitBar: 4, exitPrice: 11, pnl: -2, open: false },
    ])
    expect(reply.body.equity).toEqual([1000, 1000, 1001, 998, 998, 998])
  })

  it('资金费边撮合边结算，历史没盖住写缺；平衡点带回去重跑正好是零', compiles, async () => {
    const { post } = await start()
    const base = {
      source: CROSS,
      slots: 1,
      inputs: [],
      bars: [row(0, 10, 10), row(1, 10, 13), row(2, 13, 14), row(3, 15, 11), row(4, 15, 15), row(5, 15, 15)],
      strategy: { ...strategy, qty_type: 'percent_of_equity', qty_value: 100 },
      tickSize: '0.01',
      qtyStep: '0',
    }
    // 第 2 根开 13 买、第 4 根开 15 卖，中间第 3 根开盘结一期 1%。
    const funding = [
      [0, 0.5],
      [180_000, 1],
    ]
    const paid = await post('/research/backtest', { ...base, funding })
    expect(paid.body.funding).toMatchObject({ kind: 'ok', charges: [{ bar: 3, trade: 0 }] })
    const late = await post('/research/backtest', { ...base, funding: [] })
    expect(late.body.funding).toEqual({ kind: 'missing', from: null, need: 120_000 })
    expect(
      (
        await post('/research/backtest', {
          ...base,
          funding: [
            [2, 0],
            [1, 0],
          ],
        })
      ).status,
    ).toBe(400)

    const found = await post('/research/break-even', { ...base, funding })
    expect(found).toMatchObject({ status: 200, body: { exact: true, funding: expect.any(Number) } })
    const again = await post('/research/backtest', {
      ...base,
      funding,
      strategy: { ...base.strategy, commission_percent: found.body.commission },
    })
    expect((again.body.equity as number[]).at(-1)).toBeCloseTo(1000, 2)
  })

  it('扫描：按品种取 K 线，交回最后两根每个输出槽的值；认不得的数据源那一行写原因', compiles, async () => {
    const { post, scope } = await start()
    const reply = await post('/research/scan', {
      source: CROSS,
      slots: 1,
      inputs: [],
      interval: 'M1',
      symbols: [
        { source: SIM_SOURCE_ID, symbol: 'SIM1USDT-PERP.SIM' },
        { source: 'nope', symbol: 'X' },
      ],
    })
    expect(reply.status).toBe(200)
    const [sim, missing] = reply.body.rows as Record<string, unknown>[]
    expect(sim.symbol).toBe('SIM1USDT-PERP.SIM')
    expect(typeof sim.time).toBe('number')
    // 脚本的输出 0 就是收盘价：跟服务这个范围里同一个数据源取到的最后两根对上（另取一遍，不读扫描的结果）。
    const bars = await scope.resolve(SIM_SOURCE_ID, scope.clock)!.feed!.getBars({
      symbol: 'SIM1USDT-PERP.SIM',
      interval: 'M1',
      limit: 500,
      signal: AbortSignal.timeout(5000),
    })
    expect(sim.time).toBe(bars.at(-1)!.time)
    expect(sim.values).toEqual([bars.at(-1)!.close])
    expect(sim.previous).toEqual([bars.at(-2)!.close])
    expect(missing).toEqual({ symbol: 'X', name: null, error: 'no_source' })
  })

  it('品种集合：全市场只给 A 股的股票（目录里的加密品种不进来），ETF 取基金，涨停池取数据集；名单带简称', async () => {
    const { post } = await start()
    const all = await post('/research/universe', {
      dataSource: SIM_SOURCE_ID,
      universe: { kind: 'all', asset: 'stock' },
    })
    expect(all.body).toMatchObject({ ok: true, asOf: null })
    const members = all.body.members as { symbol: string; name: string | null }[]
    expect(members.map((member) => member.symbol).sort()).toEqual(
      ['004997.XSHE', '004998.XSHE', '309790.XSHE', '605990.XSHG', '689990.XSHG', '920999.BJSE'].sort(),
    )
    expect(members.find((member) => member.symbol === '605990.XSHG')?.name).toBe('模拟沪主板')
    const funds = await post('/research/universe', {
      dataSource: SIM_SOURCE_ID,
      universe: { kind: 'all', asset: 'fund' },
    })
    // 模拟目录里有一只 ETF（589990）；目录里有基金时不写「没有基金」的说明。
    expect(funds.body).toMatchObject({
      ok: true,
      members: [{ symbol: '589990.XSHG', name: '模拟ETF', asset: 'fund' }],
    })
    expect(funds.body.note).toBeUndefined()
    const pool = await post('/research/universe', {
      dataSource: SIM_SOURCE_ID,
      universe: { kind: 'limitUp', asset: 'stock' },
    })
    expect(pool.body.ok).toBe(true)
    expect(
      (await post('/research/universe', { dataSource: 'nope', universe: { kind: 'all', asset: 'stock' } })).body,
    ).toMatchObject({ ok: false, error: 'no_source' })
    expect((await post('/research/universe', { dataSource: SIM_SOURCE_ID, universe: { kind: 'sector' } })).status).toBe(
      400,
    )
  })

  it('有存档的数据源：日线扫描读存档（带前收与成交额、缺口），不问 K 线；存档没有的票退回 K 线；存档没存的日子写原因', async () => {
    const bar = (day: number, close: number) => ({
      time: Date.UTC(2026, 10, 10 + day),
      open: close - 1,
      high: close + 1,
      low: close - 2,
      close,
      volume: 500,
      amount: close * 500,
    })
    const archive: DailyArchive = {
      universe: async () => ({ ok: true, asOf: '2026-11-11', members: [{ symbol: '600001.XSHG', name: '甲' }] }),
      bars: async (symbol, asOf) =>
        symbol !== '600001.XSHG'
          ? { ok: false, error: 'not_in_archive', message: `${symbol} 不在存档里` }
          : asOf === '2026-11-09'
            ? { ok: false, error: 'no_day', message: '2026-11-09 这一天没有全市场日线存档' }
            : { ok: true, asOf: asOf ?? '2026-11-11', bars: [bar(0, 10), bar(1, 12)], prevClose: 10, gaps: 1 },
    }
    const { post } = await start({ archive })
    const scan = (symbols: string[], asOf?: string) =>
      post('/research/scan', {
        source: LAST,
        slots: 1,
        inputs: [],
        interval: 'D',
        ...(asOf ? { asOf } : {}),
        symbols: symbols.map((symbol) => ({
          source: SIM_SOURCE_ID,
          symbol,
          name: symbol === '600001.XSHG' ? '甲' : null,
        })),
      })
    const found = await scan(['600001.XSHG'])
    expect(found.body.rows).toEqual([
      {
        symbol: '600001.XSHG',
        name: '甲',
        time: Date.UTC(2026, 10, 11),
        values: [12],
        previous: [10],
        last: { open: 11, high: 13, low: 10, close: 12, volume: 500, prevClose: 10, amount: 6000 },
        gaps: 1,
        // 日线带基础读数（#2846）：只有两根，涨幅、量比、RSI 都不够；12 对前收 10 收在涨停价之上，连板 1。
        basics: expect.objectContaining({
          momentum5: null,
          momentum20: null,
          volumeRatio5: null,
          rsi14: null,
          limitStreak: 1,
        }),
      },
    ])
    expect((await scan(['600001.XSHG'], '2026-11-09')).body.rows).toEqual([
      { symbol: '600001.XSHG', name: '甲', error: 'no_day', message: '2026-11-09 这一天没有全市场日线存档' },
    ])
    // 存档里没有的票（ETF）退回数据源的 K 线：这里是 SIM 的日线，最后一根的收盘就是输出。
    const fallback = await scan(['SIM3USDT.SIM'])
    // 不是 A 股：没有涨跌停规则，连板数是 null 不是 0。
    expect(fallback.body.rows).toMatchObject([
      { symbol: 'SIM3USDT.SIM', last: { amount: null }, basics: { limitStreak: null } },
    ])
    // asOf 只配日线。
    const bad = await post('/research/scan', {
      source: LAST,
      slots: 1,
      inputs: [],
      interval: 'M1',
      asOf: '2026-11-11',
      symbols: [],
    })
    expect(bad.status).toBe(400)
  })

  it('没有存档的数据源看往日：K 线取到那天为止，那天没有这只票的日线就是取不到并写原因', async () => {
    const { post, scope } = await start({ days: 30 })
    const feed = scope.resolve(SIM_SOURCE_ID, scope.clock)!.feed!
    const bars = await feed.getBars({
      symbol: '605990.XSHG',
      interval: 'D',
      limit: 40,
      signal: AbortSignal.timeout(5000),
    })
    const day = bars.at(-5)!
    const date = new Date(day.time + 8 * 3_600_000).toISOString().slice(0, 10)
    const scan = (asOf: string) =>
      post('/research/scan', {
        source: LAST,
        slots: 1,
        inputs: [],
        interval: 'D',
        asOf,
        symbols: [{ source: SIM_SOURCE_ID, symbol: '605990.XSHG' }],
      })
    expect((await scan(date)).body.rows).toMatchObject([{ symbol: '605990.XSHG', time: day.time, values: [day.close] }])
    // 周日没有日线。
    const sunday = new Date(day.time + 8 * 3_600_000)
    sunday.setUTCDate(sunday.getUTCDate() + ((7 - sunday.getUTCDay()) % 7 || 7))
    expect((await scan(sunday.toISOString().slice(0, 10))).body.rows).toMatchObject([{ error: 'no_bar_on_date' }])
  })

  it('A 股约束：涨停价开盘的买单不成交，数量按 100 股取整，费用按 A 股费率；不给 ashare 就照旧成交', async () => {
    const { post } = await start()
    const DAY = 86_400_000
    // 每根一天（UTC 零点就是日线的开盘时刻）：第 1 根收 13 上穿 12 → 第 2 根开盘 14.3 = 第 1 根收盘 13 × 1.1，在涨停价上。
    const day = (index: number, open: number, close: number) => [
      Date.UTC(2026, 8, 1) + index * DAY,
      open,
      Math.max(open, close),
      Math.min(open, close),
      close,
      1_000_000,
    ]
    const bars = [day(0, 10, 10), day(1, 10, 13), day(2, 14.3, 14.3), day(3, 14.3, 14), day(4, 14, 14)]
    const base = { source: CROSS, slots: 1, inputs: [], bars, tickSize: '0.01', qtyStep: '0' }
    const ashare = {
      settlement: 'T+1',
      priceLimitPercent: 10,
      lot: { min: 100, step: 100 },
      stampDuty: true,
    }
    const blocked = await post('/research/backtest', {
      ...base,
      strategy: { ...strategy, initial_capital: 100_000, qty_value: 150 },
      ashare,
    })
    expect(blocked.status).toBe(200)
    expect(blocked.body.trades).toEqual([])
    expect(blocked.body.skipped).toEqual([{ bar: 2, reason: 'limit-up' }])
    // 费率由服务取模拟盘默认值、随结果交回；ETF 等不收印花税的请求印花税率为 0。
    expect(blocked.body.fees).toEqual({
      commissionRate: 0.00025,
      commissionMin: 5,
      stampRate: 0.0005,
      transferRate: 0.00001,
    })
    const etf = await post('/research/backtest', {
      ...base,
      strategy: { ...strategy, initial_capital: 100_000, qty_value: 150 },
      ashare: { ...ashare, stampDuty: false },
    })
    expect((etf.body.fees as { stampRate: number }).stampRate).toBe(0)
    expect(
      (await post('/research/backtest', { ...base, strategy, ashare: { ...ashare, stampDuty: 'yes' } })).status,
    ).toBe(400)
    // 关掉约束：同一份脚本、同一段 K 线，第 2 根开盘 14.3 买进。
    const free = await post('/research/backtest', { ...base, strategy: { ...strategy, qty_value: 150 } })
    expect(free.body.trades).toMatchObject([{ entryBar: 2, entryPrice: 14.3, quantity: 150 }])
    // 涨停价以下：第 2 根开 13.5 买进，150 股取整成 100，佣金不足 5 元按 5 元。
    const normal = await post('/research/backtest', {
      ...base,
      bars: [day(0, 10, 10), day(1, 10, 13), day(2, 13.5, 13.5), day(3, 13.5, 13.5)],
      strategy: { ...strategy, initial_capital: 100_000, qty_value: 150 },
      ashare,
    })
    expect(normal.body.trades).toMatchObject([{ entryBar: 2, entryPrice: 13.5, quantity: 100, open: true }])
    expect((normal.body.costs as { commission: number }).commission).toBe(5)
    expect((await post('/research/backtest', { ...base, strategy, ashare: { settlement: 'T+2' } })).status).toBe(400)

    // 离场规则（#3039）：最长持有 1 个交易日，第 2 根买进、第 3 根收盘按到期卖；写坏的规则 400。
    const held = await post('/research/backtest', {
      ...base,
      bars: [day(0, 10, 10), day(1, 10, 13), day(2, 13.5, 13.5), day(3, 13.6, 13.8), day(4, 14, 14)],
      strategy: { ...strategy, initial_capital: 100_000, qty_value: 150 },
      ashare,
      exits: { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: 1 },
    })
    expect(held.body.trades).toMatchObject([{ entryBar: 2, exitBar: 3, exitPrice: 13.8, exitReason: 'max-hold' }])
    for (const exits of [
      { stopLossPercent: 0, takeProfitPercent: null, maxHoldDays: null },
      { stopLossPercent: 120, takeProfitPercent: null, maxHoldDays: null },
      { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: 1.5 },
      { stopLossPercent: '5', takeProfitPercent: null, maxHoldDays: null },
    ])
      expect((await post('/research/backtest', { ...base, strategy, exits })).status).toBe(400)
  })

  it('交易日序号：北京时间的日历日，有 K 线的日子才数', () => {
    const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
    expect(
      tradingDayIndex([
        { time: at('2026-09-04', '09:30') },
        { time: at('2026-09-04', '14:59') },
        // 周末没有 K 线：周一是下一个交易日。
        { time: at('2026-09-07', '09:30') },
        { time: at('2026-09-08', '00:30') },
      ]),
    ).toEqual([0, 0, 1, 2])
  })

  it('基准：取日线对齐到每根 K 线；取不到的写原因', async () => {
    const { post } = await start()
    // SIM 的行情从 SIM_EPOCH 起；K 线放在它之后第三天，前面有日线可取。
    const bars = Array.from({ length: 4 }, (_, index) => [
      SIM_EPOCH + 3 * 86_400_000 + index * 60_000,
      10,
      11,
      9,
      11,
      100,
    ])
    const reply = await post('/research/backtest', {
      source: CROSS,
      slots: 1,
      inputs: [],
      bars,
      strategy,
      tickSize: '0.01',
      qtyStep: '0',
      benchmark: { source: SIM_SOURCE_ID, symbol: 'SIM3USDT.SIM', interval: 'M1' },
    })
    expect(reply.status).toBe(200)
    // 分钟线的图：日内每根取上一个交易日的收盘（当天的还没收）；SIM 是 7×24 的，前一天一定有日线。
    expect(reply.body.benchmark).toMatchObject({ symbol: 'SIM3USDT.SIM', mode: 'previous-close' })
    const closes = (reply.body.benchmark as { closes: (number | null)[] }).closes
    expect(closes).toHaveLength(4)
    expect(closes.every((value) => typeof value === 'number')).toBe(true)
    const none = await post('/research/backtest', {
      source: CROSS,
      slots: 1,
      inputs: [],
      bars,
      strategy,
      tickSize: '0.01',
      qtyStep: '0',
      benchmark: { source: 'nope', symbol: 'X', interval: 'M1' },
    })
    expect(none.body.benchmark).toEqual({ symbol: 'X', error: 'no_source' })
    // 周线、月线图没有对应的日频基准。
    const coarse = await post('/research/backtest', {
      source: CROSS,
      slots: 1,
      inputs: [],
      bars,
      strategy,
      tickSize: '0.01',
      qtyStep: '0',
      benchmark: { source: SIM_SOURCE_ID, symbol: 'SIM3USDT.SIM', interval: 'W' },
    })
    expect(coarse.body.benchmark).toEqual({ symbol: 'SIM3USDT.SIM', error: 'coarse_cadence' })
    const bad = await post('/research/backtest', {
      source: CROSS,
      slots: 1,
      inputs: [],
      bars,
      strategy,
      tickSize: '0.01',
      qtyStep: '0',
      benchmark: { source: SIM_SOURCE_ID, symbol: 'SIM3USDT.SIM', interval: 'M60' },
    })
    expect(bad.status).toBe(400)
  })

  it('编译不过、死循环超时都回 422，线程重建后还能接着跑', async () => {
    const { post } = await start({ runTimeout: 300 })
    const base = { slots: 1, inputs: [], bars: [row(0, 10, 10)], strategy, tickSize: '0.01', qtyStep: '0' }
    const broken = await post('/research/backtest', { ...base, source: 'export function onBar(' })
    expect(broken.status).toBe(422)
    const loop = await post('/research/backtest', { ...base, source: LOOP })
    expect(loop).toMatchObject({ status: 422, body: { error: 'script', message: expect.stringMatching(/^timeout/) } })
    const after = await post('/research/backtest', { ...base, source: CROSS })
    expect(after.status).toBe(200)
  }, 120_000)

  it('扫描：同一个代码挂在两个数据源下，各取各的，不互相覆盖', async () => {
    const bar = (close: number) => ({ time: 0, open: close, high: close, low: close, close, volume: 1, amount: close })
    const archiveOf = (close: number): DailyArchive => ({
      universe: async () => ({ ok: true, asOf: '2026-11-11', members: [] }),
      bars: async () => ({ ok: true, asOf: '2026-11-11', bars: [bar(close)], prevClose: null, gaps: 0 }),
    })
    const { post } = await start({ archive: archiveOf(12), second: { id: 'sim-b', archive: archiveOf(20) } })
    const reply = await post('/research/scan', {
      source: LAST,
      slots: 1,
      inputs: [],
      interval: 'D',
      symbols: [
        { source: SIM_SOURCE_ID, symbol: '600001.XSHG' },
        { source: 'sim-b', symbol: '600001.XSHG' },
      ],
    })
    expect(reply.body.rows).toMatchObject([
      { symbol: '600001.XSHG', values: [12] },
      { symbol: '600001.XSHG', values: [20] },
    ])
  })

  it('扫描：页面断开连接（取消）后不再给还没开始的成员取数', async () => {
    const asked: string[] = []
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const archive: DailyArchive = {
      universe: async () => ({ ok: true, asOf: '2026-11-11', members: [] }),
      bars: async (symbol) => {
        asked.push(symbol)
        await gate
        return { ok: false, error: 'no_day', message: '没有' }
      },
    }
    const { port, token } = await start({ archive })
    const names = Array.from({ length: 30 }, (_, at) => `60${String(at).padStart(4, '0')}.XSHG`)
    const outgoing = request({
      host: '127.0.0.1',
      port,
      path: '/research/scan',
      method: 'POST',
      headers: { ...goodHeaders(port, origin, token), 'content-type': 'application/json' },
      agent: false,
    })
    outgoing.on('error', () => {})
    outgoing.end(
      JSON.stringify({
        source: LAST,
        slots: 1,
        inputs: [],
        interval: 'D',
        symbols: names.map((symbol) => ({ source: SIM_SOURCE_ID, symbol })),
      }),
    )
    // 并发的 8 个在飞，其余 22 个还没开始：这时断开。
    await expect.poll(() => asked.length, { timeout: 10_000 }).toBe(8)
    outgoing.destroy()
    await new Promise((resolve) => setTimeout(resolve, 300))
    release()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(asked).toHaveLength(8)
  })

  it('形状不对回 400，不认识的路径 404', async () => {
    const { post } = await start()
    expect((await post('/research/backtest', { source: CROSS, slots: 1, inputs: [], bars: [[1, 2]] })).status).toBe(400)
    expect((await post('/research/scan', { source: CROSS, slots: 99, inputs: [] })).status).toBe(400)
    expect((await post('/research/nothing', {})).status).toBe(404)
  })

  it('只给 ui 角色：agent 角色 403，脚本不跑', async () => {
    const runner = createScriptRunner()
    let ran = false
    const spy = {
      ...runner,
      run: async () => ((ran = true), runner.run('', new Float64Array(0), 0, new Float64Array(0))),
    }
    let status = 0
    const response = { writeHead: (code: number) => ((status = code), response), end: () => response }
    const handled = await routeResearch(
      spy,
      undefined,
      {} as never,
      response as never,
      '/research/scan',
      'agent',
      'main' as never,
      {},
    )
    expect(handled).toBe(true)
    expect(status).toBe(403)
    expect(ran).toBe(false)
    await runner.close()
  })
})

describe('A 股约束的纯函数', () => {
  const DAY = 86_400_000
  it('涨跌停价按前一个交易日最后一根的收盘算，第一天不拦；同一天的几根日序号相同', () => {
    const t0 = Date.UTC(2026, 8, 1, 1, 30)
    const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 })
    const { limits, days } = ashareBarLimits(
      [bar(t0, 10), bar(t0 + 60_000, 10.2), bar(t0 + DAY, 10.5), bar(t0 + DAY + 60_000, 10.6)],
      0.01,
      10,
    )
    expect(days).toEqual([0, 0, 1, 1])
    expect(limits).toEqual([null, null, { up: 11.22, down: 9.18 }, { up: 11.22, down: 9.18 }])
    expect(ashareBarLimits([bar(t0, 10), bar(t0 + DAY, 10)], 0.01, null).limits).toEqual([null, null])
  })

  it('涨跌幅随日期变：第二天起改 5%（按 from 生效，前一天的收盘当前收）', () => {
    const t0 = Date.UTC(2026, 8, 1, 1, 30)
    const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 })
    const bars = [bar(t0, 10), bar(t0 + DAY, 10), bar(t0 + 2 * DAY, 10)]
    const { limits } = ashareBarLimits(bars, 0.01, 10, [{ from: t0 + 2 * DAY, percent: 5 }])
    expect(limits).toEqual([null, { up: 11, down: 9 }, { up: 10.5, down: 9.5 }])
  })

  it('基准对齐：日线图取当天收盘，日内图取上一个交易日收盘；起点之前没有的是 null', () => {
    const daily = [1, 2, 3].map((close, index) => ({ time: Date.UTC(2026, 8, 1 + index), close }))
    expect(
      alignBenchmark([{ time: Date.UTC(2026, 8, 1) }, { time: Date.UTC(2026, 8, 3) }], daily, { unit: 'D', n: 1 }),
    ).toEqual({ closes: [1, 3], mode: 'same-day' })
    const minutes = [Date.UTC(2026, 8, 1, 2), Date.UTC(2026, 8, 2, 2), Date.UTC(2026, 8, 2, 3)].map((time) => ({
      time,
    }))
    expect(alignBenchmark(minutes, daily, { unit: 'M', n: 1 })).toEqual({
      closes: [null, 1, 1],
      mode: 'previous-close',
    })
  })

  it('跨周末的稀疏分钟柱也只能看到当日之前的指数收盘', () => {
    const daily = [26, 27, 30].map((day, index) => ({ time: Date.UTC(2026, 10, day), close: [98, 100, 105][index] }))
    const minutes = [{ time: Date.UTC(2026, 10, 27, 6) }, { time: Date.UTC(2026, 10, 30, 2) }]
    const expected = { closes: [98, 100], mode: 'previous-close' }
    expect(alignBenchmark(minutes, daily, { unit: 'M', n: 1 })).toEqual(expected)
    expect(alignBenchmark(minutes, daily, null)).toEqual(expected)
  })
})
