// SPDX-License-Identifier: AGPL-3.0-only
import {
  applyAlertAction,
  markSeen,
  recordAlerts,
  type AlertBook,
  type AlertDraft,
  type AlertWatchDraft,
  type WatchFault,
} from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { describe, expect, it } from 'vite-plus/test'
import type { ScriptRun } from '../research/script-runner.ts'
import { CLOSE_GRACE, closeTimeOf, createWatchAlerts, isWatched, RETRY_MS, type AlertScripts } from './watch-alerts.ts'

// 不接网络：假的 K 线源、手动钟。价格线直接当「左边」用，值就是收盘价，判定的算法在 @katanaview/alerts 的测试里。

const MIN = 60_000
const T0 = Date.UTC(2026, 0, 5, 0, 0)
const bar = (minute: number, close: number): Bar => ({
  time: T0 + minute * MIN,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
})
const PRICE: AlertWatchDraft = { interval: 'M1', timing: 'close', panel: 'p', left: { kind: 'price' }, label: '价格' }

/** 存着提醒的那一头可以比判定活得久：重启就是拿同一份 store 再建一个。 */
function store() {
  let book: AlertBook = { alerts: [], log: [] }
  let next = 0
  const newId = () => `n${++next}`
  return {
    get: () => book,
    set: (value: AlertBook) => (book = value),
    newId,
    log: () => book.log.map((item) => ({ bar: (item.watch!.bar - T0) / MIN, missed: item.watch!.missed ?? null })),
  }
}

function rig(
  options: { store?: ReturnType<typeof store>; now?: number; history?: Bar[]; scripts?: AlertScripts } = {},
) {
  const saved = options.store ?? store()
  let now = options.now ?? T0 + 10 * MIN
  let history = options.history ?? Array.from({ length: 11 }, (_, i) => bar(i, 60))
  let failing: string | null = null
  let requests = 0
  let push: ((bar: Bar) => void) | null = null
  let status: ((live: boolean, message?: string) => void) | null = null
  let subscriptions = 0
  const feed = {
    getBars: () => {
      requests += 1
      return failing === null ? Promise.resolve([...history]) : Promise.reject(new Error(failing))
    },
    subscribeBars: (_request: unknown, onBar: typeof push, onStatus: typeof status) => {
      subscriptions += 1
      push = onBar
      status = onStatus
      return () => {
        subscriptions -= 1
      }
    },
  } as unknown as ServedFeed
  const faults: (WatchFault | null)[] = []
  const judge = createWatchAlerts({
    now: () => now,
    alerts: () => saved.get().alerts.filter(isWatched),
    feedOf: (symbol) => (symbol.endsWith('.OKX') ? { id: 'okx', feed } : null),
    scripts: options.scripts ?? { run: () => Promise.resolve({ ok: false, error: 'no scripts' }) },
    onFault: (_alert, fault) => faults.push(fault),
    commit: (results) => {
      for (const { id, armedAt, bar: seen, hits } of results) {
        saved.set(recordAlerts(saved.get(), hits, [], saved.newId))
        if (seen !== null) saved.set(markSeen(saved.get(), [{ id, armedAt, bar: seen }]))
      }
      judge.sync()
    },
  })
  const act = (action: Parameters<typeof applyAlertAction>[1]) => {
    const outcome = applyAlertAction(saved.get(), action, now, saved.newId)
    expect(outcome.result).toMatchObject({ ok: true })
    saved.set(outcome.book)
    judge.sync()
  }
  return {
    saved,
    judge,
    faults,
    act,
    create: async (patch: Partial<AlertDraft> = {}) => {
      act({
        type: 'create',
        symbol: 'BTCUSDT.OKX',
        condition: 'above',
        price: 70,
        upper: null,
        window: null,
        repeat: 'every',
        watch: PRICE,
        ...patch,
      })
      await judge.settled()
      return saved.get().alerts[0]!
    },
    fault: () => judge.fault(saved.get().alerts[0]!),
    /** 推一根（历史里也有了）；钟走到这根里 second 秒。 */
    push: async (minute: number, close: number, second = 1) => {
      now = Math.max(now, T0 + minute * MIN + second * 1000)
      history = [...history.filter((item) => item.time !== T0 + minute * MIN), bar(minute, close)]
      push!(bar(minute, close))
      await judge.settled()
    },
    /** 交易所有了、但没推过来（断线、停机时）。 */
    silent: (minute: number, close: number) => {
      history = [...history.filter((item) => item.time !== T0 + minute * MIN), bar(minute, close)]
    },
    status: async (live: boolean, message?: string) => {
      status!(live, message)
      await judge.settled()
    },
    at: async (minute: number, second = 0) => {
      now = T0 + minute * MIN + second * 1000
      judge.tick()
      await judge.settled()
    },
    fail: (error: string | null) => (failing = error),
    requests: () => requests,
    subscriptions: () => subscriptions,
  }
}

describe('默认收盘后判定', () => {
  it('正在走的那根越过了不响，收了还在上面才响，响的是那一根', async () => {
    const k = rig()
    await k.create()
    await k.push(10, 75, 30)
    expect(k.saved.log()).toEqual([])
    await k.push(11, 76)
    expect(k.saved.log()).toEqual([{ bar: 10, missed: null }])
  })

  it('越过又掉回来、收在下面：不响', async () => {
    const k = rig()
    await k.create()
    await k.push(10, 75, 30)
    await k.push(10, 60, 59)
    await k.push(11, 60)
    expect(k.saved.log()).toEqual([])
  })

  it('没有新的一根来：到点以后重取一次，确认了收盘再响，不用等下一根', async () => {
    const k = rig()
    await k.create()
    await k.push(10, 65, 59)
    // 最后一笔没推到，只有重取才看得见。
    k.silent(10, 71)
    await k.at(11, 1)
    expect(k.saved.log()).toEqual([])
    await k.at(11, CLOSE_GRACE / 1000)
    expect(k.saved.log()).toEqual([{ bar: 10, missed: null }])
    const asked = k.requests()
    await k.at(11, 30)
    expect(k.requests()).toBe(asked)
  })
})

describe('选了实时', () => {
  const live = { watch: { ...PRICE, timing: 'live' as const } }
  it('穿过当场响，同一根来回穿也只响一次，收盘不再补一次', async () => {
    const k = rig()
    await k.create(live)
    await k.push(10, 75, 20)
    await k.push(10, 60, 30)
    await k.push(10, 80, 40)
    await k.push(11, 81)
    expect(k.saved.log()).toEqual([{ bar: 10, missed: null }])
  })

  it('建的时候这根已经在上面：不算新穿过', async () => {
    const k = rig({ history: [...Array.from({ length: 10 }, (_, i) => bar(i, 60)), bar(10, 75)] })
    await k.create(live)
    await k.push(10, 76, 20)
    await k.push(11, 77)
    expect(k.saved.log()).toEqual([])
  })
})

describe('重启、断线、补数据', () => {
  it('重启后不重复响，停着的时候错过的合成一条，写明几次与头尾', async () => {
    const first = rig()
    await first.create()
    await first.push(10, 75, 30)
    await first.push(11, 60)
    expect(first.saved.log()).toHaveLength(1)
    first.judge.close()
    const history = [60, 75, 60, 75, 60, 75, 60, 60].map((close, i) => bar(9 + i, close))
    const second = rig({ store: first.saved, now: T0 + 40 * MIN, history: [...history, bar(39, 60), bar(40, 60)] })
    second.judge.sync()
    await second.judge.settled()
    expect(second.saved.log()).toEqual([
      { bar: 14, missed: { count: 2, from: T0 + 12 * MIN, to: T0 + 14 * MIN, partial: false } },
      { bar: 10, missed: null },
    ])
    await second.at(40, 5)
    expect(second.saved.log()).toHaveLength(2)
  })

  it('断线写明没在看；连上先补齐再判，刚收的那根照常响、更早的合成一条', async () => {
    const k = rig()
    await k.create()
    await k.status(true)
    await k.status(false, '重连中')
    expect(k.fault()).toEqual({ code: 'offline', detail: '重连中' })
    for (const [minute, close] of [
      [10, 75],
      [11, 60],
      [12, 75],
      [13, 60],
      [14, 75],
      [15, 76],
    ] as const)
      k.silent(minute, close)
    await k.at(15, 5)
    expect(k.saved.log()).toEqual([])
    await k.status(true)
    expect(k.fault()).toBeNull()
    expect(k.saved.log()).toEqual([
      { bar: 14, missed: null },
      { bar: 12, missed: { count: 2, from: T0 + 10 * MIN, to: T0 + 12 * MIN, partial: false } },
    ])
  })

  it('连着但中间漏推了几根：发现有空档就补，不漏响', async () => {
    const k = rig()
    await k.create()
    k.silent(11, 75)
    k.silent(12, 60)
    await k.push(13, 60, 0)
    expect(k.saved.log()).toEqual([{ bar: 11, missed: null }])
  })

  it('仅一次的停机时响过：记一条就停，不再盯', async () => {
    const k = rig()
    await k.create({ repeat: 'once' })
    k.silent(11, 75)
    k.silent(12, 60)
    k.silent(13, 75)
    await k.push(20, 60)
    expect(k.saved.log()).toEqual([
      { bar: 11, missed: { count: 1, from: T0 + 11 * MIN, to: T0 + 11 * MIN, partial: false } },
    ])
    expect(k.saved.get().alerts[0]!.status).toBe('triggered')
    expect(k.subscriptions()).toBe(0)
  })

  it('K 线取不到：写明没在看，隔一阵再试，好了接着看', async () => {
    const k = rig()
    k.fail('HTTP 503')
    await k.create()
    expect(k.fault()).toEqual({ code: 'history', detail: 'HTTP 503' })
    k.fail(null)
    k.silent(10, 75)
    k.silent(11, 75)
    await k.at(11, RETRY_MS / 1000)
    expect(k.fault()).toBeNull()
    expect(k.saved.log()).toEqual([{ bar: 10, missed: null }])
  })
})

describe('指标、脚本、画线', () => {
  it('脚本跑不起来：写明没在看，进度不动；修好以后补上', async () => {
    let result: ScriptRun = { ok: false, error: 'boom' }
    const scripts = { run: () => Promise.resolve(result) }
    const k = rig({ scripts })
    await k.create({
      condition: 'signal',
      price: 0,
      watch: {
        ...PRICE,
        left: { kind: 'strategy', layer: 's', source: 'x', slots: 0, inputs: [], pick: 'long' },
        label: '策略',
      },
    })
    expect(k.fault()).toEqual({ code: 'script', detail: 'boom' })
    await k.push(11, 60)
    expect(k.saved.get().alerts[0]!.watch!.seen).toBeNull()
    result = {
      ok: true,
      outputs: [],
      intents: [
        { bar: 10, kind: 'entry', signal: 0, direction: -1, qty: 1 },
        { bar: 11, kind: 'entry', signal: 0, direction: 1, qty: 1 },
        { bar: 12, kind: 'entry', signal: 0, direction: 1, qty: 1 },
      ],
    }
    await k.push(12, 60)
    expect(k.fault()).toBeNull()
    expect(k.saved.log()).toEqual([{ bar: 11, missed: null }])
    expect(k.faults.map((fault) => fault?.code ?? null)).toEqual(['loading', 'script', null])
  })

  it('内置指标：跟图上同一段代码；K 线不够算出值时写明', async () => {
    const k = rig()
    const sma = (length: number): AlertWatchDraft => ({
      ...PRICE,
      right: { kind: 'study', layer: 'm', study: 'sma', inputs: { length }, plot: 'sma' },
      against: `SMA ${length}`,
    })
    await k.create({ watch: sma(3), price: 0 })
    expect(k.fault()).toBeNull()
    await k.at(10, 30)
    k.act({ type: 'follow', id: k.saved.get().alerts[0]!.id, watch: sma(500), orphan: false })
    expect(k.fault()).toEqual({ code: 'novalue' })
  })

  it('画线走到头：写明没在看', async () => {
    const k = rig()
    const line = {
      drawing: 'd',
      a: { time: T0, price: 70 },
      b: null,
      offset: null,
      from: null,
      to: T0 + 11 * MIN,
      log: false,
    }
    await k.create({ price: 0, watch: { ...PRICE, line } })
    expect(k.fault()).toBeNull()
    await k.push(11, 75)
    await k.push(12, 75)
    expect(k.fault()).toEqual({ code: 'ended' })
    expect(k.saved.log()).toEqual([{ bar: 11, missed: null }])
  })

  it('参数改了：之前的 K 线不拿新条件回头算', async () => {
    const k = rig()
    const alert = await k.create()
    await k.push(10, 65, 30)
    await k.push(11, 65, 30)
    k.act({ type: 'edit', id: alert.id, patch: { price: 62 } })
    await k.push(12, 60)
    expect(k.saved.log()).toEqual([])
    await k.push(13, 63)
    await k.push(14, 63)
    expect(k.saved.log()).toEqual([{ bar: 13, missed: null }])
  })
})

it('没有这个品种的数据源：写明；停了的不订', async () => {
  const k = rig()
  const alert = await k.create({ symbol: 'X.NOPE' })
  expect(k.judge.fault(alert)).toEqual({ code: 'source' })
  expect(k.subscriptions()).toBe(0)
})

it('A 股日线按下午收盘算，不等到第二天早上', () => {
  const day = Date.UTC(2026, 0, 5)
  expect(closeTimeOf('600519.SH', 'D')!(day)).toBe(Date.UTC(2026, 0, 5, 7, 5))
  expect(closeTimeOf('600519.SH', 'W')!(day)).toBe(Date.UTC(2026, 0, 9, 7, 5))
  expect(closeTimeOf('BTCUSDT.OKX', 'D')!(day)).toBe(Date.UTC(2026, 0, 6))
  expect(closeTimeOf('600519.SH', 'M5')!(day)).toBe(day + 5 * MIN)
})
