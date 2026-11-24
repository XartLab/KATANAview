// SPDX-License-Identifier: AGPL-3.0-only
// Nasdaq 经济日历连接器（#634）：数据集 macro.calendar 打在录下来的上游响应上（fixtures/），不走网络。
// 对：能力声明、取一段范围逐天问、范围边界、availableAt 不早于公布、按国家与重要度筛、缓存、失败写原因、参数不对。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { MACRO_CALENDAR } from '@katanaview/market/wire/macro'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { nasdaqAdapter, nasdaqInfo, NASDAQ_SOURCE_ID } from './index.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/nasdaq-${name}.json`, import.meta.url), 'utf8'))
const EMPTY = { status: { rCode: 200 }, data: { rows: [] } }
const RECORDED: Record<string, unknown> = {
  '2026-10-23': fixture('2026-10-23'),
  '2026-10-25': fixture('2026-10-25'),
  '2026-10-27': fixture('2026-10-27'),
}

/** 「现在」是 2026-10-23 14:00 UTC：美国初请失业金（12:30 UTC）已公布，日本 CPI（23:30 UTC）还没。 */
const NOW = utc('2026-10-23T14:00:00')

function setup(overrides: { status?: number } = {}) {
  let now = NOW
  const requested: string[] = []
  const fetched = (async (input: string | URL) => {
    const url = new URL(String(input))
    requested.push(`${url.pathname}${url.search}`)
    if (overrides.status) return new Response('{}', { status: overrides.status })
    const date = url.searchParams.get('date') ?? ''
    return new Response(JSON.stringify(RECORDED[date] ?? EMPTY), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const adapter = nasdaqAdapter({
    url: 'https://upstream.test/api/calendar/economicevents',
    fetch: fetched,
    now: () => now,
    gapMs: 0,
  })
  const clock: ServiceClock = { now: () => now, every: () => () => {} }
  const source: ServedSource = adapter.open(clock)
  const query = (params: Record<string, unknown>): Promise<DatasetTable> =>
    source.query!(MACRO_CALENDAR.id, params, new AbortController().signal)
  return { adapter, query, requested, advance: (ms: number) => (now += ms) }
}

describe('能力声明', () => {
  it('只提供表格：query 可用、没有 K 线和行情，一个数据集 macro.calendar', () => {
    const info = nasdaqInfo()
    expect(info).toMatchObject({ id: NASDAQ_SOURCE_ID, state: 'ready', venues: ['macro'] })
    expect(info.capabilities.query?.ok).toBe(true)
    expect(info.capabilities.bars?.ok).toBe(false)
    expect(info.capabilities.quotes?.ok).toBe(false)
    expect(info.datasets?.map((dataset) => dataset.id)).toEqual(['macro.calendar'])
    expect(info.datasets?.[0].origin).toMatchObject({ provider: 'nasdaq', official: false })
  })

  it('字段：时间、国家、事件、重要度、前值、预期、公布值、单位、availableAt', () => {
    const [dataset] = nasdaqInfo().datasets!
    expect(dataset.fields.map((field) => field.name)).toEqual([
      'time',
      'country',
      'countryName',
      'event',
      'importance',
      'previous',
      'forecast',
      'actual',
      'unit',
      'availableAt',
    ])
    expect((dataset.params as { properties: Record<string, unknown> }).properties).toHaveProperty('importance')
  })
})

describe('取一天', () => {
  it('2026-10-23 一天：按 UTC 日期，边界外的不要（日本 20:30 的钟 = 次日 00:30 UTC）', async () => {
    const { query, requested } = setup()
    const table = await query({ days: 1 })
    expect(requested.map((path) => path.split('=')[1])).toEqual(['2026-10-22', '2026-10-23'])
    expect(table.dataset).toBe('macro.calendar')
    const events = table.rows.map((row) => row.event)
    expect(events).toContain('Initial Jobless Claims')
    expect(events).not.toContain('S&P Global Manufacturing PMI')
    const times = table.rows.map((row) => row.time as number)
    expect(times.every((time) => time >= utc('2026-10-23T00:00:00') && time < utc('2026-10-24T00:00:00'))).toBe(true)
    expect(times).toEqual([...times].sort((a, b) => a - b))
  })

  it('availableAt 不早于公布时间，也不早于取到的时刻：已公布的是取到的时刻，还没到的是它的公布时刻', async () => {
    const { query } = setup()
    const { rows } = await query({ days: 1 })
    for (const row of rows) expect(row.availableAt as number).toBeGreaterThanOrEqual(row.time as number)
    const jobless = rows.find((row) => row.event === 'Initial Jobless Claims')!
    expect(jobless.availableAt).toBe(NOW)
    const japan = rows.find((row) => row.event === 'National Core CPI')!
    expect(japan.time).toBe(utc('2026-10-23T23:30:00'))
    expect(japan.availableAt).toBe(japan.time)
  })

  it('表的 asOf 是上游响应到手的时刻，availableAt 是这次取完的时刻，来源是主源 nasdaq', async () => {
    const { query } = setup()
    const table = await query({ days: 1 })
    expect(table.asOf).toBe(NOW)
    expect(table.availableAt).toBe(NOW)
    expect(table.source).toEqual({ provider: 'nasdaq', fallback: false })
  })
})

describe('范围与筛选', () => {
  it('back 往前、days 往后：back 1 days 3 是 10-22 到 10-24 三个 UTC 日，逐个 Nasdaq 日期问（多出头一天）', async () => {
    const { query, requested } = setup()
    const table = await query({ back: 1, days: 3 })
    expect(requested.map((path) => path.split('=')[1])).toEqual([
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
    ])
    const times = table.rows.map((row) => row.time as number)
    expect(Math.min(...times)).toBeGreaterThanOrEqual(utc('2026-10-22T00:00:00'))
    expect(Math.max(...times)).toBeLessThan(utc('2026-10-25T00:00:00'))
  })

  it('周末那天只有全天假日：问了，没有确切时刻的行不收', async () => {
    const { query, requested } = setup()
    const table = await query({ days: 3 })
    expect(requested).toContain('/api/calendar/economicevents?date=2026-10-25')
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows.every((row) => (row.time as number) < utc('2026-10-26T00:00:00'))).toBe(true)
  })

  it('重要度是「至少到这一档」：high 只剩高档，medium 含高档，low 是全部', async () => {
    const { query } = setup()
    const all = await query({ days: 2, importance: 'low' })
    const medium = await query({ days: 2, importance: 'medium' })
    const high = await query({ days: 2, importance: 'high' })
    expect(high.rows.length).toBeLessThan(medium.rows.length)
    expect(medium.rows.length).toBeLessThan(all.rows.length)
    expect(new Set(high.rows.map((row) => row.importance))).toEqual(new Set(['high']))
    expect(new Set(medium.rows.map((row) => row.importance))).toEqual(new Set(['medium', 'high']))
    expect(high.rows.map((row) => row.event)).toContain('SNB Monetary Policy Assessment')
  })

  it('国家：ISO 码（不分大小写），空是全部', async () => {
    const { query } = setup()
    const us = await query({ days: 2, country: 'us' })
    expect(us.rows.length).toBeGreaterThan(0)
    expect(new Set(us.rows.map((row) => row.country))).toEqual(new Set(['US']))
    expect((await query({ days: 2, country: '' })).rows.length).toBeGreaterThan(us.rows.length)
    expect((await query({ days: 2, country: 'ZZ' })).rows).toEqual([])
  })

  it('下拉给的是文字：back "1" days "2" 一样认', async () => {
    const { query } = setup()
    const text = await query({ back: '1', days: '2', importance: 'medium' })
    const number = await query({ back: 1, days: 2, importance: 'medium' })
    expect(text.rows).toEqual(number.rows)
  })

  it('筛选后没有事件是空表，不是失败', async () => {
    const { query } = setup()
    const table = await query({ days: 1, country: 'US', importance: 'high' })
    expect(table.rows).toEqual([])
  })
})

describe('缓存与失败', () => {
  it('同一天一分钟内不再问上游，过了再问；筛选条件变了也不重问', async () => {
    const { query, requested, advance } = setup()
    await query({ days: 1 })
    const first = requested.length
    await query({ days: 1, importance: 'high' })
    await query({ days: 1, country: 'JP' })
    expect(requested.length).toBe(first)
    advance(61_000)
    await query({ days: 1 })
    expect(requested.length).toBeGreaterThan(first)
  })

  it('上游拒绝（403）：抛 source_error，带原因，不回空表', async () => {
    const { query } = setup({ status: 403 })
    await expect(query({ days: 1 })).rejects.toMatchObject({
      code: 'source_error',
      reason: { text: expect.stringContaining('403') },
    })
  })

  it('上游回了不认得的东西：格式变了，不回残缺的表', async () => {
    const adapter = nasdaqAdapter({
      url: 'https://upstream.test/x',
      fetch: (async () => new Response('{"hello":1}')) as typeof fetch,
      now: () => NOW,
      gapMs: 0,
    })
    const source = adapter.open({ now: () => NOW, every: () => () => {} })
    await expect(source.query!(MACRO_CALENDAR.id, { days: 1 }, new AbortController().signal)).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'format_changed' },
    })
  })

  /** 上游先挂着，放行了才回；照真的 fetch，请求的 signal 中止就拒绝。fail 为真时回 403。 */
  function gated() {
    const requested: string[] = []
    const aborted: string[] = []
    let release = () => {}
    let gate = new Promise<void>((resolve) => (release = resolve))
    let fail = false
    const fetched = (async (input: string | URL, init?: RequestInit) => {
      const date = new URL(String(input)).searchParams.get('date') ?? ''
      requested.push(date)
      const signal = init?.signal
      await new Promise<void>((resolve, reject) => {
        const stop = () => {
          aborted.push(date)
          reject(signal!.reason)
        }
        if (signal?.aborted) return stop()
        signal?.addEventListener('abort', stop, { once: true })
        void gate.then(resolve)
      })
      if (fail) return new Response('{}', { status: 403 })
      return new Response(JSON.stringify(RECORDED[date] ?? EMPTY), { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const adapter = nasdaqAdapter({ url: 'https://upstream.test/x', fetch: fetched, now: () => NOW, gapMs: 0 })
    const source = adapter.open({ now: () => NOW, every: () => () => {} })
    const query = (signal: AbortSignal) => source.query!(MACRO_CALENDAR.id, { days: 1 }, signal)
    return {
      query,
      requested,
      aborted,
      open: () => release(),
      close: () => (gate = new Promise<void>((resolve) => (release = resolve))),
      failNext: (value: boolean) => (fail = value),
    }
  }

  it('两个请求共用同一天：先来的放弃只拒绝它自己，后来的照样拿到结果，上游没被中止', async () => {
    const upstream = gated()
    const first = new AbortController()
    const a = upstream.query(first.signal)
    const b = upstream.query(new AbortController().signal)
    first.abort(new Error('第一个不要了'))
    await expect(a).rejects.toThrow('第一个不要了')
    upstream.open()
    const table = await b
    expect(table.rows.map((row) => row.event)).toContain('Initial Jobless Claims')
    expect(upstream.aborted).toEqual([])
    // 每个 Nasdaq 日期只问了一次（两个请求共用）。
    expect(new Set(upstream.requested).size).toBe(upstream.requested.length)
  })

  it('全都放弃了才中止上游，中止的不留在缓存里：再要会重新问', async () => {
    const upstream = gated()
    const one = new AbortController()
    const two = new AbortController()
    const a = upstream.query(one.signal)
    const b = upstream.query(two.signal)
    one.abort(new Error('不要了'))
    await expect(a).rejects.toThrow('不要了')
    expect(upstream.aborted).toEqual([])
    two.abort(new Error('也不要了'))
    await expect(b).rejects.toThrow('也不要了')
    await Promise.resolve()
    expect(upstream.aborted.length).toBeGreaterThan(0)
    const before = upstream.requested.length
    upstream.open()
    await upstream.query(new AbortController().signal)
    expect(upstream.requested.length).toBeGreaterThan(before)
  })

  it('取失败的那天不留在缓存里：下次再要会重新问，好了就拿到', async () => {
    const upstream = gated()
    upstream.failNext(true)
    upstream.open()
    await expect(upstream.query(new AbortController().signal)).rejects.toMatchObject({ code: 'source_error' })
    const before = upstream.requested.length
    upstream.failNext(false)
    const table = await upstream.query(new AbortController().signal)
    expect(upstream.requested.length).toBeGreaterThan(before)
    expect(table.rows.length).toBeGreaterThan(0)
  })

  it('参数不对：invalid_request；别的数据集：not_found', async () => {
    const { query, adapter } = setup()
    await expect(query({ days: 99 })).rejects.toMatchObject({ code: 'invalid_request' })
    await expect(query({ nothing: 1 })).rejects.toBeInstanceOf(WireError)
    const source = adapter.open({ now: () => NOW, every: () => () => {} })
    await expect(source.query!('cn.limitUp', {}, new AbortController().signal)).rejects.toMatchObject({
      code: 'not_found',
    })
  })
})
