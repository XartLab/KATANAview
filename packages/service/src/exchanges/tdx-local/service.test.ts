// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信连接器整条打在手造的样本目录上：目录分类、K 线的数值与时间（手算）、合成周期、坏文件、没配置 / 路径坏的能力声明、实时按文件变化重读。
// 样本按 format.ts 的布局手写（test-support.ts），没有任何真实行情文件。
import { textOf } from '@katanaview/market/wire/message'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { AshareProviderSource } from '../ashare/routing.ts'
import { ashareAdapter } from '../ashare/index.ts'
import { ashareProviderSet, createRoutingStore } from '../ashare/routing.ts'
import { createTdxLocal, TDX_LOCAL_PROVIDER_ID, type TdxLocal } from './index.ts'
import { dayRecord, minuteRecord, writeRecords } from './test-support.ts'

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const clock = { now: () => 0, every: () => () => {} }
const signal = new AbortController().signal
const utc = (text: string) => Date.parse(`${text}Z`)

// 贵州茅台 600519：两周六个交易日（价格 ×100 的整数，量是股）
const MAOTAI = [
  dayRecord(20241008, [170000, 171000, 169000, 170500], 1.7e8, 100),
  dayRecord(20241009, [170500, 172000, 170000, 171500], 1.7e8, 200),
  dayRecord(20241010, [171500, 171800, 169500, 169800], 1.7e8, 300),
  dayRecord(20241011, [169800, 170000, 168000, 169000], 1.7e8, 400),
  dayRecord(20241014, [169000, 173000, 168500, 172500], 1.7e8, 500),
  dayRecord(20241015, [172500, 174000, 172000, 173500], 2.5e8, 600),
]
// 2024-10-15 开盘后 30 分钟的 5 分钟柱（结束 09:35 … 10:00），价格都是 f32 能精确表示的整数
const FIVE = [
  minuteRecord('2024-10-15', '09:35', [1725, 1727, 1724, 1726], 1, 10),
  minuteRecord('2024-10-15', '09:40', [1726, 1728, 1725, 1727], 1, 20),
  minuteRecord('2024-10-15', '09:45', [1727, 1730, 1726, 1729], 1, 30),
  minuteRecord('2024-10-15', '09:50', [1729, 1731, 1728, 1730], 1, 40),
  minuteRecord('2024-10-15', '09:55', [1730, 1732, 1729, 1731], 1, 50),
  minuteRecord('2024-10-15', '10:00', [1731, 1733, 1730, 1732], 1, 60),
]

async function sample(): Promise<string> {
  const root = (folder = await mkdtemp(join(tmpdir(), 'tdx-local-')))
  await writeRecords(root, 'sh/lday/sh600519.day', MAOTAI)
  await writeRecords(root, 'sh/lday/sh688981.day', [dayRecord(20241015, [5000, 5100, 4900, 5050], 3e7, 800)])
  await writeRecords(root, 'sh/lday/sh000001.day', [
    dayRecord(20241014, [330000, 331000, 329000, 330500], 4e11, 3_000_000),
    dayRecord(20241015, [330500, 335000, 330000, 334000], 5e11, 4_000_000),
  ])
  await writeRecords(root, 'sh/lday/sh510300.day', [
    dayRecord(20241014, [3900, 3950, 3890, 3920], 8e8, 1000),
    dayRecord(20241015, [3920, 3960, 3910, 3951], 9e8, 2000),
  ])
  await writeRecords(root, 'sh/lday/sh010107.day', [dayRecord(20241015, [10000, 10000, 10000, 10000], 1, 1)])
  await writeRecords(root, 'sz/lday/sz000001.day', [
    dayRecord(20241014, [1100, 1120, 1090, 1110], 3e8, 500),
    dayRecord(20241015, [1110, 1160, 1105, 1150], 4e8, 600),
  ])
  await writeRecords(root, 'sz/lday/sz399001.day', [dayRecord(20241015, [1000000, 1010000, 990000, 1005000], 6e11, 9)])
  await writeRecords(root, 'sz/lday/sz159915.day', [dayRecord(20241015, [2345, 2400, 2300, 2380], 1e7, 2500)])
  await writeRecords(root, 'bj/lday/bj920992.day', [dayRecord(20241015, [1500, 1550, 1480, 1520], 2e7, 700)])
  // 不是品种文件的、代码不是 6 位的、坏的（长度不是 32 的整数倍）
  await writeFile(join(root, 'sh/lday/readme.txt'), 'x')
  await writeRecords(root, 'sh/lday/sh60051.day', [dayRecord(20241015, [1, 1, 1, 1], 0, 1)])
  await writeFile(join(root, 'sh/lday/sh600036.day'), Buffer.alloc(40))
  await writeRecords(root, 'sh/fzline/sh600519.lc5', FIVE)
  await writeRecords(root, 'sh/minline/sh600519.lc1', [
    minuteRecord('2024-10-15', '09:31', [1725, 1726, 1724, 1725], 1, 1),
    minuteRecord('2024-10-15', '09:32', [1725, 1727, 1725, 1726], 1, 2),
    minuteRecord('2024-10-15', '09:33', [1726, 1728, 1726, 1727], 1, 3),
  ])
  return root
}

async function connect(
  path: string | null = null,
  pollMs = 5,
): Promise<{ tdx: TdxLocal; source: AshareProviderSource }> {
  const tdx = createTdxLocal({ stored: () => path, pollMs })
  await tdx.refresh()
  return { tdx, source: tdx.provider.open(clock) }
}

const bars = (
  source: AshareProviderSource,
  request: { symbol?: string; interval: string; start?: string; end?: string; limit?: number },
) =>
  source.feed!.getBars({
    symbol: request.symbol ?? '600519.XSHG',
    interval: request.interval,
    ...(request.start ? { start: utc(request.start) } : {}),
    ...(request.end ? { end: utc(request.end) } : {}),
    limit: request.limit ?? 100,
    signal,
  })

describe('目录', () => {
  it('有日线文件的代码按交易所与代码段分股票、ETF、指数；债券、非 6 位、不是 .day 的不进；没有名称', async () => {
    const { source } = await connect(await sample())
    const { instruments } = await source.directory!()
    expect(
      instruments.map((item) => [
        item.ref,
        item.category,
        item.category === 'indices' ? 'index' : (item.kind ?? 'stock'),
        item.board ?? null,
      ]),
    ).toEqual([
      ['000001.XSHE', 'stocks', 'stock', 'main'],
      ['000001.XSHG', 'indices', 'index', null],
      ['159915.XSHE', 'stocks', 'fund', null],
      ['399001.XSHE', 'indices', 'index', null],
      ['510300.XSHG', 'stocks', 'fund', null],
      ['600036.XSHG', 'stocks', 'stock', 'main'],
      ['600519.XSHG', 'stocks', 'stock', 'main'],
      ['688981.XSHG', 'stocks', 'stock', 'star'],
      ['920992.BJSE', 'stocks', 'stock', 'bse'],
    ])
    expect(instruments.every((item) => item.name === undefined && item.quote === 'CNY')).toBe(true)
    expect(instruments.find((item) => item.ref === '510300.XSHG')).toMatchObject({ precision: 3, tickSize: 0.001 })
  })

  it('24 小时行情是日线最后两根：最新价 = 最后收盘，涨跌幅按前一根收盘，成交额 = 最后一根的额；坏文件的品种在、没有行情', async () => {
    const { source } = await connect(await sample())
    const { quotes } = await source.directory!()
    expect(quotes.get('600519.XSHG')).toMatchObject({ last: 1735, quoteVolume: 2.5e8 })
    expect(quotes.get('600519.XSHG')!.changePercent).toBeCloseTo((1735 / 1725 - 1) * 100, 9)
    // 只有一根日线：没有前一根，涨跌幅 0
    expect(quotes.get('688981.XSHG')).toMatchObject({ last: 50.5, changePercent: 0 })
    // 沪市指数 ÷ 100，ETF ÷ 1000
    expect(quotes.get('000001.XSHG')!.last).toBe(3340)
    expect(quotes.get('510300.XSHG')!.last).toBe(3.951)
    expect(quotes.has('600036.XSHG')).toBe(false)
  })

  it('文件被改过（通达信盘后下载）：5 秒保留期过后重读那一份', async () => {
    const root = await sample()
    let now = 0
    const tdx = createTdxLocal({ stored: () => root, now: () => now })
    const source = tdx.provider.open(clock)
    expect((await source.directory!()).quotes.get('000001.XSHE')!.last).toBe(11.5)
    await writeRecords(root, 'sz/lday/sz000001.day', [dayRecord(20241016, [1150, 1250, 1140, 1200], 5e8, 700)])
    // 保留期内还是旧的（几个面板同时问只扫一次）
    now = 4999
    expect((await source.directory!()).quotes.get('000001.XSHE')!.last).toBe(11.5)
    now = 5000
    expect((await source.directory!()).quotes.get('000001.XSHE')!.last).toBe(12)
  })
})

describe('K 线', () => {
  it('日线：开高低收按 ÷ 100 手算，时间是交易日的 UTC 0 点，升序，limit 取最近的', async () => {
    const { source } = await connect(await sample())
    const latest = await bars(source, { interval: 'D', limit: 2 })
    expect(latest).toEqual([
      { time: utc('2024-10-14T00:00:00'), open: 1690, high: 1730, low: 1685, close: 1725, volume: 500 },
      { time: utc('2024-10-15T00:00:00'), open: 1725, high: 1740, low: 1720, close: 1735, volume: 600 },
    ])
    expect(await bars(source, { interval: 'D', limit: Infinity })).toHaveLength(6)
  })

  it('start / end 都含，limit 在区间里取最近的', async () => {
    const { source } = await connect(await sample())
    const range = await bars(source, { interval: 'D', start: '2024-10-09T00:00:00', end: '2024-10-11T00:00:00' })
    expect(range.map((bar) => bar.close)).toEqual([1715, 1698, 1690])
    const last = await bars(source, { interval: 'D', end: '2024-10-11T00:00:00', limit: 2 })
    expect(last.map((bar) => bar.close)).toEqual([1698, 1690])
    expect(await bars(source, { interval: 'D', start: '2024-10-16T00:00:00' })).toEqual([])
    expect(await bars(source, { interval: 'D', end: '2024-10-01T00:00:00' })).toEqual([])
  })

  it('ETF、指数用各自的倍数与量的单位', async () => {
    const { source } = await connect(await sample())
    const [fund] = await bars(source, { symbol: '510300.XSHG', interval: 'D', limit: 1 })
    expect(fund).toMatchObject({ open: 3.92, close: 3.951, volume: 200_000 })
    const [index] = await bars(source, { symbol: '000001.XSHG', interval: 'D', limit: 1 })
    expect(index).toMatchObject({ open: 3305, close: 3340, volume: 400_000_000 })
    const [stock] = await bars(source, { symbol: '000001.XSHE', interval: 'D', limit: 1 })
    expect(stock).toMatchObject({ close: 11.5, volume: 600 })
  })

  it('5 分钟：时间是开盘时间（结束 − 5 分钟，北京时间 09:30 = UTC 01:30）', async () => {
    const { source } = await connect(await sample())
    const five = await bars(source, { interval: 'M5' })
    expect(five).toHaveLength(6)
    expect(five[0]).toEqual({
      time: utc('2024-10-15T01:30:00'),
      open: 1725,
      high: 1727,
      low: 1724,
      close: 1726,
      volume: 10,
    })
    expect(five[5]).toMatchObject({ time: utc('2024-10-15T01:55:00'), close: 1732, volume: 60 })
  })

  it('1 分钟：09:31 结束的那根从 09:30 开', async () => {
    const { source } = await connect(await sample())
    const one = await bars(source, { interval: 'M1', limit: 2 })
    expect(one.map((bar) => [bar.time, bar.close, bar.volume])).toEqual([
      [utc('2024-10-15T01:31:00'), 1726, 2],
      [utc('2024-10-15T01:32:00'), 1727, 3],
    ])
  })

  it('M15、M30 从 5 分钟合，W、MN 从日线合（开盘取第一根、收盘取最后一根、高低取极值、量相加）', async () => {
    const { source } = await connect(await sample())
    expect(await bars(source, { interval: 'M15' })).toEqual([
      { time: utc('2024-10-15T01:30:00'), open: 1725, high: 1730, low: 1724, close: 1729, volume: 60 },
      { time: utc('2024-10-15T01:45:00'), open: 1729, high: 1733, low: 1728, close: 1732, volume: 150 },
    ])
    expect(await bars(source, { interval: 'M30' })).toEqual([
      { time: utc('2024-10-15T01:30:00'), open: 1725, high: 1733, low: 1724, close: 1732, volume: 210 },
    ])
    expect(await bars(source, { interval: 'W' })).toEqual([
      { time: utc('2024-10-07T00:00:00'), open: 1700, high: 1720, low: 1680, close: 1690, volume: 1000 },
      { time: utc('2024-10-14T00:00:00'), open: 1690, high: 1740, low: 1685, close: 1735, volume: 1100 },
    ])
    expect(await bars(source, { interval: 'MN' })).toEqual([
      { time: utc('2024-10-01T00:00:00'), open: 1700, high: 1740, low: 1680, close: 1735, volume: 2100 },
    ])
  })

  it('不提供的周期（60 分钟按整点合会错位）、复权，直接报错，不凑', async () => {
    const { source } = await connect(await sample())
    await expect(bars(source, { interval: 'H1' })).rejects.toThrow('不提供这个周期')
    await expect(
      source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', adjust: 'forward', limit: 1, signal }),
    ).rejects.toThrow('不复权')
    const statuses: [boolean, unknown][] = []
    source.feed!.subscribeBars(
      { symbol: '600519.XSHG', interval: 'H1' },
      () => {},
      (live, text) => statuses.push([live, text]),
    )
    expect(statuses[0]?.[0]).toBe(false)
  })

  it('没有这个品种的文件、文件坏了、没认过倍数的代码段：带原因的错，不回空数组', async () => {
    const { source } = await connect(await sample())
    await expect(bars(source, { symbol: '600000.XSHG', interval: 'D' })).rejects.toThrow('没有这个文件')
    await expect(bars(source, { symbol: '600036.XSHG', interval: 'D' })).rejects.toThrow('不是 32 的整数倍')
    await expect(bars(source, { symbol: '700000.XSHG', interval: 'D' })).rejects.toThrow('价格倍数')
    await expect(bars(source, { symbol: 'BTCUSDT', interval: 'D' })).rejects.toThrow('不是 A 股')
    // 日线有、没下 1 分钟数据：分钟线报没有文件，不说「没有数据」
    await expect(bars(source, { symbol: '000001.XSHE', interval: 'M1' })).rejects.toThrow('没有这个文件')
  })

  it('同一个时间重复了两条（重新下载留下的）：留后一条；时间倒着排的文件报错', async () => {
    const root = await sample()
    await writeRecords(root, 'sz/lday/sz000002.day', [
      dayRecord(20241014, [1, 1, 1, 1], 0, 1),
      dayRecord(20241014, [2, 2, 2, 2], 0, 2),
    ])
    await writeRecords(root, 'sz/lday/sz000003.day', [
      dayRecord(20241015, [1, 1, 1, 1], 0, 1),
      dayRecord(20241014, [2, 2, 2, 2], 0, 2),
    ])
    const { source } = await connect(root)
    expect(await bars(source, { symbol: '000002.XSHE', interval: 'D' })).toMatchObject([{ close: 0.02, volume: 2 }])
    await expect(bars(source, { symbol: '000003.XSHE', interval: 'D' })).rejects.toThrow('不是升序')
  })
})

describe('实时：按文件变化重读', () => {
  it('订阅先推最后两根；文件追加了新的一根、或最后一根被改，推出变了的；没变不推', async () => {
    const root = await sample()
    const { source } = await connect(root)
    const got: number[][] = []
    const live: boolean[] = []
    const stop = source.feed!.subscribeBars(
      { symbol: '600519.XSHG', interval: 'D' },
      (bar) => got.push([bar.time, bar.close]),
      (ok) => live.push(ok),
    )
    await vi.waitFor(() => expect(got).toHaveLength(2))
    expect(got).toEqual([
      [utc('2024-10-14T00:00:00'), 1725],
      [utc('2024-10-15T00:00:00'), 1735],
    ])
    // 追加一根
    await appendFile(join(root, 'sh/lday/sh600519.day'), dayRecord(20241016, [173500, 175000, 173000, 174500], 1, 700))
    await vi.waitFor(() => expect(got).toHaveLength(3))
    expect(got[2]).toEqual([utc('2024-10-16T00:00:00'), 1745])
    // 最后一根被改（通达信盘中重写）
    await writeRecords(root, 'sh/lday/sh600519.day', [
      ...MAOTAI,
      dayRecord(20241016, [173500, 175000, 173000, 174800], 1, 800),
    ])
    await vi.waitFor(() => expect(got).toHaveLength(4))
    expect(got[3]).toEqual([utc('2024-10-16T00:00:00'), 1748])
    const count = got.length
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(got).toHaveLength(count)
    expect(live.at(-1)).toBe(true)
    stop()
  })

  it('文件没了：报未连接带原因，文件回来以后恢复', async () => {
    const root = await sample()
    const { source } = await connect(root)
    const statuses: [boolean, string | undefined][] = []
    const got: number[] = []
    const stop = source.feed!.subscribeBars(
      { symbol: '600000.XSHG', interval: 'D' },
      (bar) => got.push(bar.close),
      (ok, text) => statuses.push([ok, text as string | undefined]),
    )
    await vi.waitFor(() => expect(statuses.length).toBeGreaterThan(0))
    expect(statuses[0]).toEqual([false, expect.stringContaining('没有这个文件')])
    await writeRecords(root, 'sh/lday/sh600000.day', [dayRecord(20241015, [1000, 1000, 1000, 1010], 1, 1)])
    await vi.waitFor(() => expect(got).toEqual([10.1]))
    stop()
  })
})

describe('A 股路由里的 provider', () => {
  it('声明目录、日K、分钟K 三项能力，周期不含 H1；没有实时行情、因子、五档', async () => {
    const { tdx } = await connect(null)
    expect(tdx.provider.id).toBe(TDX_LOCAL_PROVIDER_ID)
    expect(tdx.provider.provides).toEqual(['directory', 'bars.daily', 'bars.minute'])
    expect(tdx.provider.intervals).toEqual(['D', 'M1', 'M5', 'M15', 'M30', 'W', 'MN'])
    expect(tdx.provider.intervals).not.toContain('H1')
    const source = tdx.provider.open(clock)
    expect(source.subscribeQuotes).toBeUndefined()
    expect(source.factors).toBeUndefined()
  })

  it('没填路径：每项能力 unavailable 是 not_configured 带原因；这时取目录、取 K 线都报错不回空', async () => {
    const { tdx, source } = await connect(null)
    for (const capability of ['directory', 'bars.daily', 'bars.minute'] as const) {
      expect(tdx.provider.unavailable!(capability)).toMatchObject({ code: 'not_configured' })
      expect(textOf(tdx.provider.unavailable!(capability)!.text)).toContain('vipdoc')
    }
    await expect(source.directory!()).rejects.toThrow('还没有配置')
    await expect(bars(source, { interval: 'D' })).rejects.toMatchObject({ reason: { code: 'not_configured' } })
  })

  it('路径填了但现在不存在：error 带原因；路径回来后重新检查变回能用，并通知订阅的人', async () => {
    const root = await sample()
    let path: string | null = join(root, 'gone')
    const tdx = createTdxLocal({ stored: () => path })
    const heard = vi.fn()
    tdx.provider.watch!(heard)
    await vi.waitFor(() => expect(tdx.status().state).toBe('error'))
    expect(tdx.provider.unavailable!('bars.daily')).toMatchObject({ code: 'error' })
    expect(textOf(tdx.provider.unavailable!('directory')!.text)).toContain('不存在')
    expect(heard).toHaveBeenCalled()
    path = root
    expect(await tdx.refresh()).toEqual({ state: 'ready', path: root, origin: 'user', through: '2024-10-15' })
    expect(tdx.provider.unavailable!('directory')).toBeNull()
    expect(tdx.provider.unavailable!('bars.minute')).toBeNull()
  })

  it('经 A 股能力路由选它：日K、分钟K、目录都取到样本文件里的值，H1 报路由的原因；没选的能力（实时行情）仍是内置的', async () => {
    const root = await sample()
    const tdx = createTdxLocal({ stored: () => root, pollMs: 5 })
    await tdx.refresh()
    const router = ashareAdapter({
      providers: ashareProviderSet([tdx.provider]),
      routing: createRoutingStore({}),
    })
    // 选之前：默认路由里没有它的行为
    for (const capability of ['directory', 'bars.daily', 'bars.minute'] as const)
      expect(await router.routing.select(capability, TDX_LOCAL_PROVIDER_ID)).toEqual({ ok: true })
    // 复权因子、实时行情不在它的能力里，选不上
    expect(await router.routing.select('quotes', TDX_LOCAL_PROVIDER_ID)).toEqual({ ok: false, error: 'not_declared' })
    const source = router.open(clock)
    const days = await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 100, signal })
    expect(days).toHaveLength(6)
    expect(days[0]).toMatchObject({ open: 1700, high: 1710, low: 1690, close: 1705, volume: 100 })
    expect(days.at(-1)).toMatchObject({ open: 1725, high: 1740, low: 1720, close: 1735, volume: 600 })
    const five = await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'M5', limit: 100, signal })
    expect(five).toHaveLength(6)
    expect(five[0]).toMatchObject({ open: 1725, high: 1727, low: 1724, close: 1726, volume: 10 })
    const { instruments } = await source.directory!()
    expect(instruments.map((item) => item.ref)).toContain('600519.XSHG')
    // 能力声明：K 线可用，周期只剩它给得出的
    const info = router.info()
    expect(info.capabilities.bars).toMatchObject({ ok: true })
    await expect(
      source.feed!.getBars({ symbol: '600519.XSHG', interval: 'H1', limit: 5, signal }),
    ).rejects.toMatchObject({ code: 'unsupported' })
  })
})
