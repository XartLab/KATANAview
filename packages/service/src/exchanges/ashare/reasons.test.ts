// SPDX-License-Identifier: AGPL-3.0-only
// 涨停原因 cn.limitUpReasons（#447）：同花顺涨停池的解析（单位、时间、空着的列）、上游拿别的日子顶上、错误码与格式不对、分页，
// 以及整个连接器打在假上游上取一次。响应形状照 2026-10-23 在 AU-5090 核对的真接口，数据是自己写的。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { WireError, type ServiceClock } from '@katanaview/market/wire'
import { startFakeAshare } from '../../dev/fake-ashare.ts'
import { createProvider, UpstreamError } from '../http.ts'
import { ashareAdapter } from './index.ts'
import { createThs, parseThsPage } from './ths.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const EVENING = utc('2026-10-22T12:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }

/** 2026-10-22 北京时间 hh:mm:ss 的 Unix 秒（字符串，照上游）。 */
const seconds = (time: string) => String(utc(`2026-10-22T${time}`) / 1000 - 8 * 3600)

const ROW = {
  open_num: 6,
  first_limit_up_time: seconds('09:59:26'),
  last_limit_up_time: seconds('10:35:50'),
  code: '603838',
  limit_up_type: '换手板',
  order_volume: 6600.0,
  is_new: 0,
  limit_up_suc_rate: 0.6521739130434783,
  currency_value: 4710635500.0,
  market_id: 17,
  is_again_limit: 1,
  change_rate: 10.0149,
  turnover_rate: 3.6454,
  reason_type: '日用陶瓷+锆钛精炼+摘帽',
  order_amount: 97152.0,
  high_days: '首板',
  name: '四通股份',
  high_days_value: 65537,
  change_tag: 'LIMIT_BACK',
  market_type: 'HS',
  latest: 14.72,
  time_preview: [-2.8, 10.0149],
}

const page = (info: unknown[], extra: { date?: string; count?: number } = {}) => ({
  status_code: 0,
  status_msg: 'success',
  data: {
    page: { limit: 200, total: info.length, count: extra.count ?? (info.length ? 1 : 0), page: info.length ? 1 : 0 },
    info,
    limit_up_count: { today: { num: info.length, history_num: 0, rate: null, open_num: 0 } },
    date: extra.date ?? '20261022',
    msg: null,
    trade_status: { id: 'non_trading_day', name: '非交易日' },
  },
})

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

describe('同花顺涨停池的解析', () => {
  it('列：原因原样、封板时间秒换毫秒、封板成功率换百分比、封单额是元；没开过板的 open_num 空着，不填 0', () => {
    const result = parseThsPage(
      '2026-10-22',
      page([ROW, { ...ROW, code: '300839', open_num: null, limit_up_suc_rate: null }]),
    )
    expect(result).toEqual({
      kind: 'rows',
      pages: 1,
      rows: [
        {
          symbol: '603838@sse',
          name: '四通股份',
          price: 14.72,
          changePercent: 10.0149,
          reasons: '日用陶瓷+锆钛精炼+摘帽',
          boardType: '换手板',
          streakLabel: '首板',
          firstSealedAt: utc('2026-10-22T01:59:26'),
          lastSealedAt: utc('2026-10-22T02:35:50'),
          opens: 6,
          sealAmount: 97152,
          turnoverRate: 3.6454,
          sealSuccessRate: 65.22,
        },
        expect.objectContaining({ symbol: '300839@szse', opens: null, sealSuccessRate: null }),
      ],
    })
  })

  it('休市日是 0 行的正常结果；data.date 对不上、或者有一行首封不在那天，是上游拿别的日子顶上', () => {
    expect(parseThsPage('2026-10-24', page([], { date: '20261024' }))).toEqual({ kind: 'rows', rows: [], pages: 0 })
    expect(parseThsPage('2026-10-21', page([ROW]))).toEqual({ kind: 'otherDay', date: '20261022' })
    expect(parseThsPage('2026-10-21', page([ROW], { date: '20261021' }))).toEqual({
      kind: 'otherDay',
      date: '2026-10-22',
    })
  })

  it('错误码（日期太早时回 -1）是失败；没有 data、代码认不出、没有首封时间是格式变了', () => {
    const failure = (payload: unknown) => {
      try {
        parseThsPage('2026-10-22', payload)
      } catch (error) {
        expect(error).toBeInstanceOf(UpstreamError)
        return (error as UpstreamError).failure
      }
      throw new Error('should have thrown')
    }
    expect(failure({ status_code: -1, status_msg: 'date参数不合法' })).toBe('error')
    expect(failure({ status_code: 0, status_msg: 'success' })).toBe('format_changed')
    expect(failure(page([{ ...ROW, code: '999999' }]))).toBe('format_changed')
    expect(failure(page([{ ...ROW, first_limit_up_time: '' }]))).toBe('format_changed')
  })

  it('一页一页取完：page.count 是总页数', async () => {
    const urls: string[] = []
    const fetch = (async (input: string | URL) => {
      const url = new URL(input.toString())
      urls.push(url.searchParams.get('page')!)
      return json(page([{ ...ROW, code: url.searchParams.get('page') === '1' ? '603838' : '300839' }], { count: 2 }))
    }) as typeof globalThis.fetch
    const ths = createThs(createProvider({ name: 'ths', gapMs: 0, fetch, sleep: async () => {} }), 'https://ths.test')
    const result = await ths.limitUpPool('2026-10-22')
    expect(urls).toEqual(['1', '2'])
    expect(result.kind === 'rows' && result.rows.map((row) => row.symbol)).toEqual(['603838@sse', '300839@szse'])
  })
})

describe('连接器', () => {
  it('取当天收盘后的涨停原因；上游拿别的日子顶上时报 non_trading_day，不冒充', async () => {
    const fake = await startFakeAshare({ now: () => EVENING })
    try {
      const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
      const table = await source.query!('cn.limitUpReasons', {}, signal)
      expect(table.source).toEqual({ provider: 'ths', fallback: false })
      expect(table.asOf).toBe(utc('2026-10-22T07:00:00'))
      expect(table.rows.map((row) => [row.symbol, row.reasons, row.opens])).toEqual([
        ['600519@sse', 'Liquor+Price hike', null],
        ['300750@szse', 'Solid-state battery+Q3 growth', 2],
      ])
      expect(fake.requests.filter((path) => path.startsWith('/ths/'))).toHaveLength(1)

      const stale = (async () => json(page([ROW], { date: '20261022' }))) as unknown as typeof globalThis.fetch
      const other = ashareAdapter({ fetch: stale, now: () => EVENING }).open(clock)
      const error = await other.query!('cn.limitUpReasons', { date: '2026-10-21' }, signal).catch((caught) => caught)
      expect(error).toBeInstanceOf(WireError)
      expect((error as WireError).reason?.code).toBe('non_trading_day')
    } finally {
      await fake.close()
    }
  })
})
