// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟序列（#2367）：固定时钟、假上游、模拟行情。不连外网。
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { CN_INTRADAY_SERIES } from '@katanaview/market/wire/cn/intraday-series'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { simAdapter } from '../../dev/sim-source.ts'
import type { SourceAdapter } from '../../sources.ts'
import {
  createIntradayStore,
  intradayRow,
  intradaySeriesSpec,
  SESSION_MINUTES,
  withIntradaySeries,
} from './intraday-series.ts'

const at = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
/** 2026-10-22 周四；前一个交易日 10-21 周三；10-24 周六；10-23 周五。 */
const THU = '2026-10-22'
const WED = '2026-10-21'

/** 手动时钟：tick 到点一次，等这一轮跑完（同 day-series.test.ts，不用固定等待）。 */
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
  return {
    clock,
    set: (time: number) => (now = time),
    // 先让上一轮的收尾（finally 清掉「正在跑」）跑完，再到点：否则打开数据源时那一轮刚结束、还没清，新的一轮会被当成「交回正在跑的」。
    tick: async () => {
      await new Promise((resolve) => setImmediate(resolve))
      return Promise.all(ticks.map((tick) => tick()))
    },
  }
}

const stock = (symbol: string, changePercent: number | null, volume: number, amount: number): DatasetRow => ({
  symbol,
  changePercent,
  volume,
  amount,
})

/** 假上游：快照的行情时间默认是「现在」，各数据集可以单独让它失败。 */
function fakeUpstream(clock: ServiceClock) {
  const calls: string[] = []
  const state = { fail: new Set<string>(), snapshotAt: null as number | null }
  const table = (dataset: string, rows: DatasetRow[], asOf = clock.now()): DatasetTable => ({
    dataset,
    asOf,
    availableAt: clock.now(),
    source: { provider: 'fake', fallback: false },
    rows,
  })
  const source: ServedSource = {
    query: async (dataset, params) => {
      calls.push(`${dataset}:${JSON.stringify(params)}`)
      if (state.fail.has(dataset)) throw new Error(`${dataset} 上游不通`)
      switch (dataset) {
        case 'cn.snapshot':
          return table(
            dataset,
            [
              stock('A.XSHG', 10, 100, 1e8),
              stock('B.XSHG', 2, 100, 2e8),
              stock('C.XSHE', 0, 100, 3e8),
              stock('D.XSHE', -3, 100, 4e8),
              stock('E.XSHE', 0, 0, 0),
              stock('F.XSHE', null, 0, 0),
            ],
            state.snapshotAt ?? clock.now(),
          )
        case 'cn.sentiment':
          return table(dataset, [{ limitUp: 30, limitDown: 5, broken: 10, emotionScore: 61.5 }])
        case 'cn.prevLimitUp':
          return table(dataset, [
            { symbol: 'A.XSHG', changePercent: 4, amount: 1e8, prevStreak: 1 },
            { symbol: 'B.XSHG', changePercent: -2, amount: 2e8, prevStreak: 3 },
            { symbol: 'C.XSHE', changePercent: 6, amount: 3e8, prevStreak: 2 },
          ])
        case 'cn.broken':
          return table(dataset, [{ symbol: 'B.XSHG' }, { symbol: 'D.XSHE' }, { symbol: 'Z.XSHE' }])
        default:
          return table(dataset, [])
      }
    },
  }
  const adapter: SourceAdapter = { info: () => ({ datasets: [] }) as never, open: () => source }
  return { adapter, calls, state }
}

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

function setup(start: string, dataDir?: string) {
  const time = manualClock(at(start))
  const upstream = fakeUpstream(time.clock)
  const store = createIntradayStore({ dataDir })
  const source = withIntradaySeries(upstream.adapter, { store }).open(time.clock)
  return { ...time, ...upstream, store, source }
}

const seriesOf = (run: ReturnType<typeof setup>, params: Record<string, unknown> = {}) =>
  run.source.query!(CN_INTRADAY_SERIES.id, params, signal)

describe('一分钟的行（纯函数）', () => {
  const base = {
    date: THU,
    time: at(`${THU}T10:00:00`),
    snapshot: [
      stock('A.XSHG', 10, 100, 1e8),
      stock('B.XSHG', 2, 100, 2e8),
      stock('C.XSHE', 0, 100, 3e8),
      stock('D.XSHE', -3, 100, 4e8),
      stock('E.XSHE', 0, 0, 0),
      stock('F.XSHE', null, 0, 0),
    ],
    sentiment: { limitUp: 30, limitDown: 5, broken: 10, emotionScore: 61.5 },
    prevLimitUp: [
      { symbol: 'A.XSHG', changePercent: 4, amount: 1e8, prevStreak: 1 },
      { symbol: 'B.XSHG', changePercent: -2, amount: 2e8, prevStreak: 3 },
      { symbol: 'C.XSHE', changePercent: 6, amount: 3e8, prevStreak: 2 },
    ],
    prevBroken: new Set(['B.XSHG', 'D.XSHE', 'Z.XSHE']),
  }

  it('涨平跌家数不计停牌；炸板率 = 炸板 ÷（涨停 + 炸板）；昨日三个池各算均值与成交额', () => {
    expect(intradayRow(base)).toEqual({
      time: base.time,
      clock: '10:00',
      date: THU,
      rising: 2,
      unchanged: 1,
      falling: 1,
      limitUp: 30,
      limitDown: 5,
      broken: 10,
      brokenRate: 25,
      emotionScore: 61.5,
      prevLimitUpCount: 3,
      prevLimitUpChange: 2.67,
      prevLimitUpAmount: 6e8,
      prevStreakCount: 2,
      prevStreakChange: 2,
      prevStreakAmount: 5e8,
      // Z.XSHE 今天的快照里没有这只：不计入只数，不拿 0 顶。
      prevBrokenCount: 2,
      prevBrokenChange: -0.5,
      prevBrokenAmount: 6e8,
      missing: null,
    })
  })

  it('一块取不到：那一块的列是 null、missing 写原因，别的列照常', () => {
    const row = intradayRow({
      ...base,
      sentiment: '市场情绪没取到：上游不通',
      prevBroken: '昨日炸板池没取到：存档读不出来',
    })
    expect(row).toMatchObject({
      rising: 2,
      limitUp: null,
      broken: null,
      brokenRate: null,
      emotionScore: null,
      prevLimitUpCount: 3,
      prevBrokenCount: null,
      prevBrokenChange: null,
    })
    expect(row.missing).toBe('市场情绪没取到：上游不通; 昨日炸板池没取到：存档读不出来')
  })

  it('没有涨停也没有炸板：炸板率是 null，不写 0', () => {
    expect(
      intradayRow({ ...base, sentiment: { limitUp: 0, limitDown: 0, broken: 0, emotionScore: null } }),
    ).toMatchObject({
      limitUp: 0,
      brokenRate: null,
      emotionScore: null,
    })
  })

  it('字段定义里的列和行一一对上，单位都写了', () => {
    const names = CN_INTRADAY_SERIES.fields.map((field) => field.name).toSorted()
    expect(Object.keys(intradayRow(base)).toSorted()).toEqual(names)
    for (const field of CN_INTRADAY_SERIES.fields)
      if (field.role === 'value' || field.role === 'percent') expect(field.unit, field.name).toBeTruthy()
    expect(intradaySeriesSpec().id).toBe('cn.intradaySeries')
  })
})

describe('存档', () => {
  it('写进数据目录的文件，换一个 store 读回来逐字段相同；同一分钟后存的覆盖先存的', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const first = createIntradayStore({ dataDir: folder })
    const row = (rising: number) => ({ time: at(`${THU}T09:31:00`), rising }) as DatasetRow
    await first.put(THU, { row: { time: at(`${THU}T09:32:00`), rising: 9 }, availableAt: 2 })
    await first.put(THU, { row: row(1), availableAt: 1 })
    await first.put(THU, { row: row(5), availableAt: 3 })
    const second = createIntradayStore({ dataDir: folder })
    const back = await second.get(THU)
    expect(back.map((entry) => entry.row.rising)).toEqual([5, 9])
    expect(back.map((entry) => entry.availableAt)).toEqual([3, 2])
    expect(
      JSON.parse(await readFile(join(folder, 'ashare', 'intraday-series', `${THU}.json`), 'utf8')).rows,
    ).toHaveLength(2)
    expect(await second.get(WED)).toEqual([])
  })
})

describe('每分钟存', () => {
  it('交易时段里每分钟存一行：行情时间落在哪一分钟就是哪一分钟；asOf 是最后一行的分钟，availableAt 是存下它的时刻', async () => {
    const run = setup(`${THU}T09:29:00`)
    await run.tick()
    expect(run.calls).toEqual([])
    for (const clock of ['09:30', '09:31', '09:32']) {
      run.set(at(`${THU}T${clock}:20`))
      await run.tick()
    }
    const table = await seriesOf(run)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:30', '09:31', '09:32'])
    expect(table.rows.map((row) => row.time)).toEqual([
      at(`${THU}T09:30:00`),
      at(`${THU}T09:31:00`),
      at(`${THU}T09:32:00`),
    ])
    expect(table.asOf).toBe(at(`${THU}T09:32:00`))
    expect(table.availableAt).toBe(at(`${THU}T09:32:20`))
    expect(table.source).toEqual({ provider: 'local-archive', fallback: false })
    expect(table.rows[0]).toMatchObject({
      date: THU,
      rising: 2,
      falling: 1,
      limitUp: 30,
      brokenRate: 25,
      missing: null,
    })
    // 一次取数：快照、情绪、昨日涨停、前一个交易日的炸板池；前一天的炸板池只问一次。
    const broken = run.calls.filter((call) => call.startsWith('cn.broken'))
    expect(broken).toEqual([`cn.broken:{"date":"${WED}"}`])
  })

  it('跨午休：11:30 与 13:00 各有一行，11:31 到 12:59 不取、不存', async () => {
    const run = setup(`${THU}T09:00:00`)
    for (const clock of ['11:29', '11:30', '11:31', '12:15', '12:59', '13:00', '13:01']) {
      run.set(at(`${THU}T${clock}:05`))
      await run.tick()
    }
    const table = await seriesOf(run)
    expect(table.rows.map((row) => row.clock)).toEqual(['11:29', '11:30', '13:00', '13:01'])
    expect(run.calls.filter((call) => call.startsWith('cn.snapshot'))).toHaveLength(4)
  })

  it('缺分钟：那一分钟没有那一行，不补不插值；收盘后来源里写缺几分钟', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.set(at(`${THU}T09:30:10`))
    await run.tick()
    run.state.fail.add('cn.snapshot')
    run.set(at(`${THU}T09:31:10`))
    await run.tick()
    run.state.fail.clear()
    run.set(at(`${THU}T09:32:10`))
    await run.tick()
    const during = await seriesOf(run)
    expect(during.rows.map((row) => row.clock)).toEqual(['09:30', '09:32'])
    expect(during.source).not.toHaveProperty('incomplete')
    run.set(at(`${THU}T15:06:00`))
    const closed = await seriesOf(run)
    expect(closed.source.incomplete).toContain(`只存了 2 分钟，缺 ${SESSION_MINUTES - 2} 分钟`)
  })

  it('情绪取不到：行照存，涨停那几列是 null、missing 写原因', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.state.fail.add('cn.sentiment')
    run.set(at(`${THU}T09:40:10`))
    await run.tick()
    const [row] = (await seriesOf(run)).rows
    expect(row).toMatchObject({ rising: 2, limitUp: null, emotionScore: null, prevLimitUpCount: 3 })
    expect(row!.missing).toContain('cn.sentiment 上游不通')
  })

  it('快照的行情时间不在当天交易时段内（上游还给着旧数）：不存', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.set(at(`${THU}T09:30:10`))
    run.state.snapshotAt = at(`${THU}T09:25:00`)
    await run.tick()
    run.set(at(`${THU}T09:31:10`))
    run.state.snapshotAt = at(`${WED}T15:00:00`)
    await run.tick()
    await expect(seriesOf(run)).rejects.toThrow(/还没存到第一分钟/)
  })

  it('快照取了十几秒才回来：记的是行情时间那一分钟，不是定时器响的那一分钟；同一分钟取两次留后取的', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.set(at(`${THU}T09:30:50`))
    run.state.snapshotAt = at(`${THU}T09:31:08`)
    await run.tick()
    run.state.snapshotAt = at(`${THU}T09:31:50`)
    run.set(at(`${THU}T09:31:55`))
    await run.tick()
    const table = await seriesOf(run)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:31'])
    expect(table.availableAt).toBe(at(`${THU}T09:31:55`))
  })

  it('休市日与盘前盘后不取', async () => {
    for (const time of ['2026-10-24T10:00:00', `${THU}T08:00:00`, `${THU}T15:01:00`, '2026-10-02T10:00:00']) {
      const run = setup(time)
      await run.tick()
      expect(run.calls, time).toEqual([])
    }
  })

  it('服务一开就在交易时段：打开数据源就存当下这一分钟', async () => {
    const run = setup(`${THU}T10:00:30`)
    await run.tick()
    expect((await seriesOf(run)).rows.map((row) => row.clock)).toEqual(['10:00'])
  })
})

describe('取一天的序列', () => {
  async function twoDays(dataDir?: string) {
    const run = setup(`${WED}T09:29:00`, dataDir)
    for (const [day, clock] of [
      [WED, '14:59'],
      [WED, '15:00'],
      [THU, '09:30'],
    ] as const) {
      run.set(at(`${day}T${clock}:10`))
      await run.tick()
    }
    return run
  }

  it('不写日期：交易日开盘后是今天；盘前、午夜、休市日取最近一个交易日，每行的 date 写明哪天', async () => {
    const run = await twoDays()
    expect((await seriesOf(run)).rows.map((row) => row.date)).toEqual([THU])
    run.set(at(`${THU}T08:00:00`))
    expect((await seriesOf(run)).rows.map((row) => [row.date, row.clock])).toEqual([
      [WED, '14:59'],
      [WED, '15:00'],
    ])
    // 周六取到周五：周五（10-23）一行都没存，写原因，不拿周四顶。
    run.set(at('2026-10-24T11:00:00'))
    await expect(seriesOf(run)).rejects.toThrow('2026-10-23 这一天没有盘中分钟序列')
  })

  it('按日期取往日；没存的日子、不是交易日、还没到的日子都写原因', async () => {
    const run = await twoDays()
    run.set(at('2026-10-26T10:00:00'))
    expect((await seriesOf(run, { date: WED })).rows).toHaveLength(2)
    await expect(seriesOf(run, { date: '2026-10-20' })).rejects.toThrow('没有盘中分钟序列')
    await expect(seriesOf(run, { date: '2026-10-24' })).rejects.toThrow('不是交易日')
    await expect(seriesOf(run, { date: '2026-10-27' })).rejects.toThrow('还没有')
    await expect(seriesOf(run, { date: '10/20' })).rejects.toThrow('参数不对')
  })

  it('存到数据目录：新开一个 store 与数据源读得回', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const first = await twoDays(folder)
    const written = await seriesOf(first, { date: WED })
    const again = setup(`${THU}T16:00:00`, folder)
    expect((await seriesOf(again, { date: WED })).rows).toEqual(written.rows)
  })

  it('能力声明里带上这个数据集（没有时补上，已有的不重复）', () => {
    const upstream = fakeUpstream(manualClock(0).clock)
    const wrapped = withIntradaySeries(upstream.adapter, { store: createIntradayStore({}) })
    expect(wrapped.info().datasets?.map((spec) => spec.id)).toEqual(['cn.intradaySeries'])
    const twice = withIntradaySeries(wrapped, { store: createIntradayStore({}) })
    expect(twice.info().datasets?.map((spec) => spec.id)).toEqual(['cn.intradaySeries'])
  })

  it('别的数据集原样透传', async () => {
    const run = setup(`${THU}T09:29:00`)
    expect((await run.source.query!('cn.limitUp', {}, signal)).dataset).toBe('cn.limitUp')
  })
})

describe('模拟行情', () => {
  it('测试车道那样一分钟一分钟拨时间：跨午休拨完一个上午与下午的头几分钟，序列里每分钟一行、数是模拟的', async () => {
    const time = manualClock(at(`${THU}T09:20:00`))
    const wrapped = withIntradaySeries(simAdapter(), { store: createIntradayStore({}) })
    const source = wrapped.open(time.clock)
    const minutes = ['09:30', '09:31', '09:32', '11:29', '11:30', '12:00', '13:00', '13:01']
    for (const clock of minutes) {
      time.set(at(`${THU}T${clock}:00`))
      await time.tick()
    }
    const table = await source.query!('cn.intradaySeries', {}, signal)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:30', '09:31', '09:32', '11:29', '11:30', '13:00', '13:01'])
    for (const row of table.rows) {
      expect(row.date).toBe(THU)
      expect(Number(row.rising) + Number(row.unchanged) + Number(row.falling)).toBeGreaterThan(0)
      expect(row.limitUp).toBeGreaterThan(0)
      expect(row.missing, String(row.clock)).toBeNull()
    }
    expect(table.source.provider).toBe('local-archive')
    expect(wrapped.info().datasets?.some((spec) => spec.id === 'cn.intradaySeries')).toBe(true)
    // 休市（周六）取到周五：周五这一天模拟行情没拨过，没存，写原因。
    time.set(at('2026-10-24T10:00:00'))
    await expect(source.query!('cn.intradaySeries', {}, signal)).rejects.toThrow('没有盘中分钟序列')
  })
})
