// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据源的「重新检测」（#2784）：声明了的能力逐个真取、没声明的不取；失败记错误原文与建议；非交易时段的实时行情只验连通；
// 日志新的在前、有上限；上次成功在后来的失败里留着；同一个源同时只跑一次；有数据目录时重启后记录还在；管理接口只给 ui。不连外网。
import { mkdtemp, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { WireError } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createAshareProbeAdmin } from './probe-admin.ts'
import { ashareTrading, createAshareProbe, PROBE_LOG_LIMIT, type ProbeReport } from './probe.ts'
import type { AshareCapabilityId, AshareProvider, AshareProviderSource } from './routing.ts'

/** 2026-10-23（周五）北京时间 10:00，连续竞价里。 */
const TRADING = Date.parse('2026-10-23T02:00:00Z')
/** 同一天北京时间 20:00，收盘后。 */
const EVENING = Date.parse('2026-10-23T12:00:00Z')

const clockAt = (at: { now: number }): ServiceClock => ({ now: () => at.now, every: () => () => {} })

function provider(
  id: string,
  provides: readonly AshareCapabilityId[],
  source: Partial<AshareProviderSource>,
  extra: Partial<AshareProvider> = {},
): AshareProvider & { opened: number } {
  const self = {
    id,
    name: `Source ${id}`,
    provides,
    opened: 0,
    open: () => {
      self.opened += 1
      return source as AshareProviderSource
    },
    ...extra,
  }
  return self
}

const okSource: Partial<AshareProviderSource> = {
  directory: async () => ({
    instruments: [{ ref: '600519.XSHG' }, { ref: '000001.XSHE' }] as never,
    quotes: new Map(),
  }),
  feed: {
    getBars: async (request) =>
      Array.from({ length: request.limit }, (_, index) => ({
        time: index,
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: 1,
      })),
    subscribeBars: () => () => {},
  },
  factors: async () => [{ time: 0, factor: 1 }],
  subscribeQuotes: (refs, onQuotes) => {
    onQuotes(new Map(refs.map((ref) => [ref, {} as never])))
    return () => {}
  },
}

const row = (report: ProbeReport, id: string) => report.rows.find((item) => item.id === id)!

describe('A 股交易时段', () => {
  it('交易日 09:30–11:30、13:00–15:00 算在里面；收盘后、周末不算', () => {
    expect(ashareTrading(TRADING)).toBe(true)
    expect(ashareTrading(EVENING)).toBe(false)
    expect(ashareTrading(Date.parse('2026-10-24T02:00:00Z'))).toBe(false)
  })
})

describe('检测', () => {
  it('声明了的能力逐个真取，写取到了什么与耗时；没声明的不取、行上写原因；交易时段里行情不标只验连通', async () => {
    const at = { now: TRADING }
    const sim = provider('sim', ['directory', 'bars.daily', 'adjustFactors', 'quotes'], okSource)
    const probe = createAshareProbe({ providers: () => [sim], clock: clockAt(at) })
    const report = (await probe.run('sim'))!
    expect(report.rows.map((item) => item.id)).toEqual([
      'directory',
      'bars.daily',
      'adjustFactors',
      'quotes',
      'bars.minute',
      'depth5',
      'financials',
    ])
    expect(row(report, 'directory').last).toMatchObject({ outcome: 'ok', detail: { values: { count: 2 } } })
    expect(row(report, 'bars.daily').last).toMatchObject({
      outcome: 'ok',
      detail: { values: { count: 5, interval: 'D' } },
    })
    expect(row(report, 'quotes').last?.connectivityOnly).toBeUndefined()
    expect(row(report, 'bars.minute')).toMatchObject({
      supported: false,
      last: null,
      reason: { code: 'source_unsupported' },
    })
    expect(report.log.map((item) => item.dataset)).toEqual(['quotes', 'adjustFactors', 'bars.daily', 'directory'])
    expect(report.checkedAt).toBe(TRADING)
    expect(report.sample).toBe('600519.XSHG')
    expect(sim.opened).toBe(1)
  })

  it('财务报表（#3021）：取样本品种的报表，写几期；一期都没有算没成', async () => {
    const at = { now: TRADING }
    let rows = [{ periodEnd: 1 }, { periodEnd: 2 }]
    const fin = provider('fin', ['financials'], {
      financials: async (params) =>
        ({ dataset: 'cn.financials', rows: rows.map((item) => ({ ...item, ...params })) }) as never,
    })
    const probe = createAshareProbe({ providers: () => [fin], clock: clockAt(at) })
    const first = (await probe.run('fin'))!
    expect(row(first, 'financials').last).toMatchObject({
      outcome: 'ok',
      detail: { id: 'service.ashare.probe.detail.financials', values: { count: 2 } },
    })
    rows = []
    const second = (await probe.run('fin'))!
    expect(row(second, 'financials').last).toMatchObject({ outcome: 'failed' })
    expect(row(second, 'financials').last?.error).toContain('600519.XSHG')
  })

  it('非交易时段的实时行情只验连通：取到一次快照就算通，结果上标出来', async () => {
    const at = { now: EVENING }
    const sim = provider('sim', ['quotes'], okSource)
    const report = (await createAshareProbe({ providers: () => [sim], clock: clockAt(at) }).run('sim'))!
    expect(row(report, 'quotes').last).toMatchObject({
      outcome: 'ok',
      connectivityOnly: true,
      detail: { id: 'service.ashare.probe.detail.offHours' },
    })
  })

  it('失败记错误原文与建议；之后的失败不抹掉上次成功的时刻', async () => {
    const at = { now: TRADING }
    let fail = false
    const flaky = provider('flaky', ['bars.daily'], {
      feed: {
        getBars: async () => {
          if (fail) throw new WireError('source_error', '腾讯行情 HTTP 429：限频，暂停到 10:05', undefined)
          return [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }]
        },
        subscribeBars: () => () => {},
      },
    })
    const probe = createAshareProbe({ providers: () => [flaky], clock: clockAt(at) })
    await probe.run('flaky')
    fail = true
    at.now = TRADING + 60_000
    const report = (await probe.run('flaky'))!
    expect(row(report, 'bars.daily')).toMatchObject({
      lastOkAt: TRADING,
      last: {
        outcome: 'failed',
        at: TRADING + 60_000,
        error: '腾讯行情 HTTP 429：限频，暂停到 10:05',
        hint: { id: 'service.ashare.probe.hint.rate' },
      },
    })
    expect(report.log.map((item) => item.outcome)).toEqual(['failed', 'ok'])
  })

  it('没就绪的源照样检测：原因就是这一项的错误原文，建议是去配好', async () => {
    const tdx = provider('tdx', ['bars.daily'], okSource, {
      unavailable: () => ({ code: 'not_configured', text: 'no vipdoc path' }),
    })
    const report = (await createAshareProbe({ providers: () => [tdx], clock: clockAt({ now: TRADING }) }).run('tdx'))!
    expect(row(report, 'bars.daily')).toMatchObject({
      supported: true,
      reason: { code: 'not_configured' },
      last: { outcome: 'failed', error: 'no vipdoc path', hint: { id: 'service.ashare.probe.hint.config' } },
    })
    expect(tdx.opened).toBe(0)
  })

  it('取数一直不回就在时间上限里失败（订阅类等不到第一份推送也是），不把检测挂住', async () => {
    const at = { now: TRADING }
    const stuck = provider('stuck', ['adjustFactors'], { factors: () => new Promise(() => {}) })
    const probe = createAshareProbe({ providers: () => [stuck], clock: clockAt(at) })
    const { vi } = await import('vite-plus/test')
    vi.useFakeTimers()
    try {
      const running = probe.run('stuck')
      await vi.advanceTimersByTimeAsync(30_000)
      const report = (await running)!
      expect(row(report, 'adjustFactors').last).toMatchObject({
        outcome: 'failed',
        error: 'no data within 30000 ms',
        hint: { id: 'service.ashare.probe.hint.timeout' },
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('自带的检测（内置的龙虎榜）排在六项能力后面，限频照它自己写的', async () => {
    const builtin = provider('ashare', [], okSource, {
      probes: [
        {
          id: 'cn.dragonTiger',
          label: { id: 'x', message: '龙虎榜' },
          limits: { rpm: 50, batch: null },
          run: async () => '3 rows',
        },
      ],
      limits: { quotes: { rpm: 400, batch: 50 } },
    })
    const report = (await createAshareProbe({ providers: () => [builtin], clock: clockAt({ now: TRADING }) }).run(
      'ashare',
    ))!
    expect(report.rows.at(-1)).toMatchObject({
      id: 'cn.dragonTiger',
      limits: { rpm: 50, batch: null },
      last: { outcome: 'ok', detail: '3 rows' },
    })
    expect(row(report, 'quotes').limits).toEqual({ rpm: 400, batch: 50 })
    expect(row(report, 'directory').limits).toEqual({ rpm: null, batch: null })
  })

  it('日志新的在前，最多留 PROBE_LOG_LIMIT 条', async () => {
    const sim = provider('sim', ['directory', 'bars.daily', 'adjustFactors', 'quotes'], okSource)
    const probe = createAshareProbe({ providers: () => [sim], clock: clockAt({ now: TRADING }) })
    for (let index = 0; index < PROBE_LOG_LIMIT / 4 + 3; index += 1) await probe.run('sim')
    expect(probe.report('sim')!.log).toHaveLength(PROBE_LOG_LIMIT)
  })

  it('同一个源正在检测时再点一次，等那一次，不另起', async () => {
    let calls = 0
    let release = () => {}
    const slow = provider('slow', ['adjustFactors'], {
      factors: () => {
        calls += 1
        return new Promise((resolve) => (release = () => resolve([])))
      },
    })
    const probe = createAshareProbe({ providers: () => [slow], clock: clockAt({ now: TRADING }) })
    const first = probe.run('slow')
    const second = probe.run('slow')
    await Promise.resolve()
    expect(probe.report('slow')!.running).toBe(true)
    release()
    await Promise.all([first, second])
    expect(calls).toBe(1)
    expect(probe.report('slow')!.running).toBe(false)
  })

  it('没有这个源回 null', async () => {
    const probe = createAshareProbe({ providers: () => [], clock: clockAt({ now: TRADING }) })
    expect(probe.report('nope')).toBeNull()
    expect(await probe.run('nope')).toBeNull()
  })
})

describe('存盘', () => {
  let dir: string | null = null
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = null
  })

  it('有数据目录时检测记录存在 ashare/probe.json，重启（新建一个）读得回来', async () => {
    dir = await mkdtemp(join(tmpdir(), 'katana-probe-'))
    const sim = provider('sim', ['bars.daily'], okSource)
    const first = createAshareProbe({ providers: () => [sim], clock: clockAt({ now: TRADING }), dataDir: dir })
    await first.run('sim')
    // 写盘排在检测之后：等它落盘。
    const { readFile } = await import('node:fs/promises')
    await expect.poll(async () => readFile(join(dir!, 'ashare', 'probe.json'), 'utf8').catch(() => '')).toContain('sim')
    const again = createAshareProbe({ providers: () => [sim], clock: clockAt({ now: EVENING }), dataDir: dir })
    const report = again.report('sim')!
    expect(report.checkedAt).toBe(TRADING)
    expect(row(report, 'bars.daily').lastOkAt).toBe(TRADING)
    expect(report.log).toHaveLength(1)
  })
})

describe('管理接口', () => {
  const request = (method: string) => ({ method }) as IncomingMessage
  const sim = provider('sim', ['bars.daily'], okSource)
  const admin = createAshareProbeAdmin(createAshareProbe({ providers: () => [sim], clock: clockAt({ now: TRADING }) }))

  it('列源、读检测表、检测一次；不认识的源 404；别的路径不接', async () => {
    expect(await admin(request('GET'), '/ashare/probe', 'ui')).toEqual({
      status: 200,
      body: { sources: [{ id: 'sim', name: 'Source sim' }] },
    })
    expect((await admin(request('GET'), '/ashare/probe/sim', 'ui'))!.status).toBe(200)
    const ran = (await admin(request('POST'), '/ashare/probe/sim', 'ui'))!
    expect((ran.body as ProbeReport).log).toHaveLength(1)
    expect((await admin(request('POST'), '/ashare/probe/nope', 'ui'))!.status).toBe(404)
    expect((await admin(request('DELETE'), '/ashare/probe/sim', 'ui'))!.status).toBe(405)
    expect(await admin(request('GET'), '/ashare/routing', 'ui')).toBeNull()
  })

  it('只给 ui 角色：agent 一律 403', async () => {
    expect(await admin(request('GET'), '/ashare/probe', 'agent')).toEqual({ status: 403, body: { error: 'forbidden' } })
    expect((await admin(request('POST'), '/ashare/probe/sim', 'agent'))!.status).toBe(403)
  })
})
