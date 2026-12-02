// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258 第 2 步）：用户源的 0044 request（翻页、时间窗、limit、错误）、一致性准入（漏字段、数据不对被拒并写清哪一行）、
// 准入过了才登记、登记后图表取得到 K 线与品种目录、表格数据集（crypto.openInterest）取得到。假交易所，不连外网。
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { DataSourceError } from '@katanaview/market/wire/standard/source'
import { type RecordOf } from '@katanaview/market/wire/standard/records'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { adapterSet, createScope } from '../../sources.ts'
import { admit } from './admission.ts'
import { parseConfig, type CustomSourceConfig } from './config.ts'
import { DEMO_YAML, FIRST_BAR, MINUTE, createFakeExchange } from './exchange-fixture.ts'
import { createRecordSource } from './source.ts'
import { createCustomSources } from './sources.ts'

const NOW = FIRST_BAR + 3 * 60 * MINUTE
const ns = (ms: number) => BigInt(ms) * 1_000_000n
const VENUES = ['DEMOEX']
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }

const configOf = (text = DEMO_YAML): CustomSourceConfig => {
  const parsed = parseConfig(text, { venues: VENUES })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  return parsed.config
}

const sourceOf = (exchange = createFakeExchange({ now: () => NOW }), text = DEMO_YAML) =>
  createRecordSource(configOf(text), { clock, fetch: exchange.fetch })

const ID = 'BTCUSDT.DEMOEX'

describe('用户源的 request', () => {
  it('一个窗口翻好几页：升序、没有重复（闭区间的上游每页多给的那一根被去掉）、值是 bigint 定点', async () => {
    const exchange = createFakeExchange({ now: () => NOW })
    const records = (await sourceOf(exchange).request!({
      schema: 'ohlcv-1m',
      instrument: ID,
      start: ns(FIRST_BAR + 10 * MINUTE),
      end: ns(FIRST_BAR + 20 * MINUTE),
    })) as RecordOf<'ohlcv-1m'>[]
    expect(records).toHaveLength(10)
    expect(records.map((record) => record.hd.ts_event)).toEqual(
      Array.from({ length: 10 }, (_, i) => ns(FIRST_BAR + (10 + i) * MINUTE)),
    )
    expect(records[0]).toMatchObject({
      hd: { rtype: 0x21, instrument: ID },
      open: 100_000_000_000n,
      volume: 60_000_000_000n,
    })
    // 每页 3 条、下一页从上一页最后一条起：10 条要 5 页（3 + 3 + 3 + 2 加上重叠的那几根）
    expect(exchange.requests.length).toBeGreaterThanOrEqual(4)
    const first = new URL(`https://x.test${exchange.requests[0]}`).searchParams
    expect(Object.fromEntries(first)).toMatchObject({ symbol: 'BTC-USDT', interval: '1m', limit: '3' })
    expect(first.get('startTime')).toBe(String(FIRST_BAR + 10 * MINUTE))
  })

  it('[start, end) 取整：终点那根不给；limit 取最早的几条', async () => {
    const source = sourceOf()
    const window = {
      schema: 'ohlcv-1m' as const,
      instrument: ID,
      start: ns(FIRST_BAR),
      end: ns(FIRST_BAR + 5 * MINUTE),
    }
    const all = await source.request!(window)
    expect(all.map((record) => record.hd.ts_event)).toEqual([0, 1, 2, 3, 4].map((i) => ns(FIRST_BAR + i * MINUTE)))
    const two = await source.request!({ ...window, limit: 2 })
    expect(two).toEqual(all.slice(0, 2))
  })

  it('错误报对：没声明的 schema、不认识的品种（含别的场所）、终点不晚于起点', async () => {
    const source = sourceOf()
    const base = { start: ns(FIRST_BAR), end: ns(FIRST_BAR + MINUTE) }
    const code = async (task: Promise<unknown>) => {
      try {
        await task
        return 'ok'
      } catch (error) {
        return error instanceof DataSourceError ? error.code : String(error)
      }
    }
    expect(await code(source.request!({ ...base, schema: 'trades', instrument: ID }))).toBe('unsupported')
    expect(await code(source.request!({ ...base, schema: 'ohlcv-1m', instrument: 'NOPE.DEMOEX' }))).toBe(
      'unknown_instrument',
    )
    expect(await code(source.request!({ ...base, schema: 'ohlcv-1m', instrument: 'BTCUSDT.OKX' }))).toBe(
      'unknown_instrument',
    )
    expect(await code(source.request!({ ...base, schema: 'ohlcv-1m', instrument: ID, end: base.start }))).toBe(
      'bad_request',
    )
  })

  it('上游挂了、响应对不上配置：报 unavailable 带原因，不回空数组', async () => {
    const exchange = createFakeExchange({ now: () => NOW })
    const source = sourceOf(exchange)
    const request = () =>
      source.request!({ schema: 'ohlcv-1m', instrument: ID, start: ns(FIRST_BAR), end: ns(FIRST_BAR + 3 * MINUTE) })
    exchange.failWith(500)
    await expect(request()).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('500') })
    exchange.failWith(null)
    exchange.mutateRows((row) => [row[0], 'not-a-number', ...row.slice(2)])
    await expect(request()).rejects.toMatchObject({
      code: 'unavailable',
      message: expect.stringContaining('open 的值 "not-a-number" 认不出'),
    })
  })

  it('页码、偏移、游标三种翻页：翻到一页不满、游标没了为止', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => [FIRST_BAR + i * MINUTE, '1', '2', '0.5', '1.5', '1'])
    const upstream = (async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(input instanceof Request ? input.url : input)
      const size = Number(url.searchParams.get('size'))
      const at = url.searchParams.has('page')
        ? (Number(url.searchParams.get('page')) - 1) * size
        : url.searchParams.has('offset')
          ? Number(url.searchParams.get('offset'))
          : Number(url.searchParams.get('cursor') ?? 0)
      const page = rows.slice(at, at + size)
      return new Response(JSON.stringify({ rows: page, next: at + size < rows.length ? String(at + size) : null }))
    }) as typeof fetch
    const text = (paginator: string) => `
id: paged
name: Paged
venue: DEMOEX
instruments: [{ code: BTCUSDT, base: BTC, quote: USDT, tick: 0.01 }]
records:
  ohlcv-1m:
    history:
      url: https://x.test/k
      partition: { param: symbol }
      params: { limit: size }
      response_path: rows
      field_map: { '0': ts_event, '1': open, '2': high, '3': low, '4': close, '5': volume }
      formats: { ts_event: epoch_ms }
      paginator: ${paginator}
      rpm: 6000
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:07:00Z' }
`
    for (const paginator of [
      '{ type: page, param: page, page_size: 3 }',
      '{ type: offset, param: offset, page_size: 3 }',
      '{ type: cursor, param: cursor, next_path: next, page_size: 3 }',
    ]) {
      const source = createRecordSource(configOf(text(paginator)), { clock, fetch: upstream })
      const got = await source.request!({
        schema: 'ohlcv-1m',
        instrument: ID,
        start: ns(FIRST_BAR),
        end: ns(FIRST_BAR + 7 * MINUTE),
      })
      expect(
        got.map((record) => record.hd.ts_event),
        paginator,
      ).toEqual(rows.map((row) => ns(row[0] as number)))
    }
  })

  it('游标一直不变：停下并报原因，不无限翻', async () => {
    const stuck = (async () =>
      new Response(JSON.stringify({ rows: [[FIRST_BAR, '1', '2', '0.5', '1.5', '1']], next: 'same' }))) as typeof fetch
    const text = `
id: stuck
name: Stuck
venue: DEMOEX
instruments: [{ code: BTCUSDT, base: BTC, quote: USDT, tick: 0.01 }]
records:
  ohlcv-1m:
    history:
      url: https://x.test/k
      partition: { param: symbol }
      response_path: rows
      field_map: { '0': ts_event, '1': open, '2': high, '3': low, '4': close, '5': volume }
      formats: { ts_event: epoch_ms }
      paginator: { type: cursor, param: cursor, next_path: next }
      rpm: 6000
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:07:00Z' }
`
    const source = createRecordSource(configOf(text), { clock, fetch: stuck })
    await expect(
      source.request!({ schema: 'ohlcv-1m', instrument: ID, start: ns(FIRST_BAR), end: ns(FIRST_BAR + 7 * MINUTE) }),
    ).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('游标没有变化') })
  })

  it('要 token 的源没给 token：报 unavailable，不发请求', async () => {
    const exchange = createFakeExchange({ now: () => NOW })
    const source = sourceOf(exchange, DEMO_YAML.replace('venue: DEMOEX', 'venue: DEMOEX\nauth: { type: bearer }'))
    await expect(
      source.request!({ schema: 'ohlcv-1m', instrument: ID, start: ns(FIRST_BAR), end: ns(FIRST_BAR + MINUTE) }),
    ).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('token') })
    expect(exchange.requests).toEqual([])
  })
})

describe('没有翻页的源：single_page，不悄悄截断', () => {
  const rows = Array.from({ length: 10 }, (_, i) => [FIRST_BAR + i * MINUTE, '1', '2', '0.5', '1.5', '1'])
  const text = (extra: string) => `
id: single
name: Single page
venue: DEMOEX
instruments: [{ code: BTCUSDT, base: BTC, quote: USDT, tick: 0.01 }]
records:
  ohlcv-1m:
    history:
      url: https://x.test/k
      partition: { param: symbol }
      params:
        start: { name: start, format: epoch_ms }
        end: { name: end, format: epoch_ms }
        limit: limit
      response_path: rows
      field_map: { '0': ts_event, '1': open, '2': high, '3': low, '4': close, '5': volume }
      formats: { ts_event: epoch_ms }
      ${extra}
      rpm: 6000
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:07:00Z' }
`
  /** 上游每次只给一页：earliest 是窗口里最早的 limit 条；latest 是（截止 end 的）最近 limit 条，可以不认 start。 */
  const upstream = (order: 'earliest' | 'latest', readsStart = true) => {
    const sent: URLSearchParams[] = []
    const handler = (async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(input instanceof Request ? input.url : input)
      sent.push(url.searchParams)
      const start = Number(url.searchParams.get('start'))
      const end = Number(url.searchParams.get('end'))
      const limit = Number(url.searchParams.get('limit'))
      const range = rows.filter((row) => (readsStart ? (row[0] as number) >= start : true) && (row[0] as number) <= end)
      return new Response(JSON.stringify({ rows: order === 'earliest' ? range.slice(0, limit) : range.slice(-limit) }))
    }) as typeof fetch
    return { fetch: handler, sent }
  }
  const run = (extra: string, exchange: ReturnType<typeof upstream>, from: number, to: number, limit?: number) =>
    createRecordSource(configOf(text(extra)), { clock, fetch: exchange.fetch }).request!({
      schema: 'ohlcv-1m',
      instrument: ID,
      start: ns(FIRST_BAR + from * MINUTE),
      end: ns(FIRST_BAR + to * MINUTE),
      ...(limit === undefined ? {} : { limit }),
    })
  const times = (got: Array<{ hd: { ts_event: bigint } }>) =>
    got.map((record) => Number(record.hd.ts_event / 1_000_000n - BigInt(FIRST_BAR)) / MINUTE)
  const SINGLE = 'single_page: { max_records: 5 }'

  it('最早 N 条（默认）：窗口里的记录不到上限就是取全了，limit 发给上游的是 min(limit, 上限)', async () => {
    const exchange = upstream('earliest')
    expect(times(await run(SINGLE, exchange, 0, 3))).toEqual([0, 1, 2])
    expect(exchange.sent[0]!.get('limit')).toBe('5')
    expect(times(await run(SINGLE, exchange, 0, 3, 2))).toEqual([0, 1])
    expect(exchange.sent[1]!.get('limit')).toBe('2')
  })

  it('最早 N 条：上游给满一页就报 truncated，写明上限与办法，不返回前 5 条冒充整个窗口', async () => {
    const exchange = upstream('earliest')
    await expect(run(SINGLE, exchange, 0, 8)).rejects.toMatchObject({
      code: 'truncated',
      message: expect.stringMatching(/上游单页上限 5 条.*可能不全.*paginator.*缩小时间窗/),
    })
    // limit 给得比上限小：上游只给 limit 条，是请求要的那几条，不算截断
    expect(times(await run(SINGLE, exchange, 0, 8, 2))).toEqual([0, 1])
  })

  it('最近 N 条（limit_order: latest）：上游给的条数不到上限才算取全；limit 发给上游的是上限，返回的仍是窗口里最早的几条', async () => {
    const exchange = upstream('latest')
    const latest = `${SINGLE}\n      limit_order: latest`
    expect(times(await run(latest, exchange, 0, 3))).toEqual([0, 1, 2])
    expect(times(await run(latest, exchange, 0, 3, 2))).toEqual([0, 1])
    expect(exchange.sent.map((sent) => sent.get('limit'))).toEqual(['5', '5'])
    // 窗口里有 8 条，上游只给最近的 5 条（第 4 到 8 条）：不报就是错的那一段
    await expect(run(latest, exchange, 0, 8)).rejects.toMatchObject({ code: 'truncated' })
    // 终点那一条（闭区间）也占一个名额：窗口里 4 条、上游给了 5 条，也要报，不能数窗口里的条数
    await expect(run(latest, exchange, 4, 8)).rejects.toMatchObject({ code: 'truncated' })
  })

  it('最近 N 条：上游不认 start 时，页里已有早于 start 的记录才说明往回翻过了窗口起点', async () => {
    const exchange = upstream('latest', false)
    const latest = `${SINGLE}\n      limit_order: latest`
    // 页是第 5 到 9 条：窗口 [6, 9) 的起点之前（第 5 条）已经在页里
    expect(times(await run(latest, exchange, 6, 9))).toEqual([6, 7, 8])
    // 窗口 [3, 9)：页里最早的第 5 条晚于起点，第 3、4 条被上游丢了
    await expect(run(latest, exchange, 3, 9)).rejects.toMatchObject({ code: 'truncated' })
  })
})

describe('准入：用户的源要过 0044 的一致性审计', () => {
  it('合格的源通过，每个 schema 一条结果', async () => {
    const config = configOf()
    const report = await admit(config, sourceOf(), { now: () => NOW })
    expect(report).toMatchObject({
      ok: true,
      failures: [],
      schemas: [
        { schema: 'ohlcv-1m', mode: 'history', ok: true },
        { schema: 'ohlcv-1m', mode: 'live', ok: true },
      ],
    })
  })

  it('上游把最高价写得比收盘低：拒绝，写明规则和哪一行', async () => {
    const exchange = createFakeExchange({ now: () => NOW })
    // 第 3 根（下标 2）的最高价压到 0
    exchange.mutateRows((row) =>
      (row[0] as number) === FIRST_BAR + 12 * MINUTE ? [row[0], row[1], '0.5', ...row.slice(3)] : row,
    )
    const report = await admit(configOf(), sourceOf(exchange), { now: () => NOW })
    expect(report.ok).toBe(false)
    expect(
      report.failures.filter((failure) => failure.rule === 'ohlc-order').map((failure) => failure.index),
    ).toContain(2)
    expect(report.failures[0]).toMatchObject({ schema: 'ohlcv-1m', mode: 'history' })
  })

  it('历史没问题、轮询取到的最近一根不合格：实时那一项拒绝，写明是实时', async () => {
    const exchange = createFakeExchange({ now: () => NOW })
    // 探测窗口（09:10 附近）不动，只改最近几分钟的最高价
    exchange.mutateRows((row) =>
      (row[0] as number) >= NOW - 3 * MINUTE ? [row[0], row[1], '0.5', ...row.slice(3)] : row,
    )
    const report = await admit(configOf(), sourceOf(exchange), { now: () => NOW })
    expect(report.ok).toBe(false)
    expect(report.schemas).toEqual([
      { schema: 'ohlcv-1m', mode: 'history', ok: true },
      { schema: 'ohlcv-1m', mode: 'live', ok: false },
    ])
    expect(report.failures.every((failure) => failure.mode === 'live' && failure.schema === 'ohlcv-1m')).toBe(true)
    expect(report.failures.map((failure) => failure.rule)).toContain('ohlc-order')
  })

  it('时间没对齐到分钟：拒绝（aligned）；上游取不到：拒绝并带原因', async () => {
    const exchange = createFakeExchange({ now: () => NOW })
    exchange.mutateRows((row) => [(row[0] as number) + 1000, ...row.slice(1)])
    expect((await admit(configOf(), sourceOf(exchange), { now: () => NOW })).failures.map((f) => f.rule)).toContain(
      'aligned',
    )
    const down = createFakeExchange({ now: () => NOW })
    down.failWith(503)
    const report = await admit(configOf(), sourceOf(down), { now: () => NOW })
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toMatchObject({ rule: 'unavailable' })
    expect(report.failures[0].message).toContain('503')
  })

  it('probe 窗口里一条数据也没有：拒绝（不让「空」也算过）', async () => {
    const empty = DEMO_YAML.replace("start: '2026-10-06T09:10:00Z'", "start: '2026-10-05T09:10:00Z'").replace(
      "end: '2026-10-06T09:20:00Z'",
      "end: '2026-10-05T09:20:00Z'",
    )
    const report = await admit(configOf(empty), sourceOf(undefined, empty), { now: () => NOW })
    expect(report.failures.map((f) => f.rule)).toContain('empty')
  })
})

describe('登记：过了准入才存，存了图表取得到', () => {
  let folder: string | undefined
  afterEach(async () => {
    if (folder) await rm(folder, { recursive: true, force: true })
    folder = undefined
  })

  it('准入没过：不存（清单与文件都没有），问题清单里写明哪个 schema、哪一行', async () => {
    folder = await mkdtemp(join(tmpdir(), 'custom-v2-'))
    const exchange = createFakeExchange({ now: () => NOW })
    exchange.mutateRows((row) => (row[0] === FIRST_BAR + 12 * MINUTE ? [row[0], row[1], '0.5', ...row.slice(3)] : row))
    const custom = createCustomSources({
      dataDir: folder,
      reserved: [],
      venues: () => VENUES,
      fetch: exchange.fetch,
      now: () => NOW,
    })
    const saved = await custom.save(DEMO_YAML)
    expect(saved.ok).toBe(false)
    if (saved.ok) return
    expect(saved.problems[0]).toMatchObject({ path: ['records', 'ohlcv-1m'], code: 'admission' })
    expect(saved.problems.some((problem) => problem.detail?.startsWith('ohlc-order[2]'))).toBe(true)
    expect(custom.list()).toEqual([])
    await expect(readdir(join(folder, 'data-sources'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('准入过了：存上、能力有 bars 与 directory 与 query、图表取得到历史 K 线、品种目录里有这个品种、持仓量表取得到', async () => {
    folder = await mkdtemp(join(tmpdir(), 'custom-v2-'))
    const exchange = createFakeExchange({ now: () => NOW })
    const custom = createCustomSources({
      dataDir: folder,
      reserved: [],
      venues: () => VENUES,
      fetch: exchange.fetch,
      now: () => NOW,
    })
    const saved = await custom.save(DEMO_YAML)
    expect(saved.ok).toBe(true)
    expect(custom.admission('demo-ex')).toMatchObject({ ok: true })
    const scope = createScope(adapterSet([], custom), clock)
    const [info] = scope.sources.list()
    expect(info).toMatchObject({ id: 'demo-ex', venues: ['DEMOEX'] })
    expect(info.capabilities.bars).toMatchObject({ ok: true, intervals: { list: ['M1'], synthesized: [] } })
    expect(info.capabilities.directory?.ok).toBe(true)
    expect(info.capabilities.query?.ok).toBe(true)
    expect(info.capabilities.trades?.ok).toBe(false)
    const served = scope.resolve('demo-ex', clock)!
    const directory = await served.directory!()
    expect(directory.instruments.map((item) => item.ref)).toEqual([ID])
    expect(directory.instruments[0]).toMatchObject({
      venue: 'DEMOEX',
      base: 'BTC',
      quote: 'USDT',
      tickSize: 0.01,
      precision: 2,
    })
    const signal = new AbortController().signal
    const bars = await served.feed!.getBars({ symbol: ID, interval: 'M1', limit: 5, end: NOW - MINUTE, signal })
    expect(bars.map((bar) => bar.time)).toEqual([5, 4, 3, 2, 1].map((i) => NOW - i * MINUTE))
    expect(bars.at(-1)).toMatchObject({ time: NOW - MINUTE })
    // 只声明了 1 分钟：5 分钟从它合成，日线合不出来（日以上不从日内合）并写明源有哪些周期
    expect(
      await served.feed!.getBars({ symbol: ID, interval: 'M5', limit: 2, end: NOW - MINUTE, signal }),
    ).toHaveLength(2)
    await expect(served.feed!.getBars({ symbol: ID, interval: 'D', limit: 5, signal })).rejects.toThrow(
      '这个数据源没有 1 日 周期，也合不出来；它有的周期：1m',
    )
    const table = await served.query!(
      'crypto.openInterest',
      { symbol: ID, period: 'M5', from: FIRST_BAR, to: NOW },
      signal,
    )
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows[0]).toMatchObject({
      time: FIRST_BAR,
      openInterest: expect.any(Number),
      openInterestValue: expect.any(Number),
    })
    expect(
      exchange.requests.some(
        (path) =>
          path.startsWith('/v1/open-interest') && path.includes('symbol=BTC-USDT') && path.includes('period=5m'),
      ),
    ).toBe(true)
    // 落盘、重开读回来（准入结果也读回来）
    const again = createCustomSources({ dataDir: folder, reserved: [], venues: () => VENUES, fetch: exchange.fetch })
    await again.load()
    expect(again.list()).toHaveLength(1)
    expect(again.admission('demo-ex')).toMatchObject({ ok: true })
  })
})
