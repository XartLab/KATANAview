// SPDX-License-Identifier: AGPL-3.0-only
// 板块盘中快照存档：手动时钟、假上游（cn.fundFlow），不连外网。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import { createBoardIntradayStore, RETAIN_DAYS, withBoardIntraday, type BoardIntradayStore } from './board-intraday.ts'

const at = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
/** 2026-10-22 周四、2026-10-24 周六。 */
const THU = '2026-10-22'

function manualClock(start: number) {
  let now = start
  const ticks: (() => unknown)[] = []
  const clock: ServiceClock = {
    now: () => now,
    every: (_ms, tick: () => unknown) => {
      ticks.push(tick)
      return () => {}
    },
  }
  return { clock, set: (time: number) => (now = time), tick: () => Promise.all(ticks.map((tick) => tick())) }
}

/** 上游缓存着的一版：几次来取都是同一张。 */
const frozenRow = (total: number) => ({
  code: 'gn_a',
  name: '甲',
  changePercent: total / 1000,
  inflow: total,
  outflow: 0,
  netInflow: total,
})

/** 假的板块资金流向：两个板块，涨跌幅随分钟变；asOf 是此刻（同新浪：盘中是此刻）。 */
function fakeUpstream(clock: ServiceClock) {
  const calls: string[] = []
  /** lag 是上游回得慢时做的事（把钟往前拨）。 */
  const state: { fail: boolean; dirty: boolean; frozen: number | null; lag?: () => void } = {
    fail: false,
    dirty: false,
    frozen: null,
  }
  const source: ServedSource = {
    query: async (dataset, params) => {
      calls.push(`${dataset}:${String(params.type)}`)
      if (state.fail) throw new Error('上游不通')
      state.lag?.()
      const minute = Math.floor(clock.now() / 60_000) % 100
      const table: DatasetTable = {
        dataset,
        asOf: clock.now(),
        availableAt: clock.now(),
        source: { provider: 'fake', fallback: false },
        rows:
          state.frozen !== null
            ? [frozenRow(state.frozen)]
            : [
                {
                  code: 'gn_a',
                  name: '甲',
                  changePercent: state.dirty ? 1700 : minute / 10,
                  inflow: 300,
                  outflow: 100,
                  netInflow: 200,
                },
                { code: 'gn_b', name: '乙', changePercent: -minute / 10, inflow: 100, outflow: null, netInflow: -50 },
              ],
      }
      return table
    },
  }
  const adapter: SourceAdapter = {
    info: () => ({ datasets: [{ id: 'cn.fundFlow' }] }) as never,
    open: () => source,
  }
  return { adapter, calls, state }
}

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

function setup(start: string, store: BoardIntradayStore = createBoardIntradayStore({})) {
  const time = manualClock(at(start))
  const upstream = fakeUpstream(time.clock)
  const wrapped = withBoardIntraday(upstream.adapter, { store })
  const source = wrapped.open(time.clock)
  return { ...time, ...upstream, store, source, wrapped }
}

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? [error.reason?.code, error.message] : String(error)),
  )

describe('板块盘中快照存档', () => {
  it('开盘前存一份当底；上游还在给昨天的表时写明，给了今天的就只用今天的', async () => {
    const { source, set, tick, state } = setup(`${THU}T08:50:00`)
    await tick()
    state.frozen = 6019
    set(at(`${THU}T09:26:00`))
    await tick()
    set(at(`${THU}T09:30:10`))
    await tick()
    const ask = () => source.query!('cn.boardIntraday', { type: 'concept' }, signal)
    expect(await reasonOf(ask())).toEqual(['not_ready', '上游给的还是上一个交易日的板块资金流向，过几分钟再看'])
    state.frozen = 334
    set(at(`${THU}T09:31:10`))
    await tick()
    state.frozen = 6019
    set(at(`${THU}T09:32:10`))
    await tick()
    const table = await ask()
    // 09:32 拿到的是昨天的：停在 09:31，表的时刻不比内容新。
    expect(new Set(table.rows.map((row) => row.time))).toEqual(new Set([at(`${THU}T09:31:00`)]))
    expect(table.asOf).toBe(at(`${THU}T09:31:00`))
    expect(table.source.incomplete).toContain('缺 1 分钟')
  })
  it('能力声明加上五个数据集（源有 cn.fundFlow 时）', () => {
    const { wrapped } = setup(`${THU}T09:00:00`)
    expect(wrapped.info().datasets?.map((spec) => spec.id)).toEqual([
      'cn.fundFlow',
      'cn.boardIntraday',
      'cn.boardRotation',
      'cn.boardIntradayRank',
      'cn.boardRelay',
      'cn.boardFlowTrail',
    ])
  })

  it('只在交易时段取：午休、周末不取，开盘前半小时里只取一份当底；盘中每分钟概念与行业各一次，15:01 还取收盘那一分钟', async () => {
    const run = setup(`${THU}T08:50:00`)
    await run.tick()
    expect(run.calls).toEqual([])
    run.set(at(`${THU}T09:28:00`))
    await run.tick()
    run.set(at(`${THU}T09:29:00`))
    await run.tick()
    expect(run.calls).toEqual(['cn.fundFlow:concept', 'cn.fundFlow:industry'])
    run.set(at(`${THU}T09:30:10`))
    await run.tick()
    expect(run.calls).toHaveLength(4)
    run.set(at(`${THU}T12:00:00`))
    await run.tick()
    expect(run.calls).toHaveLength(4)
    run.set(at(`${THU}T15:01:00`))
    await run.tick()
    expect(run.calls).toHaveLength(6)
    expect((await run.store.load(THU, 'concept')).map((s) => s.time)).toEqual([
      at(`${THU}T09:28:00`),
      at(`${THU}T09:30:00`),
    ])
    run.set(at('2026-10-24T10:00:00'))
    await run.tick()
    expect(run.calls).toHaveLength(6)
  })

  it('同一分钟只存一份；存下的成交额是流入 + 流出，缺一样是空', async () => {
    const run = setup(`${THU}T10:00:05`)
    await run.tick()
    run.set(at(`${THU}T10:00:40`))
    await run.tick()
    const stored = await run.store.load(THU, 'concept')
    expect(stored).toHaveLength(1)
    expect(stored[0]!.rows.map((row) => row.turnover)).toEqual([400, null])
    expect(stored[0]!.capturedAt).toBe(at(`${THU}T10:00:05`))
  })

  it('回来时过了整分：晚到不超过一个采样周期记到起采那一分钟，更晚的按它自己的时间记', async () => {
    const run = setup(`${THU}T08:50:00`)
    await run.tick()
    const slow = (ms: number) => (run.state.lag = () => void run.set(run.clock.now() + ms))
    // 两类各慢 10 秒：10:00:55 起采，10:01:05、10:01:15 回来
    slow(10_000)
    run.set(at(`${THU}T10:00:55`))
    await run.tick()
    // 两类各慢 70 秒：10:05:55 起采，10:07:05、10:08:15 回来
    slow(70_000)
    run.set(at(`${THU}T10:05:55`))
    await run.tick()
    const times = async (type: 'concept' | 'industry') => (await run.store.load(THU, type)).map((s) => s.time)
    expect(await times('concept')).toEqual([at(`${THU}T10:00:00`), at(`${THU}T10:07:00`)])
    expect(await times('industry')).toEqual([at(`${THU}T10:00:00`), at(`${THU}T10:08:00`)])
  })

  it('读：三个数据集由快照算，PIT 是最后一分钟与它存下的时刻；缺的分钟写进 incomplete', async () => {
    const run = setup(`${THU}T09:30:00`)
    for (const t of ['09:30:02', '09:31:02', '09:33:02']) {
      run.set(at(`${THU}T${t}`))
      await run.tick()
    }
    run.set(at(`${THU}T09:33:30`))
    const lines = await run.source.query!('cn.boardIntraday', { type: 'concept', limit: 1 }, signal)
    expect(lines.asOf).toBe(at(`${THU}T09:33:00`))
    expect(lines.availableAt).toBe(at(`${THU}T09:33:02`))
    expect(lines.source).toEqual({
      provider: 'local-archive',
      fallback: false,
      incomplete: '09:33 之前缺 1 分钟的快照',
    })
    expect(lines.rows.map((row) => `${row.group}:${row.name}:${row.clock}`)).toEqual([
      'top:甲:09:30',
      'top:甲:09:31',
      'top:甲:09:33',
      'bottom:乙:09:30',
      'bottom:乙:09:31',
      'bottom:乙:09:33',
    ])
    const rank = await run.source.query!('cn.boardIntradayRank', { type: 'concept' }, signal)
    expect(rank.rows.map((row) => [row.name, row.rank])).toEqual([
      ['甲', 1],
      ['乙', 2],
    ])
    const rotation = await run.source.query!('cn.boardRotation', { type: 'concept' }, signal)
    expect(rotation.rows).toHaveLength(3)
  })

  it('脏点：超出 ±30% 的那一分钟那个板块不进曲线', async () => {
    const run = setup(`${THU}T09:30:02`)
    await run.tick()
    run.state.dirty = true
    run.set(at(`${THU}T09:31:02`))
    await run.tick()
    const lines = await run.source.query!('cn.boardIntraday', { type: 'concept', by: 'change', limit: 5 }, signal)
    expect(lines.rows.filter((row) => row.name === '甲').map((row) => row.clock)).toEqual(['09:30'])
  })

  it('取不到照实写原因：开盘前 not_ready；今天没存到写上一次的原因；往日没存档 source_unsupported；非交易日', async () => {
    const run = setup(`${THU}T09:20:00`)
    expect(await reasonOf(run.source.query!('cn.boardRotation', { type: 'concept', date: THU }, signal))).toEqual([
      'not_ready',
      `${THU} 09:30 开盘后才有第一份板块盘中快照`,
    ])
    run.state.fail = true
    run.set(at(`${THU}T09:40:00`))
    await run.tick()
    const today = await reasonOf(run.source.query!('cn.boardRotation', { type: 'concept' }, signal))
    expect(today).toEqual(['not_ready', expect.stringContaining('上一次没存上：上游不通')])
    expect(
      await reasonOf(run.source.query!('cn.boardRotation', { type: 'concept', date: '2026-10-21' }, signal)),
    ).toEqual(['source_unsupported', expect.stringContaining('2026-10-21 没有板块盘中快照')])
    expect(
      await reasonOf(run.source.query!('cn.boardRotation', { type: 'concept', date: '2026-10-18' }, signal)),
    ).toEqual(['non_trading_day', '2026-10-18 不是交易日'])
  })

  it('落盘：一分钟一行追加，重开服务读得回来，坏的一行跳过；只留最近几天', async () => {
    folder = await mkdtemp(join(tmpdir(), 'board-intraday-'))
    const run = setup(`${THU}T10:00:02`, createBoardIntradayStore({ dataDir: folder }))
    await run.tick()
    run.set(at(`${THU}T10:01:02`))
    await run.tick()
    const file = join(folder, 'ashare', 'board-intraday', THU, 'concept.ndjson')
    expect((await readFile(file, 'utf8')).trim().split('\n')).toHaveLength(2)
    await writeFile(file, `${await readFile(file, 'utf8')}{"time":`)
    const reopened = createBoardIntradayStore({ dataDir: folder })
    expect((await reopened.load(THU, 'concept')).map((s) => s.time)).toEqual([
      at(`${THU}T10:00:00`),
      at(`${THU}T10:01:00`),
    ])
    for (let day = 1; day <= RETAIN_DAYS + 1; day += 1)
      await reopened.append(`2026-09-${String(day).padStart(2, '0')}`, 'concept', { time: 0, capturedAt: 0, rows: [] })
    const removed = await reopened.prune(RETAIN_DAYS)
    expect(removed).toEqual(['2026-09-01', '2026-09-02'])
    expect(await reopened.days()).toHaveLength(RETAIN_DAYS)
  })

  it('源自己声明了这三个数据集（模拟源）：原样透传，不另存', () => {
    const adapter: SourceAdapter = {
      info: () => ({ datasets: [{ id: 'cn.fundFlow' }, { id: 'cn.boardIntraday' }] }) as never,
      open: () => ({}),
    }
    expect(withBoardIntraday(adapter, { store: createBoardIntradayStore({}) }).info().datasets).toHaveLength(2)
  })
})
