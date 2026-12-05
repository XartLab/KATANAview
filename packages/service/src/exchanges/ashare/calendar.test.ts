// SPDX-License-Identifier: AGPL-3.0-only
// A 股事件日历 cn.calendar（#2711）：六类报表的请求（报表名、过滤）、列换成标准字段与单位、只收 A 股、取消的股东大会不出、
// 一类取不到别的照出并写进 incomplete、六类都取不到才失败、往日回放按公告日做 PIT。响应形状照 2026-12-06 实测的列名，数据是自己写的，不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { createProvider, UpstreamError } from '../http.ts'
import { calendarMissing } from '@katanaview/market/cn-calendar'
import { createCalendar } from './calendar.ts'

/** 2026-12-04（周五）北京时间 20:00。 */
const NOW = Date.parse('2026-12-04T12:00:00Z')
const ok = (data: unknown[]) => ({
  code: 0,
  message: 'ok',
  success: true,
  result: { pages: 1, count: data.length, data },
})
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const cp = (...points: number[]) => String.fromCodePoint(...points)

const ROWS: Record<string, unknown[]> = {
  RPTA_APP_IPOAPPLY: [
    {
      SECURITY_CODE: '301639',
      SECURITY_NAME_ABBR: 'Newco',
      APPLY_CODE: '301639',
      APPLY_DATE: '2026-12-10 00:00:00',
      LISTING_DATE: null,
      ISSUE_PRICE: 20,
      ISSUE_NUM: 2000,
      TOTAL_RAISE_FUNDS: null,
      SECURITY_TYPE_CODE: '058001001',
    },
  ],
  RPT_LIFT_STAGE: [
    {
      SECURITY_CODE: '300249',
      SECURITY_NAME_ABBR: 'Unlocker',
      FREE_DATE: '2026-12-11 00:00:00',
      CURRENT_FREE_SHARES: 1000,
      LIFT_MARKET_CAP: 12000,
      FREE_RATIO: 0.25,
      FREE_SHARES_TYPE: 'Placement',
      SECURITY_TYPE_CODE: '058001001',
    },
    // B 股（类型码不是 A 股）：不收。
    { SECURITY_CODE: '900948', FREE_DATE: '2026-12-11 00:00:00', SECURITY_TYPE_CODE: '058001002' },
  ],
  RPT_PUBLIC_BS_APPOIN: [],
  RPT_SHAREBONUS_DET: [
    {
      SECURITY_CODE: '000887',
      SECURITY_NAME_ABBR: 'Payer',
      IMPL_PLAN_PROFILE: '10 for 0.5',
      EQUITY_RECORD_DATE: '2026-12-07 00:00:00',
      EX_DIVIDEND_DATE: '2026-12-08 00:00:00',
      NOTICE_DATE: '2026-12-01 00:00:00',
      SECURITY_TYPE_CODE: '058001001',
    },
  ],
  RPT_GENERALMEETING_DETAIL: [
    {
      SECURITY_CODE: '603333',
      SECURITY_NAME_ABBR: 'Meeter',
      MEETING_TITLE: 'EGM 6',
      START_ADJUST_DATE: '2026-12-07 00:00:00',
      NOTICE_DATE: '2026-11-21 00:00:00',
      GM_STATE_NAME: 'ok',
    },
    {
      SECURITY_CODE: '600764',
      SECURITY_NAME_ABBR: 'Cancelled',
      MEETING_TITLE: 'EGM 4',
      START_ADJUST_DATE: '2026-12-08 00:00:00',
      NOTICE_DATE: '2026-11-21 00:00:00',
      GM_STATE_NAME: cp(0x5df2, 0x53d6, 0x6d88),
    },
  ],
  RPT_CUSTOM_SUSPEND_DATA_INTERFACE: [
    {
      SECURITY_CODE: '920023',
      SECURITY_NAME_ABBR: 'Halted',
      SUSPEND_START_DATE: '2026-12-07 00:00:00',
      PREDICT_RESUME_DATE: '2026-12-08 00:00:00',
      SUSPEND_REASON: 'Notice',
      SECURITY_TYPE_CODE: '058001001',
    },
    // 很早就停、复牌日没写：不是窗口里的事件。
    { SECURITY_CODE: '002717', SUSPEND_START_DATE: '2026-10-13 00:00:00', PREDICT_RESUME_DATE: null },
  ],
}

function make(failing: readonly string[] = [], now: number | (() => number) = NOW) {
  const urls: URL[] = []
  const fetch = (async (input: string | URL) => {
    const url = new URL(String(input))
    urls.push(url)
    const report = url.searchParams.get('reportName') ?? ''
    if (failing.includes(report)) return json({ code: 500, message: 'busy', result: null })
    return json(ok(ROWS[report] ?? []))
  }) as typeof globalThis.fetch
  const provider = createProvider({ name: 'dc', gapMs: 0, fetch, sleep: async () => {}, failLimit: 100 })
  return {
    urls,
    calendar: createCalendar(provider, {
      url: 'https://dc.test/get',
      now: typeof now === 'function' ? now : () => now,
    }),
  }
}

describe('A 股事件日历（东方财富数据中心）', () => {
  it('六类各查各的：报表名、按事件日过滤窗口；停复牌带 DATETIME', async () => {
    const { urls, calendar } = make()
    await calendar.query(undefined, 14)
    const filters = urls.map((url) => `${url.searchParams.get('reportName')} ${url.searchParams.get('filter')}`)
    expect(filters).toContain("RPTA_APP_IPOAPPLY (APPLY_DATE>='2026-12-04')(APPLY_DATE<='2026-12-18')")
    expect(filters).toContain("RPTA_APP_IPOAPPLY (LISTING_DATE>='2026-12-04')(LISTING_DATE<='2026-12-18')")
    expect(filters).toContain("RPT_LIFT_STAGE (FREE_DATE>='2026-12-04')(FREE_DATE<='2026-12-18')")
    expect(filters).toContain("RPT_SHAREBONUS_DET (EX_DIVIDEND_DATE>='2026-12-04')(EX_DIVIDEND_DATE<='2026-12-18')")
    expect(
      filters.some(
        (item) => item.startsWith('RPT_CUSTOM_SUSPEND_DATA_INTERFACE') && item.includes("(DATETIME='2026-12-04')"),
      ),
    ).toBe(true)
  })

  it('列换成标准字段与单位：万股、万元乘一万，亿元乘一亿，解禁前流通股按占比反推，占比是 %', async () => {
    const { calendar } = make()
    const table = await calendar.query(undefined, 14)
    const byId = new Map(table.rows.map((row) => [row.id, row]))
    expect(byId.get('unlock:300249.XSHE:2026-12-11')).toMatchObject({
      shares: 10_000_000,
      amount: 120_000_000,
      floatShares: 40_000_000,
      floatRatio: 25,
      noticeDate: null,
      detail: 'Placement',
    })
    // 募资额那列没填：按发行股数 × 发行价算。
    expect(byId.get('ipoSubscribe:301639.XSHE:2026-12-10')).toMatchObject({
      shares: 20_000_000,
      price: 20,
      amount: 400_000_000,
      detail: '301639',
    })
    expect(byId.get('dividendRecord:000887.XSHE:2026-12-07')).toMatchObject({ noticeDate: '2026-12-01' })
    expect(byId.get('exDividend:000887.XSHE:2026-12-08')).toMatchObject({ noticeDate: '2026-12-01' })
    expect(byId.get('suspend:920023.BJSE:2026-12-07')).toMatchObject({ detail: 'Notice' })
    expect(byId.get('resume:920023.BJSE:2026-12-08')).toBeDefined()
    // 不收的：B 股、取消的股东大会、窗口外的老停牌。
    expect(table.rows.some((row) => String(row.symbol).startsWith('900948'))).toBe(false)
    expect(table.rows.some((row) => row.name === 'Cancelled')).toBe(false)
    expect(table.rows.some((row) => String(row.symbol).startsWith('002717'))).toBe(false)
    expect(table.source.incomplete).toBeUndefined()
  })

  it('一类取不到：别的照出，incomplete 写缺哪一类；六类都取不到才失败', async () => {
    const partial = await make(['RPT_LIFT_STAGE']).calendar.query(undefined, 14)
    expect(partial.rows.some((row) => row.kind === 'unlock')).toBe(false)
    expect(partial.rows.some((row) => row.kind === 'meeting')).toBe(true)
    expect(partial.source.incomplete).toMatch(/lock-up expiries unavailable/)
    // 界面读得出是哪一类没取到（药丸标取数失败，不画成 0 件）。
    expect(calendarMissing(partial.source.incomplete)).toEqual(['unlock'])
    expect(
      calendarMissing((await make(['RPTA_APP_IPOAPPLY']).calendar.query(undefined, 14)).source.incomplete),
    ).toEqual(['ipoSubscribe', 'ipoListing'])
    const all = Object.keys(ROWS)
    await expect(make(all).calendar.query(undefined, 14)).rejects.toBeInstanceOf(UpstreamError)
  })

  it('往日回放按公告日：没有公告日的只出当天的，公告日在回放日之后的不出', async () => {
    // 站在 2026-12-07 看，但「今天」是 12-09：分红的公告日 12-01 在之前，登记日 12-07、除权日 12-08 都出；
    // 解禁、新股没有公告日，事件日在 12-07 之后，不出；停牌是当天（12-07）出，复牌（12-08）不出。
    const { calendar } = make([], Date.parse('2026-12-09T12:00:00Z'))
    const table = await calendar.query('2026-12-07', 14)
    const ids = table.rows.map((row) => row.id)
    expect(ids).toContain('dividendRecord:000887.XSHE:2026-12-07')
    expect(ids).toContain('exDividend:000887.XSHE:2026-12-08')
    expect(ids).toContain('suspend:920023.BJSE:2026-12-07')
    expect(ids).not.toContain('resume:920023.BJSE:2026-12-08')
    expect(ids).not.toContain('unlock:300249.XSHE:2026-12-11')
    expect(ids).not.toContain('ipoSubscribe:301639.XSHE:2026-12-10')
    // 同一个窗口实时（今天就是 12-07）看：都出。
    const live = await make([], Date.parse('2026-12-07T12:00:00Z')).calendar.query('2026-12-07', 14)
    expect(live.rows.map((row) => row.id)).toContain('unlock:300249.XSHE:2026-12-11')
  })

  it('跨午夜：午夜前取的实时表进了缓存，午夜后回放同一天照样按公告日过滤（#2718 Codex P2）', async () => {
    let at = Date.parse('2026-12-07T15:55:00Z') // 北京时间 12-07 23:55
    const { urls, calendar } = make([], () => at)
    const live = await calendar.query(undefined, 14)
    expect(live.rows.map((row) => row.id)).toContain('unlock:300249.XSHE:2026-12-11')
    const requests = urls.length
    at = Date.parse('2026-12-07T16:03:00Z') // 北京时间 12-08 00:03，缓存还在有效期里
    const replay = await calendar.query('2026-12-07', 14)
    expect(urls.length).toBe(requests)
    const ids = replay.rows.map((row) => row.id)
    expect(ids).not.toContain('unlock:300249.XSHE:2026-12-11')
    expect(ids).not.toContain('ipoSubscribe:301639.XSHE:2026-12-10')
    expect(ids).toContain('dividendRecord:000887.XSHE:2026-12-07')
  })
})
