// SPDX-License-Identifier: AGPL-3.0-only
// 盘口异动（#630）：解析（各类的列、比例换成 %、时间、代码 → ref）、取不到的原因、翻页与「不全」，以及连接器取一次。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { CN_CHANGE_TYPES, CN_CHANGES, type CnChangeType } from '@katanaview/market/wire/cn/changes'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { createProvider, UpstreamError } from '../http.ts'
import { CHANGES_MAX_PAGES, CHANGES_PAGE_SIZE, createChanges, parseChangesPage, sessionDate } from './changes.ts'
import { ashareAdapter, ashareInfo } from './index.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-26（周一）北京时间 18:00。 */
const EVENING = utc('2026-10-26T10:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }
const ALL = new Set<CnChangeType>(CN_CHANGE_TYPES.map((type) => type.id))

/** 2026-10-26 收盘后真接口取到的几条（getAllStockChanges 的 data.allstock：tm、t、i 原样，后两条换了代码与名字）。 */
const SAMPLES = [
  { tm: 150000, c: '301502', m: 0, n: '华阳智能', t: 4, i: '77.760000,18829,77.76000,0.200000' },
  { tm: 145544, c: '920779', m: 0, n: '武汉蓝电', t: 8193, i: '43752,29.47000,0.060072,1289371.44' },
  { tm: 145347, c: '600519', m: 1, n: '贵州茅台', t: 8201, i: '0.075563,6.69000,0.075563' },
  { tm: 145131, c: '000001', m: 0, n: '平安银行', t: 16, i: '38.690000,0.185355' },
]

describe('解析', () => {
  it('各类按自己的列取价格、涨跌幅（比例 × 100），成交量类另有量与额；时间是那天北京时间；原文留在 detail', () => {
    const page = parseChangesPage('2026-10-26', ALL, { rc: 0, data: { tc: 4, allstock: SAMPLES } })
    expect(page.total).toBe(4)
    expect(page.rows).toEqual([
      {
        time: utc('2026-10-26T07:00:00'),
        symbol: '301502.XSHE',
        name: '华阳智能',
        type: 'limit_up_seal',
        group: 'price',
        price: 77.76,
        changePercent: 20,
        volume: null,
        amount: null,
        detail: '77.760000,18829,77.76000,0.200000',
      },
      {
        time: utc('2026-10-26T06:55:44'),
        symbol: '920779.BJSE',
        name: '武汉蓝电',
        type: 'large_buy',
        group: 'volume',
        price: 29.47,
        changePercent: 6.0072,
        volume: 43752,
        amount: 1289371.44,
        detail: '43752,29.47000,0.060072,1289371.44',
      },
      {
        time: utc('2026-10-26T06:53:47'),
        symbol: '600519.XSHG',
        name: '贵州茅台',
        type: 'rocket_launch',
        group: 'price',
        price: 6.69,
        changePercent: 7.5563,
        volume: null,
        amount: null,
        detail: '0.075563,6.69000,0.075563',
      },
      {
        time: utc('2026-10-26T06:51:31'),
        symbol: '000001.XSHE',
        name: '平安银行',
        type: 'limit_up_open',
        group: 'price',
        price: 38.69,
        changePercent: 18.5355,
        volume: null,
        amount: null,
        detail: '38.690000,0.185355',
      },
    ])
    for (const row of page.rows)
      expect(Object.keys(row).sort()).toEqual(CN_CHANGES.fields.map((field) => field.name).sort())
  })

  it('rc 不是 0 是失败；data 为 null 是没有异动；回了没请求的类型码、认不出的代码是格式变了', () => {
    expect(() => parseChangesPage('2026-10-26', ALL, { rc: 102, data: null })).toThrow(UpstreamError)
    expect(parseChangesPage('2026-10-26', ALL, { rc: 0, data: null })).toEqual({ total: 0, rows: [], skipped: [] })
    const only = new Set<CnChangeType>(['large_buy'])
    expect(() => parseChangesPage('2026-10-26', only, { rc: 0, data: { tc: 1, allstock: [SAMPLES[0]] } })).toThrow(
      expect.objectContaining({ failure: 'format_changed' }),
    )
    expect(() =>
      parseChangesPage('2026-10-26', ALL, { rc: 0, data: { tc: 1, allstock: [{ ...SAMPLES[0], c: '123' }] } }),
    ).toThrow(expect.objectContaining({ failure: 'format_changed' }))
  })

  it('目录外的证券（沪市 B 股 900、深市 B 股 200）跳过并记下代码，不把整页判成格式变了（2026-11-11 真接口回了 900948）', () => {
    const bShare = { ...SAMPLES[3], c: '900948', n: 'B share' }
    const page = parseChangesPage('2026-10-26', ALL, {
      rc: 0,
      data: { tc: 3, allstock: [SAMPLES[0], bShare, SAMPLES[2]] },
    })
    expect(page.rows.map((row) => row.symbol)).toEqual(['301502.XSHE', '600519.XSHG'])
    expect(page.skipped).toEqual(['900948'])
  })

  it('上游只给时分秒：算作最近一个到了 09:15 的交易日', () => {
    expect(sessionDate(EVENING)).toBe('2026-10-26')
    expect(sessionDate(utc('2026-10-26T01:00:00'))).toBe('2026-10-23')
    expect(sessionDate(utc('2026-10-25T04:00:00'))).toBe('2026-10-23')
  })
})

/** 假 fetch：按 pageindex 回 pages[pageindex]（没有就回 null 数据），记下请求的查询串。 */
function paged(pages: (typeof SAMPLES)[], tc: number) {
  const queries: string[] = []
  const fetch = (async (input: string | URL) => {
    const url = new URL(input.toString())
    queries.push(url.search)
    const list = pages[Number(url.searchParams.get('pageindex'))]
    return new Response(JSON.stringify({ rc: 0, data: list ? { tc, allstock: list } : null }))
  }) as typeof globalThis.fetch
  return { queries, changes: createChanges(createProvider({ name: 'test', gapMs: 0, fetch }), { now: () => EVENING }) }
}

const full = (count: number) => Array.from({ length: count }, () => SAMPLES[1])

describe('取数', () => {
  it('类型码用裸逗号拼在一个请求里；不写类型是全部 22 类', async () => {
    const { queries, changes } = paged([SAMPLES.slice(1, 2)], 1)
    await changes.query(['large_buy', 'rocket_launch'])
    expect(queries[0]).toMatch(/^\?type=8193,8201&pageindex=0&pagesize=5000&/)
    await changes.query(undefined)
    expect(queries[1].match(/^\?type=([\d,]+)&/)![1].split(',')).toHaveLength(22)
  })

  it('按 tc 翻页：满页接着翻，收够了就停，来源里不写不全', async () => {
    const { queries, changes } = paged([full(CHANGES_PAGE_SIZE), full(3)], CHANGES_PAGE_SIZE + 3)
    const table = await changes.query(['large_buy'])
    expect(table.rows).toHaveLength(CHANGES_PAGE_SIZE + 3)
    expect(queries).toHaveLength(2)
    expect(table.source).toEqual({ provider: 'eastmoney', fallback: false })
  })

  it('跳过的目录外证券写在来源里，算进收到的条数（不多翻一页）', async () => {
    const bShare = { ...SAMPLES[3], c: '200012', n: 'B share' }
    const { queries, changes } = paged([[SAMPLES[1], bShare]], 2)
    const table = await changes.query(undefined)
    expect(queries).toHaveLength(1)
    expect(table.rows.map((row) => row.symbol)).toEqual(['920779.BJSE'])
    expect(table.source.incomplete).toContain('200012')
  })

  it('满页里有 B 股也接着翻：翻页按上游给的条数，不按留下的行数', async () => {
    const bShare = { ...SAMPLES[1], c: '200488', n: 'ST晨鸣B' }
    const { queries, changes } = paged([[...full(CHANGES_PAGE_SIZE - 1), bShare], full(3)], CHANGES_PAGE_SIZE + 3)
    const table = await changes.query(['large_buy'])
    expect(queries).toHaveLength(2)
    expect(table.rows).toHaveLength(CHANGES_PAGE_SIZE - 1 + 3)
    expect(table.source.incomplete).toContain('200488')
  })

  it('同一组类型在刷新间隔（30 秒）里共用一次：同时来的、30 秒内再来的都不再问上游；过了再取；失败的不留', async () => {
    let at = EVENING
    let calls = 0
    let fail = false
    const fetch = (async (input: string | URL) => {
      calls++
      if (fail) return new Response(JSON.stringify({ rc: 102, data: null }))
      // 跌速（高台跳水 8203）这时没有异动；火箭发射（8201）有一条茅台。
      if (input.toString().includes('type=8203&')) return new Response(JSON.stringify({ rc: 0, data: null }))
      return new Response(JSON.stringify({ rc: 0, data: { tc: 1, allstock: [SAMPLES[2]] } }))
    }) as typeof globalThis.fetch
    const changes = createChanges(createProvider({ name: 'test', gapMs: 0, fetch, now: () => at }), { now: () => at })
    const [a, b] = await Promise.all([changes.query(['rocket_launch']), changes.query(['rocket_launch'])])
    expect(a).toBe(b)
    expect(calls).toBe(1)
    at += 29_000
    await changes.query(['rocket_launch'])
    expect(calls).toBe(1)
    // 另一组类型（跌速）是另一张表。
    await changes.query(['high_dive'])
    expect(calls).toBe(2)
    at += 1_000
    fail = true
    await expect(changes.query(['rocket_launch'])).rejects.toThrow(UpstreamError)
    fail = false
    await changes.query(['rocket_launch'])
    expect(calls).toBe(4)
  })

  it('翻满上限页还没收全：回已收到的，来源里写明不全', async () => {
    const pages = Array.from({ length: CHANGES_MAX_PAGES + 1 }, () => full(CHANGES_PAGE_SIZE))
    const { queries, changes } = paged(pages, CHANGES_PAGE_SIZE * (CHANGES_MAX_PAGES + 1))
    const table = await changes.query(['large_buy'])
    expect(queries).toHaveLength(CHANGES_MAX_PAGES)
    expect(table.rows).toHaveLength(CHANGES_PAGE_SIZE * CHANGES_MAX_PAGES)
    expect(table.source.incomplete).toContain(String(CHANGES_PAGE_SIZE * (CHANGES_MAX_PAGES + 1)))
  })

  it('连接器：能力声明有 cn.changes；参数不对是 invalid_request；rc 不是 0 是 source_error', async () => {
    expect(ashareInfo().datasets!.map((spec) => spec.id)).toContain('cn.changes')
    const fetch = (async () => new Response(JSON.stringify({ rc: 205, data: null }))) as typeof globalThis.fetch
    const source = ashareAdapter({ fetch, now: () => EVENING }).open(clock)
    const errorOf = (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: unknown) => (error instanceof WireError ? error.code : 'other'),
      )
    expect(await errorOf(source.query!('cn.changes', { types: ['nope'] }, signal))).toBe('invalid_request')
    expect(await errorOf(source.query!('cn.changes', { types: [] }, signal))).toBe('invalid_request')
    expect(await errorOf(source.query!('cn.changes', {}, signal))).toBe('source_error')
  })
})
