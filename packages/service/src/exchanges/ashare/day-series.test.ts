// SPDX-License-Identifier: AGPL-3.0-only
// 日序列存档（#2167）：固定时钟、假上游。不连外网。
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import { createSeriesStore, SERIES, withDaySeries } from './day-series.ts'

const at = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
/** 2026-10-22 周四、2026-10-24 周六、2026-10-02 周五（国庆休市）。 */
const THU = '2026-10-22'

/** 手动时钟：tick 到点一次，等到点的那一轮跑完（存档的定时任务交回它这一轮的 Promise；正跑着的话交回正跑的那一轮）。
 * 不用固定等待：取数、写盘在机器忙时 20 ms 内跑不完（#2215）。 */
function manualClock(start: number, replay?: true) {
  let now = start
  const ticks: (() => unknown)[] = []
  const clock: ServiceClock = {
    replay,
    now: () => now,
    every: (_ms, tick: () => unknown) => {
      ticks.push(tick)
      return () => {}
    },
  }
  return { clock, set: (time: number) => (now = time), tick: () => Promise.all(ticks.map((tick) => tick())) }
}

/** 假上游：每次取数的内容带一个序号，asOf 是「现在」（盘后取到的是当天 15:00）。 */
function fakeUpstream(clock: ServiceClock) {
  const calls: string[] = []
  let serial = 0
  const state = { fail: false, asOfOverride: null as number | null, noScore: false, partial: '' }
  const source: ServedSource = {
    query: async (dataset, params) => {
      calls.push(`${dataset}:${JSON.stringify(params)}`)
      if (state.fail) throw new Error('上游不通')
      serial += 1
      const table: DatasetTable = {
        dataset,
        asOf: state.asOfOverride ?? at(`${new Date(clock.now() + 8 * 3_600_000).toISOString().slice(0, 10)}T15:00:00`),
        availableAt: clock.now(),
        source: { provider: 'fake', fallback: false, ...(state.partial ? { incomplete: state.partial } : {}) },
        rows: [
          {
            serial,
            symbol: '600519.XSHG',
            note: `${dataset}-${serial}`,
            limitUp: 3.1,
            emotionScore: state.noScore ? null : 55,
          },
        ],
      }
      return table
    },
  }
  const adapter: SourceAdapter = { info: () => ({}) as never, open: () => source }
  return { adapter, calls, state }
}

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

function setup(start: string, dataDir?: string, replay?: true) {
  const time = manualClock(at(start), replay)
  const upstream = fakeUpstream(time.clock)
  const store = createSeriesStore({ dataDir })
  const source = withDaySeries(upstream.adapter, { store }).open(time.clock)
  return { ...time, ...upstream, store, source }
}

describe('日序列存档', () => {
  it('回放的时钟打开：到点也不取、看表也不存，存档不被回放的日子写脏', async () => {
    const run = setup(`${THU}T15:06:00`, undefined, true)
    await run.tick()
    expect(run.calls).toEqual([])
    await run.source.query!('cn.boards', { type: 'concept' }, new AbortController().signal)
    expect(await run.store.days()).toEqual([])
    expect(await run.store.failures()).toEqual([])
  })

  it('交易日 15:05 之前不取，到点取十张并存下；周末与休市日不取', async () => {
    const run = setup(`${THU}T15:04:00`)
    await run.tick()
    expect(run.calls).toEqual([])
    run.set(at(`${THU}T15:05:00`))
    await run.tick()
    expect(run.calls).toHaveLength(SERIES.length)
    for (const spec of SERIES) expect(await run.store.get(THU, spec.key)).not.toBeNull()

    for (const day of ['2026-10-24', '2026-10-02']) {
      const off = setup(`${day}T16:00:00`)
      await off.tick()
      expect(off.calls, day).toEqual([])
    }
  })

  it('板块异动有板块没取到成分：残表先存着，当天接着取，取全了换掉；收盘后看表拿到的残表不盖掉全的', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.partial = '1 个板块没取到成分，不参与聚合：半导体'
    await run.tick()
    expect((await run.store.get(THU, 'cn.boardChanges'))?.table.source.incomplete).toContain('半导体')
    expect(
      (await run.store.failures()).find((item) => item.date === THU && item.key === 'cn.boardChanges')?.reason,
    ).toContain('半导体')

    run.state.partial = ''
    run.set(at(`${THU}T15:36:00`))
    await run.tick()
    expect((await run.store.get(THU, 'cn.boardChanges'))?.table.source.incomplete).toBeUndefined()
    expect(
      (await run.store.failures()).find((item) => item.date === THU && item.key === 'cn.boardChanges'),
    ).toBeUndefined()

    run.state.partial = '1 个板块没取到成分，不参与聚合：半导体'
    run.set(at(`${THU}T16:00:00`))
    await run.source.query!('cn.boardChanges', { date: THU }, new AbortController().signal)
    expect((await run.store.get(THU, 'cn.boardChanges'))?.table.source.incomplete).toBeUndefined()
  })

  it('板块异动的成分还在取时看表：这张半张的表不存成那天的存档', async () => {
    const run = setup(`${THU}T16:00:00`)
    run.state.partial = '还差 3 个板块的成分在取，下一次刷新补上'
    await run.source.query!('cn.boardChanges', {}, signal)
    expect(await run.store.get(THU, 'cn.boardChanges')).toBeNull()
  })

  it('同一天取两次：后取的覆盖先取的，取数时间是较新的那个；不到 10 分钟不重写', async () => {
    const run = setup(`${THU}T15:05:00`)
    await run.tick()
    const first = (await run.store.get(THU, 'cn.boards.concept'))!
    expect(first.fetchedAt).toBe(at(`${THU}T15:05:00`))
    run.set(at(`${THU}T15:10:00`))
    await run.source.query!('cn.boards', { type: 'concept' }, signal)
    expect((await run.store.get(THU, 'cn.boards.concept'))!.fetchedAt).toBe(first.fetchedAt)
    run.set(at(`${THU}T15:20:00`))
    const live = await run.source.query!('cn.boards', { type: 'concept' }, signal)
    const second = (await run.store.get(THU, 'cn.boards.concept'))!
    expect(second.fetchedAt).toBe(at(`${THU}T15:20:00`))
    expect(second.table).toEqual(live)
    expect(second.table.rows[0]!.serial).not.toBe(first.table.rows[0]!.serial)
  })

  it('读往日的涨跌分布：涨平跌家数按存下的十一档重算，早先存的三个综指成分只数不再露出来', async () => {
    const run = setup(`${THU}T15:05:00`)
    const bins = { limitUp: 1, upOver7: 2, up5To7: 3, up3To5: 4, up0To3: 5, flat: 6, down0To3: 7 }
    const rest = { down3To5: 8, down5To7: 9, downOver7: 10, limitDown: 11 }
    await run.store.put(THU, 'cn.breadth', {
      fetchedAt: 1,
      table: {
        dataset: 'cn.breadth',
        asOf: 1,
        availableAt: 1,
        source: { provider: 'fake', fallback: false },
        rows: [{ date: THU, ...bins, ...rest, rising: 999, unchanged: 99, falling: 9999, amount: 5 }],
      },
    })
    run.set(at('2026-10-23T09:00:00'))
    const table = await run.source.query!('cn.breadth', { date: THU }, signal)
    expect(table.rows[0]).toMatchObject({ rising: 15, unchanged: 6, falling: 45, amount: 5 })
  })

  it('取数失败留下记录，30 分钟后补取成功，记录清掉', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.fail = true
    run.set(at(`${THU}T15:06:00`))
    await run.tick()
    const failures = (await run.store.failures()).filter((item) => item.date === THU)
    expect(failures.map((item) => item.key).toSorted()).toEqual(SERIES.map((spec) => spec.key).toSorted())
    expect(failures[0]).toMatchObject({ date: THU, reason: '上游不通', attempts: 1 })
    expect(await run.store.get(THU, 'cn.breadth')).toBeNull()
    // 没到 30 分钟不再问
    const before = run.calls.length
    run.set(at(`${THU}T15:30:00`))
    await run.tick()
    expect(run.calls.length).toBe(before)
    // 读那天，原因写在「没有存档」里
    run.set(at('2026-10-23T09:00:00'))
    await expect(run.source.query!('cn.breadth', { date: THU }, signal)).rejects.toThrow(/没有存档.*上游不通/)
    run.set(at(`${THU}T15:40:00`))
    run.state.fail = false
    await run.tick()
    expect((await run.store.failures()).filter((item) => item.date === THU)).toEqual([])
    expect(await run.store.get(THU, 'cn.breadth')).not.toBeNull()
  })

  it('情绪总分还没算出来（服务刚起、全市场行情还在取）不算存上：按失败记，30 分钟后总分有了再存（#2685 评审）', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.noScore = true
    await run.tick()
    expect(await run.store.get(THU, 'cn.sentiment')).toBeNull()
    expect(await run.store.get(THU, 'cn.breadth')).not.toBeNull()
    const failure = (await run.store.failures()).find((item) => item.date === THU && item.key === 'cn.sentiment')
    expect(failure?.reason).toMatch(/情绪总分/)
    run.state.noScore = false
    run.set(at(`${THU}T15:40:00`))
    await run.tick()
    expect((await run.store.get(THU, 'cn.sentiment'))?.table.rows[0]!.emotionScore).toBe(55)
  })

  it('收盘后有人看了一眼没给全的板块排行、全市场快照：顺手存的这条路也不存', async () => {
    const run = setup(`${THU}T15:06:00`)
    run.state.partial = '3 of 5 pages'
    await run.source.query!('cn.boards', { type: 'concept' }, signal)
    await run.source.query!('cn.snapshot', {}, signal)
    expect(await run.store.get(THU, 'cn.boards.concept')).toBeNull()
    expect(await run.store.get(THU, 'cn.snapshot')).toBeNull()
    run.state.partial = ''
    await run.source.query!('cn.boards', { type: 'concept' }, signal)
    await run.source.query!('cn.snapshot', {}, signal)
    expect(await run.store.get(THU, 'cn.boards.concept')).not.toBeNull()
    expect(await run.store.get(THU, 'cn.snapshot')).not.toBeNull()
  })

  it('涨跌家数缺成交额的那张（breadth.ts）：定时取的、收盘后顺手看的都不存，取全了再存', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.partial = '没有成交额'
    await run.tick()
    expect(await run.store.get(THU, 'cn.breadth')).toBeNull()
    const failure = (await run.store.failures()).find((item) => item.date === THU && item.key === 'cn.breadth')
    expect(failure?.reason).toContain('没有成交额')
    run.set(at(`${THU}T15:20:00`))
    await run.source.query!('cn.breadth', { date: THU }, signal)
    expect(await run.store.get(THU, 'cn.breadth')).toBeNull()
    run.state.partial = ''
    await run.source.query!('cn.breadth', { date: THU }, signal)
    expect((await run.store.get(THU, 'cn.breadth'))?.table.source.incomplete).toBeUndefined()
    expect(await run.store.get(THU, 'cn.breadth')).not.toBeNull()
  })

  it('板块排行、全市场快照缺了几个：不存成那天的，按失败记写明缺几个；30 分钟后取全了再存', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.partial = '809 of 811 boards'
    await run.tick()
    for (const key of ['cn.boards.concept', 'cn.boards.industry', 'cn.snapshot']) {
      expect(await run.store.get(THU, key)).toBeNull()
      const failure = (await run.store.failures()).find((item) => item.date === THU && item.key === key)
      expect(failure?.reason).toContain('809 of 811 boards')
    }
    run.state.partial = ''
    run.set(at(`${THU}T15:36:00`))
    await run.tick()
    expect(await run.store.get(THU, 'cn.boards.concept')).not.toBeNull()
  })

  it('只读的第二个进程：存的只留在自己内存里，不动数据目录', async () => {
    folder = await mkdtemp(join(tmpdir(), 'day-series-'))
    const store = createSeriesStore({ dataDir: folder, writer: { held: () => false, write: async () => undefined } })
    const table: DatasetTable = {
      dataset: 'cn.breadth',
      asOf: 1,
      availableAt: 1,
      source: { provider: 'fake', fallback: false },
      rows: [],
    }
    await store.put(THU, 'cn.breadth', { fetchedAt: 1, table })
    await store.fail({ date: THU, key: 'cn.breadth', at: 1, reason: 'x', attempts: 1 })
    expect((await store.get(THU, 'cn.breadth'))?.table).toEqual(table)
    expect(await store.days()).toEqual([THU])
    expect(await readdir(folder)).toEqual([])
  })

  it('按日期取回的记录与当时上游给的逐字段相同；没存过的日期是「没有存档」，不是空表', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.fail = false
    await run.tick()
    const given = await run.source.query!('cn.fundFlow', { type: 'industry' }, signal)
    run.set(at('2026-10-26T10:00:00'))
    const back = await run.source.query!('cn.fundFlow', { type: 'industry', date: THU }, signal)
    expect(back.rows).toEqual((await run.store.get(THU, 'cn.fundFlow.industry'))!.table.rows)
    expect(back.source).toEqual({ provider: 'fake', fallback: false })
    expect(given.rows[0]!.limitUp).toBe(3.1)
    expect(back.rows[0]!.limitUp).toBe(3.1)
    await expect(run.source.query!('cn.fundFlow', { type: 'industry', date: '2026-10-21' }, signal)).rejects.toThrow(
      '2026-10-21 这一天没有存档',
    )
    await expect(run.source.query!('cn.boards', { type: 'concept', date: '2026-10-24' }, signal)).rejects.toThrow(
      '不是交易日',
    )
  })

  it('上游给的表描述的不是这一天：不存，按失败记', async () => {
    const run = setup(`${THU}T15:05:00`)
    run.state.asOfOverride = at('2026-10-21T15:00:00')
    await run.tick()
    expect(await run.store.get(THU, 'cn.snapshot')).toBeNull()
    expect((await run.store.failures()).find((item) => item.date === THU)!.reason).toMatch(/描述的是 2026-10-21/)
  })

  it('存到数据目录，重新打开还在；快照按交易所筛过的不存、读往日的可以按交易所筛', async () => {
    folder = await mkdtemp(join(tmpdir(), 'day-series-'))
    const run = setup(`${THU}T15:05:00`, folder)
    await run.tick()
    const reopened = createSeriesStore({ dataDir: folder })
    expect((await reopened.get(THU, 'cn.snapshot'))!.table).toEqual((await run.store.get(THU, 'cn.snapshot'))!.table)
    expect(await reopened.days()).toEqual([THU])
    run.set(at('2026-10-26T10:00:00'))
    const shse = await run.source.query!('cn.snapshot', { date: THU, venue: 'XSHE' }, signal)
    expect(shse.rows).toEqual([])
  })

  it('人气榜与飙升榜按日存档：往日回读那天的名次，没存过写原因', async () => {
    const run = setup(`${THU}T15:05:00`)
    await run.tick()
    run.set(at('2026-10-23T10:00:00'))
    for (const list of ['popularity', 'soaring']) {
      const stored = await run.store.get(THU, `cn.hot.${list}`)
      expect(stored, list).not.toBeNull()
      const before = run.calls.length
      expect(await run.source.query!('cn.hotStocks', { list, date: THU }, signal)).toEqual(stored!.table)
      expect(run.calls.length).toBe(before)
      await expect(run.source.query!('cn.hotStocks', { list, date: '2026-10-21' }, signal)).rejects.toThrow(/没有存档/)
    }
  })
})

describe('分时：上游自己留几天（#2661）', () => {
  it('往日的先读存档；没有就问上游（带着日子），问到了顺手存下，下一次不再问', async () => {
    const run = setup(`${THU}T10:00:00`)
    run.state.asOfOverride = at('2026-10-20T15:00:00')
    const first = await run.source.query!('cn.intraday', { symbol: '000001.XSHG', date: '2026-10-20' }, signal)
    expect(first.rows).toHaveLength(1)
    expect(run.calls).toEqual(['cn.intraday:{"symbol":"000001.XSHG","date":"2026-10-20"}'])
    expect(await run.store.get('2026-10-20', 'cn.intraday.000001.XSHG')).not.toBeNull()
    await run.source.query!('cn.intraday', { symbol: '000001.XSHG', date: '2026-10-20' }, signal)
    expect(run.calls).toHaveLength(1)
  })

  it('存档没有、上游也取不到：原因写两边，不说「上游只给当天的」', async () => {
    const run = setup(`${THU}T10:00:00`)
    run.state.fail = true
    const query = run.source.query!('cn.intraday', { symbol: '000001.XSHG', date: '2026-09-01' }, signal)
    await expect(query).rejects.toThrow('2026-09-01 没有存档，上游也取不到：上游不通')
    await expect(
      run.source.query!('cn.intraday', { symbol: '000001.XSHG', date: '2026-09-01' }, signal),
    ).rejects.not.toThrow('上游只给当天的')
  })

  it('不是主要指数的品种不存，照旧直接问上游；今天的带着日子往下传', async () => {
    const run = setup(`${THU}T10:00:00`)
    await run.source.query!('cn.intraday', { symbol: '600519.XSHG', date: '2026-10-20' }, signal)
    await run.source.query!('cn.intraday', { date: THU }, signal)
    expect(run.calls).toEqual([
      'cn.intraday:{"symbol":"600519.XSHG","date":"2026-10-20"}',
      `cn.intraday:{"date":"${THU}"}`,
    ])
    expect(await run.store.get('2026-10-20', 'cn.intraday.600519.XSHG')).toBeNull()
  })
})
