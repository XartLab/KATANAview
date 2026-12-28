// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟序列（#2367）：固定时钟、假上游、模拟行情。不连外网。
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { CN_INTRADAY_SERIES } from '@katanaview/market/wire/cn/intraday-series'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { simAdapter } from '../../dev/sim-source.ts'
import { createScope } from '../../sources.ts'
import { createServiceHistoryCache } from '../../warehouse/service-cache.ts'
import { openWarehouse } from '../../warehouse/warehouse.ts'
import type { WriteLock } from '../../warehouse/write-lock.ts'
import type { SourceAdapter } from '../../sources.ts'
import { createDatasets } from './datasets.ts'
import type { Tencent } from './tencent.ts'
import {
  createIntradayStore,
  IntradayArchiveError,
  intradayRow,
  intradaySeriesSpec,
  SESSION_MINUTES,
  withIntradaySeries,
} from './intraday-series.ts'
import type * as ReplaceFile from './replace-file.ts'
import type * as Fs from 'node:fs'
import type * as FsPromises from 'node:fs/promises'

/** full：写盘一律失败；before / after：替换文件之前、之后先等它；read：下一次读盘读到内容以后先等它（只管一次）。 */
const disk = vi.hoisted(() => ({
  full: false,
  before: undefined as Promise<void> | undefined,
  after: undefined as Promise<void> | undefined,
  read: undefined as Promise<void> | undefined,
  /** 有写停在替换文件之前。 */
  entered: false,
  /** 接下来几次同步改名报 EBUSY（Windows 上目标文件正被别的进程开着）；每报一次叫一下 onBusy。 */
  busy: 0,
  onBusy: () => {},
}))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof Fs>()
  return {
    ...real,
    renameSync: (...args: Parameters<typeof real.renameSync>) => {
      if (disk.busy > 0) {
        disk.busy--
        disk.onBusy()
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
      }
      return real.renameSync(...args)
    },
  }
})
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  return {
    ...real,
    readFile: async (...args: Parameters<typeof real.readFile>) => {
      const gate = disk.read
      disk.read = undefined
      try {
        return await real.readFile(...args)
      } finally {
        await gate
      }
    },
  }
})
vi.mock('./replace-file.ts', async (original) => {
  const real = await original<typeof ReplaceFile>()
  return {
    ...real,
    replaceFile: async (...args: Parameters<typeof real.replaceFile>) => {
      if (disk.full) throw new Error('ENOSPC')
      if (disk.before) disk.entered = true
      await disk.before
      await real.replaceFile(...args)
      await disk.after
    },
  }
})

const at = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
/** 2026-10-22 周四；前一个交易日 10-21 周三；10-24 周六；10-23 周五。 */
const THU = '2026-10-22'
const WED = '2026-10-21'

/** 一个手动放行的停顿点。 */
function gate() {
  let open = () => {}
  const passed = new Promise<void>((resolve) => (open = resolve))
  return { passed, open }
}

/** 测试里直接给定有没有写权限。 */
const lockOf = (held: () => boolean): WriteLock => ({
  held,
  write: async (task) => (held() ? task() : undefined),
})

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
  const state = {
    fail: new Set<string>(),
    snapshotAt: null as number | null,
    /** 快照以外各表的行情时间（不写是「现在」）。 */
    tablesAt: null as number | null,
    /** 某个数据集「取到了、但来源写着不全」：数据集 → 原因（#2374 审查：情绪表在市场维度没取到时就是这样）。 */
    incomplete: new Map<string, string>(),
    /** 换掉快照的行（不写是默认那六只）。 */
    snapshot: null as DatasetRow[] | null,
    /** 换掉情绪表的行（不写是涨停 30、情绪分 61.5 那一行）。 */
    sentiment: null as DatasetRow[] | null,
  }
  const table = (dataset: string, rows: DatasetRow[], asOf = state.tablesAt ?? clock.now()): DatasetTable => ({
    dataset,
    asOf,
    availableAt: clock.now(),
    source: {
      provider: 'fake',
      fallback: false,
      ...(state.incomplete.has(dataset) ? { incomplete: state.incomplete.get(dataset)! } : {}),
    },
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
            state.snapshot ?? [
              stock('A.XSHG', 10, 100, 1e8),
              stock('B.XSHG', 2, 100, 2e8),
              stock('C.XSHE', 0, 100, 3e8),
              stock('D.XSHE', -3, 100, 4e8),
              stock('E.XSHE', 0, 0, 0),
            ],
            state.snapshotAt ?? clock.now(),
          )
        case 'cn.sentiment':
          return table(dataset, state.sentiment ?? [{ limitUp: 30, limitDown: 5, broken: 10, emotionScore: 61.5 }])
        case 'cn.prevLimitUp':
          return table(dataset, [
            { symbol: 'A.XSHG', changePercent: 4, amount: 1e8, prevStreak: 1 },
            { symbol: 'B.XSHG', changePercent: -2, amount: 2e8, prevStreak: 3 },
            { symbol: 'C.XSHE', changePercent: 6, amount: 3e8, prevStreak: 2 },
          ])
        case 'cn.broken':
          return table(dataset, [{ symbol: 'B.XSHG' }, { symbol: 'D.XSHE' }])
        default:
          return table(dataset, [])
      }
    },
  }
  const adapter: SourceAdapter = { info: () => ({ datasets: [] }) as never, open: () => source }
  return { adapter, calls, state }
}

/** 一行列全的存档行（THU 这一天）。 */
const fullRow = (clock: string) =>
  intradayRow({
    date: THU,
    time: at(`${THU}T${clock}:00`),
    snapshot: [stock('A.XSHG', 1, 100, 1e8)],
    sentiment: 'x',
    prevLimitUp: 'x',
    prevBroken: 'x',
  })

/** 直接测存档用的墙钟。可用时间由存档自己盖，所以存一行以前先把它拨到想要的可用时间；别的时候在收盘以后。 */
const EVENING = at(`${THU}T18:00:00`)
let wall = EVENING
const storeOf = (options: Omit<Parameters<typeof createIntradayStore>[0], 'now'>) =>
  createIntradayStore({ ...options, now: () => wall })
const put = (store: ReturnType<typeof createIntradayStore>, entry: { row: DatasetRow; availableAt: number }) => {
  wall = entry.availableAt
  return store.put(THU, entry.row)
}

let folder: string | undefined
afterEach(async () => {
  wall = EVENING
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

function setup(start: string, dataDir?: string) {
  const time = manualClock(at(start))
  const upstream = fakeUpstream(time.clock)
  const store = createIntradayStore({ dataDir, now: time.clock.now })
  const source = withIntradaySeries(upstream.adapter, { store, live: time.clock }).open(time.clock)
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
      missing:
        '全市场快照有 1 只没有涨跌幅，涨平跌家数不含它们; 昨日炸板池 3 只里 1 只没有涨跌幅、1 只没有成交额，均值与合计只算了有数的',
    })
  })

  it('池子缺报：空池、全部缺报、部分缺报写得不一样', () => {
    const pool = (snapshot: DatasetRow[], symbols: string[]) =>
      intradayRow({ ...base, snapshot, prevLimitUp: [], prevBroken: new Set(symbols) })
    const quoted = [stock('A.XSHG', 2, 100, 100)]
    const unreported = { symbol: 'B.XSHE', changePercent: null, volume: null, amount: null }

    const empty = pool(quoted, [])
    expect(empty).toMatchObject({ prevBrokenCount: 0, prevBrokenChange: null, prevBrokenAmount: null, missing: null })

    const none = pool([...quoted, unreported], ['B.XSHE'])
    expect(none).toMatchObject({ prevBrokenCount: null, prevBrokenChange: null, prevBrokenAmount: null })
    expect(none.missing).toContain('昨日炸板池 1 只里 1 只没有涨跌幅、1 只没有成交额')

    const some = pool([...quoted, unreported], ['A.XSHG', 'B.XSHE'])
    expect(some).toMatchObject({ prevBrokenCount: 1, prevBrokenChange: 2, prevBrokenAmount: 100 })
    expect(some.missing).toContain('昨日炸板池 2 只里 1 只没有涨跌幅、1 只没有成交额')
  })

  it('昨日涨停、连板与情绪表缺数也写明，不当成 0', () => {
    const row = intradayRow({
      ...base,
      sentiment: { limitUp: 1, limitDown: null, broken: 0, emotionScore: 50 },
      prevLimitUp: [
        { symbol: 'A.XSHG', changePercent: 4, amount: null, prevStreak: null },
        { symbol: 'B.XSHG', changePercent: null, amount: 2e8, prevStreak: 1 },
      ],
    })
    expect(row).toMatchObject({
      prevLimitUpCount: 1,
      prevLimitUpChange: 4,
      prevLimitUpAmount: 2e8,
      prevStreakCount: null,
      prevStreakAmount: null,
    })
    expect(row.missing).toContain('市场情绪表里 limitDown 是空的')
    expect(row.missing).toContain('昨日涨停 2 只里 1 只没有涨跌幅、1 只没有成交额')
    expect(row.missing).toContain('昨日涨停里 1 只没有昨日连板数')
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
    expect(row.missing).toBe(
      '全市场快照有 1 只没有涨跌幅，涨平跌家数不含它们; 市场情绪没取到：上游不通; 昨日炸板池没取到：存档读不出来',
    )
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
  it('写进数据目录的文件，换一个 store 读回来逐字段相同；同一分钟先存的留着', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const first = storeOf({ dataDir: folder })
    const later = { ...fullRow('09:31'), rising: 5 }
    const stamp = (clock: string) => at(`${THU}T${clock}`)
    await put(first, { row: fullRow('09:32'), availableAt: stamp('09:32:02') })
    expect(await put(first, { row: fullRow('09:31'), availableAt: stamp('09:32:04') })).toBe(true)
    expect(await put(first, { row: later, availableAt: stamp('09:32:06') })).toBe(false)
    const second = storeOf({ dataDir: folder })
    const back = await second.get(THU)
    expect(back).toEqual([
      { row: fullRow('09:31'), availableAt: stamp('09:32:04') },
      { row: fullRow('09:32'), availableAt: stamp('09:32:02') },
    ])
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

  it('快照取了十几秒才回来：记的是行情时间那一分钟，不是定时器响的那一分钟；同一分钟只存一行，先存的留着', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.set(at(`${THU}T09:30:50`))
    run.state.snapshotAt = at(`${THU}T09:31:08`)
    run.state.tablesAt = at(`${THU}T09:31:02`)
    await run.tick()
    // 同一分钟（09:31）再响：这一分钟已经有行了，不再取、不覆盖。
    const before = run.calls.length
    run.state.snapshotAt = at(`${THU}T09:31:50`)
    run.set(at(`${THU}T09:31:55`))
    await run.tick()
    const table = await seriesOf(run)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:31'])
    // 行情时间比本机钟快：存下时刻不早于那一分钟。
    expect(table.availableAt).toBe(at(`${THU}T09:31:00`))
    expect(run.calls).toHaveLength(before)
  })

  it('快照落到下一分钟、别的表还是上一分钟的：不存，等新表；那几分钟对不上就留空', async () => {
    const run = setup(`${THU}T09:29:00`)
    // 情绪与昨日涨停 09:30:50 返回，快照的行情时间已经是 09:31:08。
    run.set(at(`${THU}T09:30:50`))
    run.state.snapshotAt = at(`${THU}T09:31:08`)
    await run.tick()
    await expect(seriesOf(run)).rejects.toThrow(/还没存到第一分钟/)
    // 新表拿到了才存。
    run.set(at(`${THU}T09:31:09`))
    await run.tick()
    expect((await seriesOf(run)).rows.map((row) => row.clock)).toEqual(['09:31'])
    // 反过来：别的表比快照新一分钟，也不是同一分钟。
    run.set(at(`${THU}T09:32:01`))
    run.state.snapshotAt = at(`${THU}T09:32:00`)
    run.state.tablesAt = at(`${THU}T09:33:00`)
    await run.tick()
    expect((await seriesOf(run)).rows.map((row) => row.clock)).toEqual(['09:31'])
  })

  it('服务在同一分钟里重开：先存的那一行留着', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const first = setup(`${THU}T09:29:00`, folder)
    first.state.sentiment = [{ limitUp: 7 }]
    first.set(at(`${THU}T09:30:05`))
    await first.tick()
    const second = setup(`${THU}T09:29:00`, folder)
    second.state.sentiment = [{ limitUp: 9 }]
    second.set(at(`${THU}T09:30:20`))
    await second.tick()
    const table = await seriesOf(second)
    expect(table.rows.map((row) => row.limitUp)).toEqual([7])
    expect(table.availableAt).toBe(at(`${THU}T09:30:05`))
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

describe('存档读不出来（#2374 审查）', () => {
  const dir = async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    await mkdir(join(folder, 'ashare', 'intraday-series'), { recursive: true })
    return join(folder, 'ashare', 'intraday-series', `${THU}.json`)
  }
  const goodRow = (clock: string) => ({
    row: fullRow(clock),
    availableAt: at(`${THU}T${clock}:05`),
  })

  it('形状像行、内容不对的坏行和重复的分钟：读不出来，原文件不动，不盖掉正常的行', async () => {
    const file = await dir()
    const good = goodRow('09:30')
    const bad: Record<string, DatasetRow> = {
      '只有 time 和一个错类型的列': { time: good.row.time!, rising: 'bad' },
      错类型的列: { ...good.row, rising: 'bad' },
      日期对不上文件: { ...good.row, date: WED },
      钟点对不上时间: { ...good.row, clock: '09:31' },
      时间不是整分钟: { ...good.row, time: Number(good.row.time) + 1 },
      时间是别的日子: { ...good.row, time: at(`${WED}T09:30:00`) },
      重复的分钟: good.row,
    }
    for (const [name, row] of Object.entries(bad)) {
      const text = JSON.stringify({ rows: [good, { row, availableAt: good.availableAt }] })
      await writeFile(file, text)
      const store = storeOf({ dataDir: folder })
      await expect(put(store, goodRow('09:31')), name).rejects.toBeInstanceOf(IntradayArchiveError)
      await expect(store.get(THU), name).rejects.toBeInstanceOf(IntradayArchiveError)
      expect(await readFile(file, 'utf8'), name).toBe(text)
    }
  })

  it('两个进程同一个数据目录：没有写权限的不采样、不留行，只看得到写盘方存下的', async () => {
    const file = await dir()
    const writer = storeOf({ dataDir: folder, writer: lockOf(() => true) })
    const reader = storeOf({ dataDir: folder, writer: lockOf(() => false) })
    await put(writer, goodRow('09:30'))
    expect(await put(reader, goodRow('09:31'))).toBe(false)
    expect(await reader.get(THU)).toEqual([goodRow('09:30')])
    expect(JSON.parse(await readFile(file, 'utf8')).rows).toHaveLength(1)

    const time = manualClock(at(`${THU}T09:31:05`))
    const upstream = fakeUpstream(time.clock)
    const source = withIntradaySeries(upstream.adapter, { store: reader, live: time.clock }).open(time.clock)
    await time.tick()
    expect(upstream.calls).toEqual([])
    const table = await source.query!(CN_INTRADAY_SERIES.id, {}, signal)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:30'])
  })

  it('真实的仓库接锁：别的进程占着时不取数，接过写锁后下一分钟开始存，关掉（放锁）后停', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const holder = await openWarehouse({ dir: join(folder, 'warehouse') })
    const history = createServiceHistoryCache(folder, undefined, { backfill: false, takeOverMs: 10 })
    try {
      expect(history.writeLock.held()).toBe(false)
      await history.warehouse
      const time = manualClock(at(`${THU}T09:30:05`))
      const upstream = fakeUpstream(time.clock)
      const store = createIntradayStore({ dataDir: folder, writer: history.writeLock, now: time.clock.now })
      withIntradaySeries(upstream.adapter, { store, live: time.clock }).open(time.clock)
      const clocks = async () => (await store.get(THU)).map((entry) => entry.row.clock)
      await time.tick()
      expect(history.writeLock.held()).toBe(false)
      expect(upstream.calls).toEqual([])

      await holder.close()
      await expect.poll(() => history.writeLock.held()).toBe(true)
      time.set(at(`${THU}T09:31:05`))
      await time.tick()
      expect(await clocks()).toEqual(['09:31'])

      await history.close()
      const calls = upstream.calls.length
      time.set(at(`${THU}T09:32:05`))
      await time.tick()
      expect(upstream.calls).toHaveLength(calls)
      expect(await clocks()).toEqual(['09:31'])
    } finally {
      await holder.close()
      await history.close()
    }
  })

  it('写到一半关闭：写完以前锁不放，接手方之后存的与关闭方在途的两行都在；重开照旧、先存的留着', async () => {
    const file = await dir()
    const options = { backfill: false, takeOverMs: 10 }
    const a = createServiceHistoryCache(folder, undefined, options)
    await a.warehouse
    const b = createServiceHistoryCache(folder, undefined, options)
    await b.warehouse
    const writer = storeOf({ dataDir: folder, writer: a.writeLock })
    const other = storeOf({ dataDir: folder, writer: b.writeLock })
    const clocks = async (store: typeof writer) => (await store.get(THU)).map((entry) => entry.row.clock)
    const rename = gate()
    try {
      expect(await put(writer, goodRow('09:30'))).toBe(true)
      // A 的改名卡住（Windows 上 EBUSY 重试就是这样拖着），这时关它。
      disk.before = rename.passed
      const inFlight = put(writer, goodRow('09:31'))
      await vi.waitFor(() => expect(disk.entered).toBe(true))
      const queued = put(writer, goodRow('09:33'))
      let closed = false
      const closing = a.close().then(() => (closed = true))
      // 过了好几个接锁周期，B 还是拿不到。
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(closed).toBe(false)
      expect(b.writeLock.held()).toBe(false)
      expect(await put(other, goodRow('09:32'))).toBe(false)

      rename.open()
      disk.before = undefined
      expect(await inFlight).toBe(true)
      // 排在后面、关闭以后才轮到的写不再做。
      expect(await queued).toBe(false)
      await closing
      await expect.poll(() => b.writeLock.held()).toBe(true)
      expect(await put(other, goodRow('09:32'))).toBe(true)
      expect(await clocks(other)).toEqual(['09:30', '09:31', '09:32'])
      expect(JSON.parse(await readFile(file, 'utf8')).rows).toHaveLength(3)
      await b.close()

      const again = createServiceHistoryCache(folder, undefined, options)
      await again.warehouse
      const reopened = storeOf({ dataDir: folder, writer: again.writeLock })
      expect(await put(reopened, { ...goodRow('09:31'), availableAt: at(`${THU}T09:34:00`) })).toBe(false)
      expect(await clocks(reopened)).toEqual(['09:30', '09:31', '09:32'])
      await again.close()
    } finally {
      rename.open()
      disk.before = undefined
      await a.close()
      await b.close()
    }
  })

  it('持锁进程异常退出（锁文件留着）：等着的那个接过去，原来的行在上面接着存，写一半的临时文件不影响', async () => {
    const file = await dir()
    const lockFile = join(folder!, 'warehouse', '.lock')
    const options = { backfill: false, takeOverMs: 10 }
    const holder = createServiceHistoryCache(folder, undefined, options)
    await holder.warehouse
    const waiting = createServiceHistoryCache(folder, undefined, options)
    await waiting.warehouse
    try {
      await put(storeOf({ dataDir: folder, writer: holder.writeLock }), goodRow('09:30'))
      await writeFile(`${file}.999.dead.tmp`, '{"rows": [')
      expect(waiting.writeLock.held()).toBe(false)
      // 持锁的进程没放锁就没了：锁文件里是一个已经退出的进程号。
      const dead = spawnSync(process.execPath, ['-e', '']).pid
      await writeFile(lockFile, JSON.stringify({ pid: dead, host: hostname(), startedAt: 0 }))
      await expect.poll(() => waiting.writeLock.held()).toBe(true)
      const store = storeOf({ dataDir: folder, writer: waiting.writeLock })
      expect(await put(store, goodRow('09:31'))).toBe(true)
      expect((await store.get(THU)).map((entry) => entry.row.clock)).toEqual(['09:30', '09:31'])
    } finally {
      await waiting.close()
      await holder.close()
    }
  })

  it('仓库目录建不了，锁也就拿不到：不算有写权限，分钟存档不写', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    await writeFile(join(folder, 'warehouse'), '占着目录名的文件')
    const history = createServiceHistoryCache(folder, undefined, { backfill: false })
    try {
      expect(await history.warehouse).toBeNull()
      expect(history.writeLock.held()).toBe(false)
      const store = storeOf({ dataDir: folder, writer: history.writeLock })
      expect(await put(store, goodRow('09:30'))).toBe(false)
      expect(await store.get(THU)).toEqual([])
    } finally {
      await history.close()
    }
  })

  it('写权限中途拿到、又失去：按每分钟当时的判断采样，没存的分钟不补', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const time = manualClock(at(`${THU}T09:30:05`))
    const upstream = fakeUpstream(time.clock)
    let allowed = false
    const store = createIntradayStore({
      dataDir: folder,
      now: time.clock.now,
      writer: lockOf(() => allowed),
    })
    const source = withIntradaySeries(upstream.adapter, { store, live: time.clock }).open(time.clock)
    for (const [clock, writes] of [
      ['09:30', false],
      ['09:31', true],
      ['09:32', false],
      ['09:33', true],
    ] as const) {
      allowed = writes
      time.set(at(`${THU}T${clock}:05`))
      await time.tick()
    }
    const table = await source.query!(CN_INTRADAY_SERIES.id, {}, signal)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:31', '09:33'])
  })

  it('写过之后文件坏了：下一次存报错，不拿内存里的旧内容盖掉它', async () => {
    const file = await dir()
    const store = storeOf({ dataDir: folder })
    await put(store, goodRow('09:30'))
    await writeFile(file, '{"rows": [')
    await expect(put(store, goodRow('09:31'))).rejects.toBeInstanceOf(IntradayArchiveError)
    expect(await readFile(file, 'utf8')).toBe('{"rows": [')
  })

  it('存下时刻跟行自相矛盾（早于那一分钟、不在当天、晚于现在）：按坏档处理，原文件不动', async () => {
    const file = await dir()
    const { row } = goodRow('11:00')
    const bad = {
      早于那一分钟: at(`${THU}T10:00:00`),
      不在当天: at('2026-10-23T11:00:05'),
      晚于现在: at(`${THU}T11:30:00`),
    }
    for (const [name, availableAt] of Object.entries(bad)) {
      const text = JSON.stringify({ rows: [{ row, availableAt }] })
      await writeFile(file, text)
      const store = createIntradayStore({ dataDir: folder, now: () => at(`${THU}T11:05:00`) })
      await expect(store.get(THU), name).rejects.toBeInstanceOf(IntradayArchiveError)
      await expect(put(store, goodRow('11:01')), name).rejects.toBeInstanceOf(IntradayArchiveError)
      expect(await readFile(file, 'utf8'), name).toBe(text)
    }
  })

  // 这一行的时间合不合理（11:00 那一行，墙钟 11:05:00）。
  const NOW = '11:05:00'
  it.each([
    ['可用时间早于那一分钟 1 毫秒', `${THU}T10:59:59.999`, NOW, false],
    ['恰好等于那一分钟', `${THU}T11:00:00`, NOW, true],
    ['恰好晚于现在一分钟', `${THU}T11:06:00`, NOW, true],
    ['晚于现在一分钟多 1 毫秒', `${THU}T11:06:00.001`, NOW, false],
    ['当天最后 1 毫秒', `${THU}T23:59:59.999`, '23:59:30', true],
    ['过了零点、不在同一天', '2026-10-23T00:00:00', '23:59:30', false],
    ['行的分钟比现在晚一分钟以上', `${THU}T11:00:00`, '10:58:59.999', false],
    ['行的分钟恰好比现在晚一分钟', `${THU}T11:00:00`, '10:59:00', true],
  ])('读档时%s', async (_name, stamp, clock, fine) => {
    const file = await dir()
    const entry = { row: goodRow('11:00').row, availableAt: at(stamp) }
    await writeFile(file, JSON.stringify({ rows: [entry] }))
    wall = at(`${THU}T${clock}`)
    const got = storeOf({ dataDir: folder }).get(THU)
    if (fine) expect(await got).toEqual([entry])
    else await expect(got).rejects.toBeInstanceOf(IntradayArchiveError)
  })

  it.each([
    ['现在', `${THU}T11:05:00`, `${THU}T11:05:00`],
    ['行情钟快不到一分钟：那一分钟', `${THU}T10:59:00`, `${THU}T11:00:00`],
    ['当天最后 1 毫秒', `${THU}T23:59:59.999`, `${THU}T23:59:59.999`],
    ['行情钟快一分钟以上：不写', `${THU}T10:58:59.999`, null],
    ['过了零点：不写', '2026-10-23T00:00:00', null],
  ])('写档时盖的可用时间是%s；写进去的一定读得回来', async (_name, clock, stamp) => {
    const file = await dir()
    const store = storeOf({ dataDir: folder })
    const { row } = goodRow('11:00')
    wall = at(clock)
    if (stamp) {
      expect(await store.put(THU, row)).toBe(true)
      expect(await store.get(THU)).toEqual([{ row, availableAt: at(stamp) }])
      return
    }
    await expect(store.put(THU, row)).rejects.toThrow(/时间/)
    await expect(readFile(file, 'utf8')).rejects.toThrow(/ENOENT/)
  })

  it('行情钟领先本机一分钟以上：这一分钟不存、写日志，旧行照样查得到，下一分钟照常存', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const time = manualClock(at(`${THU}T09:59:05`))
    const upstream = fakeUpstream(time.clock)
    const logs: string[] = []
    const source = withIntradaySeries(upstream.adapter, {
      store: createIntradayStore({ dataDir: folder, now: time.clock.now }),
      live: time.clock,
      log: (message) => logs.push(message),
    }).open(time.clock)
    const clocks = async () => (await source.query!(CN_INTRADAY_SERIES.id, {}, signal)).rows.map((row) => row.clock)
    await time.tick()
    expect(await clocks()).toEqual(['09:59'])

    // 快照快了三分钟，别的当日表取不到（不参与对分钟）。
    upstream.state.snapshotAt = at(`${THU}T10:03:08`)
    upstream.state.fail = new Set(['cn.sentiment', 'cn.prevLimitUp'])
    time.set(at(`${THU}T10:00:05`))
    await time.tick()
    expect(await clocks()).toEqual(['09:59'])
    expect(logs.join('\n')).toContain('比本机钟快')

    upstream.state.snapshotAt = null
    upstream.state.fail.clear()
    time.set(at(`${THU}T10:01:05`))
    await time.tick()
    expect(await clocks()).toEqual(['09:59', '10:01'])
  })

  it('性质：两个实例任意交错（含写到一半时查询），同一个回放时刻问几次都一样，看到过的行之后不消失、不变值', async () => {
    const start = at(`${THU}T09:30:00`)
    for (let seed = 1; seed <= 40; seed++) {
      let state = seed
      /** 固定种子的伪随机（Park–Miller），失败可以照种子重放。 */
      const pick = (n: number) => (state = (state * 48271) % 2147483647) % n
      folder = await mkdtemp(join(tmpdir(), 'intraday-'))
      let now = start
      let writerIndex = 0
      const live = manualClock(start).clock
      const instances = [0, 1].map((index) => {
        const store = createIntradayStore({
          dataDir: folder,
          writer: lockOf(() => writerIndex === index),
          now: () => now,
        })
        return { store, series: withIntradaySeries(fakeUpstream(live).adapter, { store, live }) }
      })
      /** 每个值是什么时候采样的：可用时间不会更早。 */
      const sampledAt = new Map<unknown, number>()
      const seen: { time: number; row: DatasetRow }[] = []
      const answers: { time: number; rows: DatasetRow[] }[] = []
      let value = 0
      let where = ''
      const look = async () => {
        // 时间一直在走：查的时候、停着的时候都在走，回放时刻早于现在。一半的查询把以前问过的时刻再问一次。
        now += 1 + pick(2000)
        const again = answers.length > 0 && pick(2) === 0 ? answers[pick(answers.length)] : undefined
        const time = again?.time ?? start + pick(now - start)
        const earlier = seen.filter((before) => before.time <= time)
        const source = instances[pick(2)]!.series.open({ now: () => time, every: () => () => {} })
        const rows = await source.query!(CN_INTRADAY_SERIES.id, {}, signal).then(
          (table) => table.rows,
          (error: unknown) => {
            if (!String(error).includes('还没存到第一分钟')) throw error
            return []
          },
        )
        if (again) expect(rows, where).toEqual(again.rows)
        else answers.push({ time, rows })
        for (const row of rows) expect(sampledAt.get(row.limitUp), where).toBeLessThanOrEqual(time)
        for (const before of earlier) expect(rows, where).toContainEqual(before.row)
        seen.push(...rows.map((row) => ({ time, row })))
      }
      for (let step = 0; step < 20; step++) {
        where = `种子 ${seed} 第 ${step} 步`
        now += pick(20_000)
        // 写权限偶尔换手（只在两次写之间：同一时刻只有一个进程拿着）。
        if (pick(5) === 0) writerIndex = 1 - writerIndex
        const minute = start + pick(Math.min(4, Math.floor((now - start) / 60_000) + 1)) * 60_000
        const row = {
          ...fullRow('09:30'),
          time: minute,
          clock: `09:${30 + (minute - start) / 60_000}`,
          limitUp: ++value,
        }
        // 两个实例都来写，没有写权限的那个先开始。停顿点：它（旧设计里）读到的旧档迟迟不返回、替换文件之前、之后；停着的时候查询。
        const read = gate()
        const before = gate()
        const after = gate()
        disk.read = read.passed
        disk.before = before.passed
        disk.after = after.passed
        const writes = [1 - writerIndex, writerIndex].map((index) =>
          instances[index]!.store.put(THU, { ...row, limitUp: value + index / 10 }),
        )
        sampledAt.set(value, now).set(value + 0.1, now)
        // 不用 vi.waitFor：它每 50 毫秒看一次，800 步光等就要 40 秒，机器一忙就超时。
        while (disk.read) await new Promise((resolve) => setImmediate(resolve))
        for (let times = pick(3); times > 0; times--) await look()
        before.open()
        for (let times = pick(3); times > 0; times--) await look()
        read.open()
        for (let times = pick(3); times > 0; times--) await look()
        after.open()
        await Promise.all(writes)
        await look()
      }
      await rm(folder, { recursive: true, force: true })
    }
  }, 60_000)

  it('写盘失败：内存里不当它存过，跟重启后从磁盘读到的一样', async () => {
    await dir()
    const store = storeOf({ dataDir: folder })
    await put(store, goodRow('09:30'))
    await put(store, goodRow('09:31'))
    disk.full = true
    await expect(put(store, goodRow('09:32'))).rejects.toThrow(/ENOSPC/)
    disk.full = false
    const reopened = await storeOf({ dataDir: folder }).get(THU)
    expect(reopened).toHaveLength(2)
    expect(await store.get(THU)).toEqual(reopened)
  })

  it('只有文件不存在当那天还没有；坏文件与读不出来的都抛 IntradayArchiveError，原文件一个字不动', async () => {
    const file = await dir()
    const store = storeOf({ dataDir: folder })
    expect(await store.get(THU)).toEqual([])
    for (const text of ['{"rows": [', '{"rows": {}}', '{"rows": [{"row": {"time": "x"}}]}', 'null']) {
      await writeFile(file, text)
      await expect(store.get(THU), text).rejects.toBeInstanceOf(IntradayArchiveError)
      await expect(put(store, goodRow('10:00')), text).rejects.toBeInstanceOf(IntradayArchiveError)
      expect(await readFile(file, 'utf8')).toBe(text)
    }
  })

  it('读错不是「没有」：路径是个目录（EISDIR）也抛，不当成空档', async () => {
    const file = await dir()
    await mkdir(file)
    const store = storeOf({ dataDir: folder })
    await expect(store.get(THU)).rejects.toThrow(/读不出来.*原文件没动/)
    await expect(put(store, goodRow('10:00'))).rejects.toBeInstanceOf(IntradayArchiveError)
  })

  it('读失败后继续采样，不覆盖原存档：下一分钟照常再试，文件恢复可读以后在原来的行上接着存', async () => {
    const file = await dir()
    const first = storeOf({ dataDir: folder })
    await put(first, goodRow('09:30'))
    await put(first, goodRow('09:31'))
    const original = await readFile(file, 'utf8')
    // 服务重启：新的 store 第一次读这一天的时候文件读不出来（这里用坏内容代替一次读错）。
    await writeFile(file, '{"rows": [')
    const time = manualClock(at(`${THU}T09:32:10`))
    const upstream = fakeUpstream(time.clock)
    const logs: string[] = []
    const source = withIntradaySeries(upstream.adapter, {
      store: createIntradayStore({ dataDir: folder, now: time.clock.now }),
      live: time.clock,
      log: (message) => logs.push(message),
    }).open(time.clock)
    await time.tick()
    expect(logs.some((line) => line.includes('09:32') && line.includes('没存上'))).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('{"rows": [')
    // 查询也说读不出来，不说「那天没有」。
    await expect(source.query!(CN_INTRADAY_SERIES.id, {}, signal)).rejects.toThrow(/读不出来/)
    // 下一分钟还在试（不是永远放弃）；文件恢复以后，存在原来的两行上接着加。
    await writeFile(file, original)
    time.set(at(`${THU}T09:33:10`))
    await time.tick()
    const table = await source.query!(CN_INTRADAY_SERIES.id, {}, signal)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:30', '09:31', '09:33'])
    expect(JSON.parse(await readFile(file, 'utf8')).rows).toHaveLength(3)
  })
})

describe('取到了但来源写着不全（#2374 审查）', () => {
  it('情绪表成功返回、但来源写着市场维度没取到、情绪分是空：行里 emotionScore 是 null，missing 写那句原因', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.state.incomplete.set('cn.sentiment', '全市场行情还没取到，情绪分只有投机一维')
    run.set(at(`${THU}T09:40:10`))
    await run.tick()
    const [row] = (await seriesOf(run)).rows
    expect(row).toMatchObject({ limitUp: 30, emotionScore: 61.5 })
    expect(String(row!.missing)).toContain(
      '市场情绪（涨停、跌停、炸板、情绪分）不全：全市场行情还没取到，情绪分只有投机一维',
    )
  })

  it('情绪分真是空的（来源写了原因）：emotionScore 是 null，原因不丢', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.state.incomplete.set('cn.sentiment', '全市场行情还没取到')
    run.state.sentiment = [{ limitUp: 30, limitDown: 5, broken: 10, emotionScore: null }]
    run.set(at(`${THU}T09:40:10`))
    await run.tick()
    const [row] = (await seriesOf(run)).rows
    expect(row).toMatchObject({ limitUp: 30, emotionScore: null })
    expect(row!.missing).toBe(
      '市场情绪表里 emotionScore 是空的; 市场情绪（涨停、跌停、炸板、情绪分）不全：全市场行情还没取到',
    )
  })

  it('昨日涨停、快照、昨日炸板池写了「不全」也都进 missing；炸板池不全就不记住，下一分钟重读', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.state.incomplete.set('cn.prevLimitUp', 'P')
    run.state.incomplete.set('cn.snapshot', 'S')
    run.state.incomplete.set('cn.broken', 'B')
    run.set(at(`${THU}T09:30:10`))
    await run.tick()
    run.set(at(`${THU}T09:31:10`))
    await run.tick()
    const rows = (await seriesOf(run)).rows
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(String(row.missing)).toContain('昨日涨停今日表现不全：P')
      expect(String(row.missing)).toContain('全市场快照不全：S')
      expect(String(row.missing)).toContain('昨日炸板池不全：B')
    }
    expect(run.calls.filter((call) => call.startsWith('cn.broken'))).toHaveLength(2)
  })

  it('来源没写不全：missing 还是 null', async () => {
    const run = setup(`${THU}T09:29:00`)
    run.set(at(`${THU}T09:30:10`))
    await run.tick()
    expect((await seriesOf(run)).rows[0]!.missing).toBeNull()
  })
})

describe('快照没有实际行情不存（#2374 审查）', () => {
  /** 真的 createDatasets：腾讯批量查询成功、返回空映射。表头 asOf 是抓取时刻（datasets.ts），股票行里的行情值全是 null。 */
  function emptyQuoteSnapshot(now: () => number) {
    const row = (code: string, venue: 'XSHG' | 'XSHE') => ({
      venue,
      code,
      name: code,
      prevClose: 10,
      open: 10,
      high: 10,
      low: 10,
      close: 10,
      volume: 1,
      amount: 1,
    })
    const tencent = { quotes: async () => new Map() } as unknown as Tencent
    return createDatasets({
      tencent,
      latestPackage: async () => ({ date: WED, rows: [row('600519', 'XSHG'), row('000001', 'XSHE')] }),
      now,
    })
  }

  it('前提：腾讯返回空映射时，真快照的 asOf 是抓取时刻，行里的行情值全是 null', async () => {
    const time = manualClock(at(`${THU}T10:00:20`))
    const table = await emptyQuoteSnapshot(time.clock.now).query('cn.snapshot', {})
    expect(table.asOf).toBe(at(`${THU}T10:00:20`))
    expect(table.rows).toHaveLength(2)
    expect(table.rows.every((row) => row.changePercent === null && row.last === null)).toBe(true)
  })

  it('交易时段里空报价的一分钟不落盘：序列里没有那一行，收盘后缺的分钟数照实算（不少算一个）', async () => {
    const time = manualClock(at(`${THU}T09:29:00`))
    const upstream = fakeUpstream(time.clock)
    const empty = emptyQuoteSnapshot(time.clock.now)
    const mode = { empty: false }
    const mixed: SourceAdapter = {
      ...upstream.adapter,
      open: (clock) => {
        const base = upstream.adapter.open(clock)
        return {
          ...base,
          query: async (dataset, params, signal) =>
            dataset === 'cn.snapshot' && mode.empty
              ? empty.query(dataset, params)
              : base.query!(dataset, params, signal),
        }
      },
    }
    const source = withIntradaySeries(mixed, {
      store: createIntradayStore({ now: time.clock.now }),
      live: time.clock,
    }).open(time.clock)
    // 09:30 正常；09:31 腾讯返回空映射；09:32 正常。
    for (const [clock, emptyNow] of [
      ['09:30', false],
      ['09:31', true],
      ['09:32', false],
    ] as const) {
      mode.empty = emptyNow
      time.set(at(`${THU}T${clock}:10`))
      await time.tick()
    }
    time.set(at(`${THU}T15:06:00`))
    const table = await source.query!(CN_INTRADAY_SERIES.id, {}, signal)
    expect(table.rows.map((row) => row.clock)).toEqual(['09:30', '09:32'])
    expect(table.source.incomplete).toContain(`只存了 2 分钟，缺 ${SESSION_MINUTES - 2} 分钟`)
  })

  it('行情时间有效、但一只票的报价都没有的快照：不存，原因写在日志里', async () => {
    const logs: string[] = []
    const time = manualClock(at(`${THU}T09:30:10`))
    const upstream = fakeUpstream(time.clock)
    const blank = (symbol: string): DatasetRow => ({ symbol, changePercent: null, volume: null, amount: null })
    upstream.state.snapshot = [blank('A.XSHG'), blank('B.XSHE')]
    const source = withIntradaySeries(upstream.adapter, {
      store: createIntradayStore({ now: time.clock.now }),
      live: time.clock,
      log: (message) => logs.push(message),
    }).open(time.clock)
    await time.tick()
    await expect(source.query!(CN_INTRADAY_SERIES.id, {}, signal)).rejects.toThrow(/还没存到第一分钟/)
    expect(logs.join('\n')).toContain('没有一只票有报价')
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
    const wrapped = withIntradaySeries(upstream.adapter, { store: createIntradayStore({}), live: manualClock(0).clock })
    expect(wrapped.info().datasets?.map((spec) => spec.id)).toEqual(['cn.intradaySeries'])
    const twice = withIntradaySeries(wrapped, { store: createIntradayStore({}), live: manualClock(0).clock })
    expect(twice.info().datasets?.map((spec) => spec.id)).toEqual(['cn.intradaySeries'])
  })

  it('别的数据集原样透传', async () => {
    const run = setup(`${THU}T09:29:00`)
    expect((await run.source.query!('cn.limitUp', {}, signal)).dataset).toBe('cn.limitUp')
  })
})

describe('回放只读、只看那一刻已经可用的行（#2374 复审，0030）', () => {
  it('主钟的数据源采样写档；同一个范围里回放钟打开的不取数、不写档，看不到后来的行', async () => {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const main = manualClock(at(`${THU}T09:29:00`))
    const replay = manualClock(at(`${THU}T09:29:00`))
    const store = createIntradayStore({ dataDir: folder, now: main.clock.now })
    const scope = createScope([withIntradaySeries(simAdapter(), { store, live: main.clock })], main.clock)
    const rows = async (clock: ServiceClock) => {
      const table = await scope.resolve('sim', clock)!.query!(CN_INTRADAY_SERIES.id, {}, signal)
      return { clocks: table.rows.map((row) => row.clock), availableAt: table.availableAt }
    }
    scope.resolve('sim', main.clock)
    for (const clock of ['10:00', '10:01']) {
      main.set(at(`${THU}T${clock}:05`))
      await main.tick()
    }
    const file = join(folder, 'ashare', 'intraday-series', `${THU}.json`)
    const before = await readFile(file, 'utf8')

    replay.set(at(`${THU}T10:00:05`))
    expect(await rows(replay.clock)).toEqual({ clocks: ['10:00'], availableAt: at(`${THU}T10:00:05`) })
    // 回放走到没存过行的时刻也不补采。
    replay.set(at(`${THU}T10:02:05`))
    await replay.tick()
    expect(await rows(replay.clock)).toEqual({ clocks: ['10:00', '10:01'], availableAt: at(`${THU}T10:01:05`) })
    replay.set(at(`${THU}T10:00:04`))
    await expect(rows(replay.clock)).rejects.toThrow(/还没存到第一分钟/)

    expect(await rows(main.clock)).toEqual({ clocks: ['10:00', '10:01'], availableAt: at(`${THU}T10:01:05`) })
    expect(await readFile(file, 'utf8')).toBe(before)
  })

  /** 09:30 已经存好、09:31 那一行 09:31:05 采样后停在写盘的某一步：返回回放钟查到的钟点、放行、等写完。 */
  async function delayedWrite(where: '排队等写' | '替换文件之前' | '改名被占用') {
    folder = await mkdtemp(join(tmpdir(), 'intraday-'))
    const main = manualClock(at(`${THU}T09:30:05`))
    const queue = gate()
    const paused = gate()
    let queued = false
    const store = createIntradayStore({
      dataDir: folder,
      now: main.clock.now,
      writer: {
        held: () => true,
        write: async (task) => {
          if (queued) {
            paused.open()
            await queue.passed
          }
          return task()
        },
      },
    })
    const adapter = withIntradaySeries(fakeUpstream(main.clock).adapter, { store, live: main.clock })
    const source = adapter.open(main.clock)
    await main.tick()
    main.set(at(`${THU}T09:31:05`))
    if (where === '排队等写') queued = true
    if (where === '替换文件之前') disk.before = queue.passed
    if (where === '改名被占用') Object.assign(disk, { busy: 1, onBusy: paused.open })
    const written = main.tick()
    if (where === '替换文件之前') await vi.waitFor(() => expect(disk.entered).toBe(true))
    else await paused.passed
    const ask = async (clock: ServiceClock) => {
      const table = await (clock === main.clock ? source : adapter.open(clock)).query!(
        CN_INTRADAY_SERIES.id,
        {},
        signal,
      )
      return { clocks: table.rows.map((row) => row.clock), availableAt: table.availableAt }
    }
    return {
      main,
      ask,
      replayAt: (text: string) => ask(manualClock(at(`${THU}T${text}`)).clock),
      finish: async () => {
        queue.open()
        await written
      },
    }
  }
  afterEach(() => void Object.assign(disk, { before: undefined, entered: false, busy: 0, onBusy: () => {} }))

  it.each(['排队等写', '替换文件之前', '改名被占用'] as const)(
    '写盘拖着（%s）：同一个回放时刻，写进去以前和以后查到的一样；可用时间是读得到的那一刻',
    async (where) => {
      const { main, ask, replayAt, finish } = await delayedWrite(where)
      main.set(at(`${THU}T09:31:06`))
      const before = await replayAt('09:31:06')
      expect(before.clocks).toEqual(['09:30'])
      main.set(at(`${THU}T09:31:10`))
      await finish()
      expect(await replayAt('09:31:06')).toEqual(before)
      expect(await replayAt('09:31:09.999')).toEqual(before)
      const after = { clocks: ['09:30', '09:31'], availableAt: at(`${THU}T09:31:10`) }
      expect(await replayAt('09:31:10')).toEqual(after)
      expect(await ask(main.clock)).toEqual(after)
    },
  )

  it('回放时刻和写进去落在同一毫秒：答过的不变，那一行从下一毫秒起可用；比现在还晚的回放时刻不把可用时间往后推', async () => {
    const { main, ask, replayAt, finish } = await delayedWrite('排队等写')
    const before = await replayAt('09:31:05')
    expect(before.clocks).toEqual(['09:30'])
    await replayAt('09:35:00')
    await finish()
    expect(await replayAt('09:31:05')).toEqual(before)
    main.set(at(`${THU}T09:31:05.001`))
    expect((await ask(main.clock)).clocks).toEqual(['09:30', '09:31'])
  })
})

describe('模拟行情', () => {
  it('测试车道那样一分钟一分钟拨时间：跨午休拨完一个上午与下午的头几分钟，序列里每分钟一行、数是模拟的', async () => {
    const time = manualClock(at(`${THU}T09:20:00`))
    const wrapped = withIntradaySeries(simAdapter(), {
      store: createIntradayStore({ now: time.clock.now }),
      live: time.clock,
    })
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
