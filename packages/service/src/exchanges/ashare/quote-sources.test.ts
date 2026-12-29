// SPDX-License-Identifier: AGPL-3.0-only
// 实时与五档在腾讯、新浪之间自动换（quote-sources.ts）。新浪的样例是 2026-12-30 实拉的 sh600519。
import { describe, expect, it, vi } from 'vite-plus/test'
import { UpstreamError, type Provider } from '../http.ts'
import { COOL_MS, FAIL_LIMIT } from './failover.ts'
import { createQuoteSources, parseSinaQuotes, type BoardQuote } from './quote-sources.ts'
import { parseRef } from './symbols.ts'

const row = (last: string, prev: string, time: string, open = prev) =>
  `var hq_str_sh600519="贵州茅台,${open},${prev},${last},1542.000,1523.000,1532.000,1532.330,2310170,3541094681.000,5819,1532.000,200,1531.990,100,1531.960,100,1531.900,500,1531.880,300,1532.330,400,1532.620,300,1532.680,100,1532.710,0,0.000,2026-12-29,${time},00,D|600|919200.00";`
const KEY = 'sh600519'
const symbols = [parseRef('600519.XSHG')!]

describe('新浪行情的解析', () => {
  it('价、昨收、额、五档、时刻；量是股；空档去掉', () => {
    const { quote, depth } = parseSinaQuotes(row('1532.000', '1528.000', '15:34:59')).get(KEY)!
    expect(quote).toEqual({
      last: 1532,
      prevClose: 1528,
      changePercent: 0.26,
      quoteVolume: 3541094681,
      limitUp: null,
      limitDown: null,
      stamp: '20261229153459',
    })
    expect(depth.bids[0]).toEqual({ price: 1532, qty: 5819 })
    expect(depth.asks).toHaveLength(4)
  })
  it('还没成交按昨收给；空串是没有这只；字段不够是格式变了', () => {
    expect(parseSinaQuotes(row('0.000', '1528.000', '09:20:00')).get(KEY)!.quote).toMatchObject({
      last: 1528,
      changePercent: 0,
    })
    expect(parseSinaQuotes('var hq_str_sh600519="";').size).toBe(0)
    expect(() => parseSinaQuotes('var hq_str_sh600519="贵州茅台,1,2";')).toThrow(UpstreamError)
  })
})

describe('自动换', () => {
  /** 北京时间 2026-12-29 10:00:00，盘中。 */
  const OPEN = Date.parse('2026-12-29T02:00:00Z')
  function setup() {
    const state = {
      now: OPEN,
      tencentDown: false,
      tencentStamp: '20261229100000',
      limits: { limitUp: null, limitDown: null } as Pick<BoardQuote, 'limitUp' | 'limitDown'>,
      sina: row('1532.000', '1528.000', '10:00:00'),
    }
    const quote = (): BoardQuote => ({
      last: 1531,
      prevClose: 1528,
      changePercent: 0.2,
      quoteVolume: 1,
      ...state.limits,
      stamp: state.tencentStamp,
    })
    const tencent = {
      quotes: vi.fn(async () => {
        if (state.tencentDown) throw new UpstreamError('腾讯行情：请求超时')
        return new Map([[KEY, quote()]])
      }),
      depth: vi.fn(),
    }
    const request = vi.fn(async (_url: string, parse: (body: Uint8Array) => unknown) =>
      // 解析只看 ASCII 部分，名字乱码不影响
      parse(new TextEncoder().encode(state.sina)),
    )
    const sources = createQuoteSources({
      tencent: tencent as never,
      sina: { request } as unknown as Provider,
      sinaUrl: 'http://sina/list=',
      sinaHeaders: {},
      now: () => state.now,
    })
    const last = async () => (await sources.quotes(symbols)).get(KEY)?.last
    return { state, tencent, request, sources, last }
  }

  it('腾讯断了：同一次就给新浪的；连着断就停用、不再问它；到点恢复了换回', async () => {
    const run = setup()
    expect(await run.last()).toBe(1531)
    run.state.tencentDown = true
    for (let i = 0; i < FAIL_LIMIT + 2; i++) expect(await run.last()).toBe(1532)
    expect(run.tencent.quotes).toHaveBeenCalledTimes(1 + FAIL_LIMIT)
    expect(run.sources.using()).toMatchObject({ source: 'sina', why: 'switched', retryAt: OPEN + COOL_MS })
    run.state.tencentDown = false
    run.state.now += COOL_MS
    run.state.tencentStamp = '20261229100100'
    expect(await run.last()).toBe(1531)
    expect(run.sources.using().source).toBe('tencent')
  })

  it('新浪没有涨跌停价：当天腾讯给过的接着用；隔天的不用', async () => {
    const run = setup()
    run.state.limits = { limitUp: 1680.8, limitDown: 1375.2 }
    await run.last()
    run.state.tencentDown = true
    expect((await run.sources.quotes(symbols)).get(KEY)).toMatchObject({
      last: 1532,
      limitUp: 1680.8,
      limitDown: 1375.2,
    })
    const stale = setup()
    stale.state.limits = { limitUp: 1680.8, limitDown: 1375.2 }
    stale.state.tencentStamp = '20261228150000'
    await stale.last()
    stale.state.tencentDown = true
    expect((await stale.sources.quotes(symbols)).get(KEY)).toMatchObject({ limitUp: null, limitDown: null })
  })

  it('两家都断：抛腾讯的原因', async () => {
    const run = setup()
    run.state.tencentDown = true
    run.request.mockRejectedValue(new UpstreamError('新浪行情：拒绝连接'))
    await expect(run.last()).rejects.toThrow('腾讯行情：请求超时')
  })

  it('昨收两家对不上：这只这一轮不给', async () => {
    const run = setup()
    await run.last()
    run.state.tencentDown = true
    run.state.sina = row('1532.000', '1500.000', '10:00:05')
    expect(await run.last()).toBeUndefined()
  })

  it('腾讯的时刻停住、新浪在走：换新浪并停用腾讯', async () => {
    const run = setup()
    run.state.now += 120_000
    run.state.sina = row('1540.000', '1528.000', '10:02:00')
    expect(await run.last()).toBe(1540)
    expect(run.sources.using().source).toBe('sina')
  })

  it('午休、收盘后两家的时刻本来就不一样（2026-12-29 收盘后一家 16:14、一家 15:35）：不算停住', async () => {
    for (const time of ['2026-12-29T04:00:00Z', '2026-12-29T07:03:00Z']) {
      const run = setup()
      run.state.now = Date.parse(time)
      run.state.sina = row('1540.000', '1528.000', '15:02:00')
      expect(await run.last()).toBe(1531)
      expect(run.request).not.toHaveBeenCalled()
    }
  })

  it('两家时刻一样旧（冷门票没成交）：不换，一分钟里只比一次', async () => {
    const run = setup()
    run.state.now += 120_000
    for (let i = 0; i < 5; i++) expect(await run.last()).toBe(1531)
    expect(run.request).toHaveBeenCalledTimes(1)
    expect(run.sources.using().why).toBe('preferred')
  })
})
