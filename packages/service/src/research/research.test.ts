// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_EPOCH } from '@katanaview/market/sim'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter, SIM_SOURCE_ID } from '../dev/sim-source.ts'
import { createService, type Service } from '../server.ts'
import { createScope } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { routeResearch } from './route.ts'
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

const LOOP = `export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { while (true) {} }`

async function start(options: { runTimeout?: number } = {}) {
  const token = generateToken()
  // 停在一分钟的中间：最后一根已经走了半分钟，收盘价跟前一根不同（停在整分上，刚开的那根收 = 前收，前后两根分不出来）。
  const clock = createManualClock(SIM_EPOCH + 3 * 3_600_000 + 30_000)
  const scope = createScope([simAdapter()], clock)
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
  return { post, scope }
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
    expect(missing).toEqual({ symbol: 'X', error: 'no_source' })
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
  }, 60_000)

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
