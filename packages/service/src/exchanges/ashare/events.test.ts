// SPDX-License-Identifier: AGPL-3.0-only
// A 股事件日历 cn.events（#2699）：datacenter-web 五张报表的解析（单位：万股、万元换成股、元）、9201 是空、别的码失败，
// 一类失败其余照给并写进 incomplete、五类都失败才整张失败、停复牌逐日问。响应形状照 2026-12-06 实测的列名，数据是自己写的。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import { UpstreamError, type Provider } from '../http.ts'
import { createEvents, parseEventsPage, REPORTS } from './events.ts'
import { PreparingError } from './pools.ts'

// 2026-12-08（周二）北京时间 10:00：窗口 12-07..12-20，停复牌问 12-07、12-08、12-09。
const NOW = Date.parse('2026-12-08T10:00:00+08:00')

const page = (data: unknown[]) => ({ code: 0, success: true, result: { pages: 1, data, count: data.length } })
const EMPTY = { code: 9201, success: false, result: null, message: 'empty' }

const ROWS: Record<string, unknown[]> = {
  [REPORTS.unlock]: [
    {
      SECURITY_CODE: '688576',
      SECURITY_NAME_ABBR: 'Sample Unlock',
      FREE_DATE: '2026-12-12 00:00:00',
      CURRENT_FREE_SHARES: 3532.4653,
      LIFT_MARKET_CAP: 108446.68471,
      FREE_RATIO: 1.093015259107,
      FREE_SHARES_TYPE: 'Type A',
    },
    // B 股认不出交易所：跳过。
    { SECURITY_CODE: '900948', SECURITY_NAME_ABBR: 'B share', FREE_DATE: '2026-12-08 00:00:00' },
  ],
  [REPORTS.ipo]: [
    {
      SECURITY_CODE: '301639',
      SECURITY_NAME: 'Sample IPO',
      APPLY_DATE: '2026-12-10 00:00:00',
      BALLOT_NUM_DATE: '2026-12-14 00:00:00',
      LISTING_DATE: null,
      ISSUE_PRICE: null,
    },
  ],
  [REPORTS.dividend]: [
    {
      SECURITY_CODE: '600765',
      SECURITY_NAME_ABBR: 'Sample Dividend',
      EQUITY_RECORD_DATE: '2026-12-04 00:00:00',
      EX_DIVIDEND_DATE: '2026-12-07 00:00:00',
      PRETAX_BONUS_RMB: 0.5714,
      BONUS_IT_RATIO: null,
      IMPL_PLAN_PROFILE: 'plan',
    },
  ],
  [REPORTS.earnings]: [
    {
      SECURITY_CODE: '000002',
      SECURITY_NAME_ABBR: 'Sample Earnings',
      APPOINT_PUBLISH_DATE: '2026-12-09 00:00:00',
      REPORT_DATE: '2026-12-31 00:00:00',
    },
  ],
  [REPORTS.suspension]: [
    {
      SECURITY_CODE: '688496',
      SECURITY_NAME_ABBR: '*ST Sample',
      SUSPEND_START_DATE: '2026-09-11 00:00:00',
      PREDICT_RESUME_DATE: '2026-12-11 00:00:00',
      SUSPEND_REASON: 'reason',
    },
  ],
}

/** 假请求口：按 reportName 回表；fail 里的报表回错误码。记下问过的地址。 */
function fake(fail: readonly string[] = [], reports = ROWS): Provider & { urls: string[] } {
  const urls: string[] = []
  return {
    urls,
    async request(url, parse) {
      urls.push(url)
      const report = new URL(url).searchParams.get('reportName')!
      const body = fail.includes(report)
        ? { code: 500, message: 'boom' }
        : reports[report]
          ? page(reports[report])
          : EMPTY
      return parse(new TextEncoder().encode(JSON.stringify(body)))
    },
    optional: () => Promise.resolve(null),
    health: () => ({ state: 'ok', failures: 0, reason: null, until: 0 }),
    rate: () => ({
      rpm: null,
      burst: 1,
      tokens: 1,
      queued: 0,
      inflight: 0,
      oldestWaitMs: null,
      etaMs: 0,
      cooling: null,
      minute: { sent: 0, limited: 0, rejected: 0, remaining: null },
    }),
  }
}

describe('cn.events 的解析', () => {
  it('9201 是空页；别的码与没有 result 是失败', () => {
    expect(parseEventsPage('R', EMPTY)).toEqual({ rows: [], pages: 0 })
    expect(() => parseEventsPage('R', { code: 500, message: 'x' })).toThrow(UpstreamError)
    expect(() => parseEventsPage('R', { code: 0, result: null })).toThrow(UpstreamError)
  })

  it('五类归一：万股、万元换成股、元；周六的解禁顺延到周一；停牌日在窗口外只出复牌；认不出的代码跳过', async () => {
    const events = createEvents(fake(), { now: () => NOW })
    const table = await events.query(undefined)
    const by = (id: string) => table.rows.find((row) => row.id === id)
    expect(by('unlock:688576.XSHG:2026-12-12')).toMatchObject({
      tradeDate: '2026-12-14',
      shifted: true,
      shares: 35_324_653,
      value: 1_084_466_847,
      ratio: 1.093015259107,
      tier: 'large',
    })
    expect(by('ipoApply:301639.XSHE:2026-12-10')).toMatchObject({ value: null, category: 'ipo' })
    expect(by('ipoBallot:301639.XSHE:2026-12-14')).toBeDefined()
    expect(by('dividendEx:600765.XSHG:2026-12-07')).toMatchObject({ value: 0.5714, unit: 'CNY' })
    // 股权登记日 12-04 在窗口之前：不出。
    expect(by('dividendRecord:600765.XSHG:2026-12-04')).toBeUndefined()
    expect(by('earnings:000002.XSHE:2026-12-09')).toMatchObject({ period: '2026-12-31' })
    expect(by('resume:688496.XSHG:2026-12-11')).toBeDefined()
    expect(by('suspend:688496.XSHG:2026-09-11')).toBeUndefined()
    expect(table.rows.some((row) => String(row.symbol).startsWith('900948'))).toBe(false)
    expect(table.source.incomplete).toBeUndefined()
    // asOf 是定锚的那一刻：界面没选交易日时按它的北京日期定锚，跟服务取的两周是同一天。
    expect(table.asOf).toBe(NOW)
  })

  it('停复牌逐日问到下一个交易日：周一、周二、周三三天', async () => {
    const provider = fake()
    await createEvents(provider, { now: () => NOW }).query(undefined)
    const days = provider.urls
      .map((url) => new URL(url).searchParams)
      .filter((params) => params.get('reportName') === REPORTS.suspension)
      .map((params) => /DATETIME='([\d-]+)'/.exec(params.get('filter')!)![1])
    expect(days).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
  })

  it('一类失败：其余照给，incomplete 写哪一类；五类都失败才整张失败', async () => {
    const table = await createEvents(fake([REPORTS.suspension]), { now: () => NOW }).query(undefined)
    expect(table.rows.some((row) => row.category === 'unlock')).toBe(true)
    expect(table.rows.some((row) => row.category === 'suspension')).toBe(false)
    expect(table.source.incomplete).toMatch(/RPT_CUSTOM_SUSPEND_DATA_INTERFACE/)
    await expect(
      createEvents(fake(Object.values(REPORTS)), { now: () => NOW }).query(undefined),
    ).rejects.toBeInstanceOf(UpstreamError)
  })
})

/** 假请求口的变体：每次请求都等 gate 放行；放行前问过的次数记在 asked 里。 */
function gated(inner: Provider) {
  let open!: () => void
  const gate = new Promise<void>((resolve) => (open = resolve))
  const provider: Provider & { asked: number } = {
    ...inner,
    asked: 0,
    async request(url, parse, options) {
      provider.asked++
      await gate
      return inner.request(url, parse, options)
    },
  }
  return { provider, open }
}

describe('cn.events 第一次取要排队，等得久就答「还在取」', () => {
  it('超过等待时间还没取完：答 preparing 带进度，不是失败；取完后同一次的结果直接给', async () => {
    const { provider, open } = gated(fake())
    const events = createEvents(provider, { now: () => NOW, waitMs: 20 })
    const first = await events.query(undefined).catch((error: unknown) => error)
    expect(first).toBeInstanceOf(PreparingError)
    expect(first).toMatchObject({ reason: { code: 'preparing', progress: { done: 0, total: 5 } } })
    // 界面隔几秒再问：还没放行，仍是「还在取」，不再起第二遍上游请求。
    const asked = provider.asked
    await expect(events.query(undefined)).rejects.toBeInstanceOf(PreparingError)
    expect(provider.asked).toBe(asked)
    open()
    const table = await events.query(undefined)
    expect(table.rows.some((row) => row.category === 'unlock')).toBe(true)
  })

  it('服务启动时先取好：用户第一次问就有，不用等', async () => {
    const provider = fake()
    const events = createEvents(provider, { now: () => NOW, waitMs: 20 })
    events.warm()
    await expect.poll(() => provider.urls.length).toBeGreaterThan(5)
    const asked = provider.urls.length
    const table = await events.query(undefined)
    expect(table.rows.length).toBeGreaterThan(0)
    expect(provider.urls).toHaveLength(asked)
  })

  it('真断了（五类都失败）照实报失败，不写成还在取', async () => {
    const events = createEvents(fake(Object.values(REPORTS)), { now: () => NOW, waitMs: 1000 })
    await expect(events.query(undefined)).rejects.not.toBeInstanceOf(PreparingError)
  })

  it('缓存过期后重取得慢：先给上一次取到的，不回到空态', async () => {
    let clock = NOW
    const slow = { hold: null as Promise<void> | null }
    const inner = fake()
    const provider: Provider = {
      ...inner,
      async request(url, parse, options) {
        if (slow.hold) await slow.hold
        return inner.request(url, parse, options)
      },
    }
    const events = createEvents(provider, { now: () => clock, waitMs: 20 })
    const before = await events.query(undefined)
    clock += 31 * 60_000
    slow.hold = new Promise(() => {})
    expect(await events.query(undefined)).toBe(before)
  })
})

it('盘中目录只增补底包后已经上市的证券，不把申购、未来上市或发行价当行情', async () => {
  const today = '2026-12-08'
  const item = { SECURITY_CODE: '301639', SECURITY_NAME: 'IPO', ISSUE_PRICE: 12, APPLY_DATE: today }
  const upstream = fake([], {
    [REPORTS.ipo]: [
      { ...item, LISTING_DATE: today },
      { ...item, LISTING_DATE: today },
      { ...item, SECURITY_CODE: '301640', LISTING_DATE: '2026-12-09' },
      { ...item, SECURITY_CODE: '301641', LISTING_DATE: '2026-12-07' },
      { ...item, SECURITY_CODE: '301642', LISTING_DATE: null },
    ],
  })
  const events = createEvents(upstream, { now: () => NOW })
  const listings = await events.listingsSince('2026-12-07')
  expect(listings).toEqual([{ symbol: '301639.XSHE', name: 'IPO' }])
  expect(await events.listingsSince(today)).toEqual([])
  await events.listingsSince('2026-12-07')
  expect(upstream.urls).toHaveLength(1)
  expect(new URL(upstream.urls[0]).searchParams.get('filter')).toContain('LISTING_DATE')
})
