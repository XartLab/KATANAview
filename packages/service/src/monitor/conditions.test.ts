// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { averageCrosses } from '@katanaview/alerts'
import type { Quote24h } from '@katanaview/market/instruments'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createManualClock } from '../dev/manual-clock.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createInboxStore } from '../inbox/store.ts'
import { createScope, type SourceAdapter } from '../sources.ts'
import { createMonitorService, type MonitorService } from './service.ts'

// 日涨跌幅与分时均价两类告警在服务里从头走到尾：模拟 A 股的行情、手动拨的时钟、没有页面。

const STOCK = '605990.XSHG'
const COIN = 'SIM1USDT-PERP.SIM'
const MINUTE = 60_000
const at = (clock: string) => Date.parse(`2026-10-08T${clock}:00+08:00`)
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

type Asked = { symbol: string; start?: number; end?: number }

type OnQuotes = (quotes: ReadonlyMap<string, Quote24h>) => void

function rig(
  options: { now?: number; manualQuotes?: boolean; dataDir?: string; info?: (info: SourceInfo) => SourceInfo } = {},
) {
  const clock = createManualClock(options.now ?? at('09:20'))
  const asked: Asked[] = []
  const state = { broken: false }
  /** 换掉模拟行情：自己推这只票的价与昨收。 */
  let push: ((price: number, prevClose: number) => void) | null = null
  // 同真实的 A 股公开源：没有逐笔。
  const sim = simAdapter({ barsOnly: true })
  const adapter: SourceAdapter = {
    ...sim,
    info: () => (options.info ?? ((info) => info))(sim.info()),
    open: (at) => {
      const source = sim.open(at)
      const feed = source.feed!
      return {
        ...source,
        ...(options.manualQuotes
          ? {
              subscribeQuotes: (_refs: readonly string[], onQuotes: OnQuotes) => {
                push = (last, prevClose) =>
                  onQuotes(new Map([[STOCK, { last, prevClose, changePercent: 0, quoteVolume: 0 }]]))
                return () => {}
              },
            }
          : {}),
        feed: {
          ...feed,
          getBars: (request) => {
            asked.push({ symbol: request.symbol, start: request.start, end: request.end })
            return state.broken ? Promise.reject(new Error('上游没回应')) : feed.getBars(request)
          },
        },
      }
    },
  }
  const scope = createScope([adapter], clock)
  const service: MonitorService = createMonitorService({
    scope,
    inbox: createInboxStore(),
    vault: createMemoryVault(),
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
  })
  cleanups.push(() => service.close())
  /** 拨到 to，一分钟一步，每步等取数与判定做完。 */
  const run = async (to: number) => {
    while (clock.now() < to) {
      clock.set(Math.min(to, clock.now() + MINUTE))
      await service.settled()
    }
  }
  const minutes = async () =>
    (await sim.open(clock).feed!.getBars({
      symbol: STOCK,
      interval: 'M1',
      start: at('09:00'),
      end: clock.now() - MINUTE,
      limit: 1440,
      signal: new AbortController().signal,
    }))!
  return {
    clock,
    service,
    run,
    asked,
    state,
    minutes,
    quote: (price: number, prevClose: number) => push?.(price, prevClose),
  }
}

const create = (service: MonitorService, action: object) => {
  const result = service.act({ type: 'create', ...action } as never)
  if (!result.ok) throw new Error(result.message.message)
  return result.id!
}

describe('分时均价类告警', () => {
  it('没有逐笔的数据源也判：一天里每次穿越各记一条，时刻、价与均价都是走完那一分钟的', async () => {
    const { service, run, minutes } = rig()
    create(service, { symbol: STOCK, condition: 'avgAbove', repeat: 'every' })
    create(service, { symbol: STOCK, condition: 'avgBelow', repeat: 'every' })
    await run(at('15:02'))
    const crosses = averageCrosses(await minutes())
    expect(crosses.length).toBeGreaterThan(2)
    const { log } = service.alertsView()
    expect(log.map(({ at, last, reading }) => ({ at, last, reading })).reverse()).toEqual(
      crosses.map(({ at, last, average }) => ({ at, last, reading: average })),
    )
    expect(service.view().events.find((event) => event.code === 'alert.price')?.detail).toMatch(/[上下]穿分时均价 \d/)
  })

  it('午休与收市后不问数据源；第一次要当天全部，之后只从最后一根要起', async () => {
    const { service, run, asked } = rig()
    create(service, { symbol: STOCK, condition: 'avgAbove', repeat: 'every' })
    await run(at('11:33'))
    const morning = asked.length
    expect(asked[0]?.start).toBe(Date.parse('2026-10-08T00:00:00Z'))
    expect(asked.at(-1)!.end! - asked.at(-1)!.start!).toBeLessThanOrEqual(2 * MINUTE)
    await run(at('12:59'))
    expect(asked).toHaveLength(morning)
    await run(at('15:05'))
    const closed = asked.length
    expect(closed).toBeGreaterThan(morning)
    await run(at('18:00'))
    expect(asked).toHaveLength(closed)
  })

  it('服务停过一阵再起来：停着的时候发生的穿越补报，报过的不重报', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'katana-alerts-'))
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))
    const first = rig({ dataDir })
    create(first.service, { symbol: STOCK, condition: 'avgAbove', repeat: 'every' })
    create(first.service, { symbol: STOCK, condition: 'avgBelow', repeat: 'every' })
    await first.run(at('10:00'))
    first.service.close()
    const second = rig({ dataDir, now: at('14:00') })
    await second.run(at('15:02'))
    const times = second.service.alertsView().log.map((item) => item.at)
    expect(times.reverse()).toEqual(averageCrosses(await second.minutes()).map((cross) => cross.at))
  })

  it('取不到分钟 K 时标「判断不了」，恢复后补上', async () => {
    const { service, run, state } = rig()
    const id = create(service, { symbol: STOCK, condition: 'avgAbove', repeat: 'every' })
    await run(at('09:40'))
    expect(service.alertsView().unjudged).toEqual({})
    state.broken = true
    await run(at('09:45'))
    expect(service.alertsView().unjudged).toEqual({ [id]: 'bars' })
    state.broken = false
    await run(at('09:47'))
    expect(service.alertsView().unjudged).toEqual({})
  })

  describe('到期', () => {
    /** 当天第一次穿越（at 是那一分钟走完的时刻），提醒在它之后 2 秒到期。 */
    const first = async () => {
      const probe = rig()
      await probe.run(at('15:02'))
      return averageCrosses(await probe.minutes())[0]!
    }
    const build = async (repeat: 'once' | 'every') => {
      const cross = await first()
      const setup = rig()
      const id = create(setup.service, {
        symbol: STOCK,
        condition: cross.up ? 'avgAbove' : 'avgBelow',
        repeat,
        expiresAt: cross.at + 2_000,
      })
      await setup.run(cross.at - 1_000)
      const step = async (time: number) => {
        setup.clock.set(time)
        await setup.service.settled()
      }
      const view = () => {
        const { alerts, log } = setup.service.alertsView()
        return { status: alerts.find((alert) => alert.id === id)?.status, hits: log.map((item) => item.at) }
      }
      return { ...setup, cross, step, view }
    }

    it('到期前走完的分钟，分钟 K 到期后才取回也判完再过期：仅一次的是已触发，每次的入账后过期', async () => {
      for (const [repeat, status] of [
        ['once', 'triggered'],
        ['every', 'expired'],
      ] as const) {
        const { cross, step, view } = await build(repeat)
        await step(cross.at + 3_000)
        expect(view()).toEqual({ status: 'active', hits: [] })
        await step(cross.at + 5_000)
        await step(cross.at + 6_000)
        expect(view()).toEqual({ status, hits: [cross.at] })
      }
    })

    it('取数故障跨过到期：重试成功照样入账；一直取不到，3 分钟后过期，不无限等', async () => {
      for (const recovers of [true, false]) {
        const { cross, step, view, state } = await build('once')
        state.broken = true
        await step(cross.at + 3_000)
        await step(cross.at + 5_000)
        await step(cross.at + MINUTE + 5_000)
        expect(view().status).toBe('active')
        state.broken = !recovers
        await step(cross.at + 2 * MINUTE + 5_000)
        if (recovers) expect(view()).toEqual({ status: 'triggered', hits: [cross.at] })
        else {
          expect(view().status).toBe('active')
          await step(cross.at + 3 * MINUTE + 3_000)
          expect(view()).toEqual({ status: 'expired', hits: [] })
        }
      }
    })

    it('到期以后的穿越不算', async () => {
      const probe = rig()
      await probe.run(at('15:02'))
      const [one, two] = averageCrosses(await probe.minutes())
      const { service, run } = rig()
      const condition = two!.up ? 'avgAbove' : 'avgBelow'
      create(service, { symbol: STOCK, condition, repeat: 'every', expiresAt: two!.at })
      expect(one!.up).not.toBe(two!.up)
      await run(two!.at + 5 * MINUTE)
      expect(service.alertsView()).toMatchObject({ log: [], alerts: [{ status: 'expired' }] })
    })
  })

  it('数据源没有一分钟 K：不让建', () => {
    const { service } = rig({
      info: (info) => ({
        ...info,
        capabilities: { ...info.capabilities, bars: { ok: true, intervals: { list: ['D'], synthesized: [] } } },
      }),
    })
    expect(service.act({ type: 'create', symbol: STOCK, condition: 'avgAbove' })).toMatchObject({
      ok: false,
      message: { id: 'service.alerts.noMinutes' },
    })
    expect(service.act({ type: 'create', symbol: STOCK, condition: 'above', price: 1 }).ok).toBe(true)
  })
})

describe('日涨跌幅类告警', () => {
  it('按行情里的昨收判，记下当时的涨跌幅，推送写得出命中了什么', async () => {
    const { service, clock, run } = rig({ now: at('10:00') })
    create(service, { symbol: STOCK, condition: 'chgGreater', price: -50 })
    create(service, { symbol: STOCK, condition: 'chgLess', price: -50 })
    await run(clock.now() + MINUTE)
    const { log, alerts, unjudged } = service.alertsView()
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ condition: 'chgGreater', price: -50, reading: expect.any(Number) })
    expect(Math.abs(log[0]!.reading!)).toBeLessThanOrEqual(10.1)
    expect(alerts.map((alert) => alert.status)).toEqual(['triggered', 'active'])
    expect(unjudged).toEqual({})
    expect(service.view().events.find((event) => event.code === 'alert.price')?.detail).toMatch(
      /日涨跌幅高于 -50%，当时 [+-]?[\d.]+%/,
    )
  })

  it('行情里没有昨收：不判，写明原因', async () => {
    const { service, run } = rig({ now: at('10:00') })
    const id = create(service, { symbol: COIN, condition: 'chgGreater', price: -50 })
    await run(at('10:03'))
    const { log, unjudged } = service.alertsView()
    expect(log).toEqual([])
    expect(unjudged).toEqual({ [id]: 'prevClose' })
  })

  it('前一天平收、昨收不变：第二天高开 4% 不误报上穿，集合竞价的价不判', async () => {
    const { service, clock, quote } = rig({ now: at('14:50'), manualQuotes: true })
    create(service, { symbol: STOCK, condition: 'chgAbove', price: 3, repeat: 'every' })
    const next = (time: string) => clock.set(at(time) + 24 * 60 * MINUTE)
    quote(10, 10)
    next('08:00')
    quote(10, 10)
    next('09:20')
    quote(10.4, 10)
    next('09:30')
    quote(10.4, 10)
    expect(service.alertsView().log).toEqual([])
    next('09:40')
    quote(10.1, 10)
    quote(10.35, 10)
    expect(service.alertsView().log.map((item) => item.reading)).toEqual([3.5])
  })
})
