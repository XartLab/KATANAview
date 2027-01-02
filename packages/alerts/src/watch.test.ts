// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  applyAlertAction,
  decodeAlerts,
  judgeClosed,
  judgeLive,
  markSeen,
  recordAlerts,
  type AlertBook,
  type AlertDraft,
  type AlertLine,
  type AlertWatch,
  type AlertWatchDraft,
  type Observed,
  type PriceAlert,
  type WatchData,
} from './index.ts'

const STEP = 60_000
const end = (time: number) => time + STEP
const rsi: AlertWatchDraft = {
  interval: 'M1',
  timing: 'close',
  panel: 'chart',
  left: { kind: 'study', layer: 'l1', study: 'rsi', inputs: { length: 14 }, plot: 'rsi' },
  label: 'RSI 14',
}
const draft = (patch: Partial<AlertDraft> = {}): AlertDraft => ({
  symbol: 'BTCUSDT.OKX',
  condition: 'above',
  price: 70,
  upper: null,
  window: null,
  repeat: 'every',
  watch: rsi,
  ...patch,
})
let next = 0
const newId = () => `id${++next}`
const empty: AlertBook = { alerts: [], log: [] }
const create = (patch: Partial<AlertDraft> = {}, now = 0, book = empty) =>
  applyAlertAction(book, { type: 'create', ...draft(patch) }, now, newId)
const made = (patch: Partial<AlertDraft> = {}, now = 0, watch: Partial<AlertWatch> = {}) => {
  const alert = create(patch, now).book.alerts[0]!
  return { ...alert, watch: { ...alert.watch!, ...watch } } as PriceAlert & { watch: AlertWatch }
}
/** 前 count 根已经收盘、确认过，判完响哪几根。 */
const closed = (alert: PriceAlert & { watch: AlertWatch }, data: WatchData, count: number) =>
  judgeClosed(alert, { ...data, times: data.times.slice(0, count) }, { end }).hits
const series = (left: (number | null)[], bound = 70) => ({
  times: left.map((_, index) => index * STEP),
  left,
  lower: left.map(() => bound),
})

describe('建：条件与看的东西要配得上', () => {
  it('指标可以跟 0 或负数比；跟另一条线比不用填数', () => {
    expect(create({ price: 0 }).result.ok).toBe(true)
    expect(create({ price: -100 }).result.ok).toBe(true)
    expect(create({ price: Number.NaN }).result).toMatchObject({ ok: false })
    expect(create({ price: 0, watch: { ...rsi, right: { kind: 'price' } } }).result.ok).toBe(true)
  })

  it('通道要两条边，直线只能上穿下穿，策略信号只有「出现」', () => {
    const line: AlertLine = {
      drawing: 'd1',
      shape: 'level',
      points: [{ time: 0, price: 10 }],
      extend: [true, true],
      coeffs: [],
      log: false,
    }
    const channel: AlertLine = { ...line, shape: 'channel', points: Array(3).fill(line.points[0]), coeffs: [0, 1] }
    const onLine = { ...rsi, left: { kind: 'price' as const }, line }
    expect(create({ watch: onLine }).result.ok).toBe(true)
    expect(create({ condition: 'enter', watch: onLine }).result.ok).toBe(false)
    expect(create({ condition: 'enter', watch: { ...onLine, line: channel } }).result.ok).toBe(true)
    const signal = {
      ...rsi,
      left: { kind: 'strategy' as const, layer: 's', source: 'x', slots: 1, inputs: [], pick: 'long' as const },
    }
    expect(create({ watch: signal }).result.ok).toBe(false)
    expect(create({ condition: 'signal', watch: signal }).result.ok).toBe(true)
    expect(create({ condition: 'signal' }).result.ok).toBe(false)
    expect(create({ condition: 'signal', watch: undefined }).result.ok).toBe(false)
    expect(create({ condition: 'up', window: { value: 5, unit: 'minute' } as never }).result.ok).toBe(false)
  })

  it('存了再读一字不差；坏的那条丢掉', () => {
    const book = create().book
    expect(decodeAlerts(JSON.parse(JSON.stringify(book)))).toEqual(book)
    const broken = { ...book, alerts: [{ ...book.alerts[0], watch: { interval: 'M1' } }] }
    expect(decodeAlerts(broken).alerts).toEqual([])
  })
})

describe('已收盘的 K 线', () => {
  it('上穿只在穿过的那一根响，碰到也算；没有值的根不算', () => {
    const data = series([60, 70, 72, 65, 71, null, 80])
    expect(closed(made(), data, 7)).toEqual([1, 4])
  })

  it('还没收的那根不看：左边已经越过也等收盘', () => {
    expect(closed(made(), series([60, 75]), 1)).toEqual([])
    expect(closed(made(), series([60, 75]), 2)).toEqual([1])
  })

  it('建之前就收了的、看过的、响过的都不再响', () => {
    const data = series([60, 75, 60, 75, 60, 75])
    expect(closed(made({}, 2 * STEP), data, 6)).toEqual([3, 5])
    expect(closed(made({}, 0, { seen: 3 * STEP }), data, 6)).toEqual([5])
    expect(closed(made({}, 0, { firedBar: 5 * STEP }), data, 6)).toEqual([])
  })

  it('仅一次只取第一次；到期以后收的不算', () => {
    const data = series([60, 75, 60, 75])
    expect(closed(made({ repeat: 'once' }), data, 4)).toEqual([1])
    expect(closed({ ...made(), expiresAt: 3 * STEP }, data, 4)).toEqual([1])
  })

  it('高于一直成立只响一次，掉回去再上来才有第二次；建的时候已经高于也响', () => {
    expect(closed(made({ condition: 'greater' }), series([80, 81, 60, 80, 82]), 5)).toEqual([0, 3])
  })

  it('进入、离开通道看两条边', () => {
    const data = { ...series([60, 75, 85, 75, 60]), upper: [80, 80, 80, 80, 80] }
    expect(closed(made({ condition: 'enter', upper: 80 }), data, 5)).toEqual([1, 3])
    expect(closed(made({ condition: 'exit', upper: 80 }), data, 5)).toEqual([2, 4])
  })

  it('跟会动的线比：看差有没有过零', () => {
    const watch = { ...rsi, right: { kind: 'price' as const }, against: '价格' }
    const data = { times: [0, STEP, 2 * STEP], left: [10, 11, 12], lower: [12, 11.5, 11.8] }
    expect(closed(made({ watch, price: 0 }), data, 3)).toEqual([2])
  })
})

it('算的时候的误差不算差别：碰到就是碰到，零轴上的一丝抖动不算穿过', () => {
  const touch = { ...series([60, 70]), lower: [70.00000000000001, 70.00000000000001] }
  expect(closed(made(), touch, 2)).toEqual([1])
  expect(closed(made({ condition: 'greater' }), { ...touch, left: [60, 70 * (1 + 1e-12)] }, 2)).toEqual([])
  const flat = { ...series([-7e-15, 7e-15], 0), close: [60, 60] }
  expect(closed(made({ price: 0 }), flat, 2)).toEqual([])
})

describe('收盘判定停在哪', () => {
  const data = series([60, 60, 75, 60, 75])
  it('前面缺 K 线：停在缺口前，写明原因', () => {
    const judged = judgeClosed(made(), data, { end, gapBefore: (i) => i === 3 })
    expect(judged).toEqual({ hits: [2], upTo: 2, stuck: 'gap' })
  })
  it('还没热身够：一根都不判；往左平移的线要等后面几根', () => {
    expect(judgeClosed(made(), data, { end, lead: 2 })).toEqual({ hits: [], upTo: null, stuck: 'warmup' })
    expect(judgeClosed(made(), data, { end, ahead: 2 })).toEqual({ hits: [2], upTo: 2, stuck: null })
    expect(judgeClosed(made(), data, { end, ahead: 1, gapBefore: (i) => i === 3 }).upTo).toBe(1)
  })
})

describe('实时', () => {
  const live = (patch: Partial<AlertWatch> = {}, now = 0) => made({ watch: { ...rsi, timing: 'live' } }, now, patch)
  const seen = (bar: number, left: number | null, lower = 70): Observed => ({
    bar: bar * STEP,
    left,
    lower,
    upper: null,
  })
  const fire = (alert: PriceAlert & { watch: AlertWatch }, data: WatchData, before: Observed | null) =>
    judgeLive(alert, data, before).fire

  it('这一笔跟上一笔比，穿过才响；第一笔只记不响；前一根收在哪不管', () => {
    expect(judgeLive(live(), series([60, 75]), null)).toEqual({ fire: false, now: seen(1, 75) })
    expect(fire(live(), series([60, 75]), seen(1, 60))).toBe(true)
    expect(fire(live(), series([60, 75]), seen(1, 72))).toBe(false)
    expect(fire(live(), series([80, 75]), seen(1, 60))).toBe(true)
  })

  it('换了一根、中间隔了几根一样比；一根里最多响一次', () => {
    expect(fire(live(), series([60, 65, 75]), seen(0, 60))).toBe(true)
    expect(fire(live({ firedBar: STEP }), series([60, 75]), seen(1, 60))).toBe(false)
    expect(fire(live({ firedBar: 0 }), series([60, 75]), seen(1, 60))).toBe(true)
  })

  it('高于是从不高于变成高于；比的线也会动；出现类换了一根是新的一次', () => {
    const greater = { ...live(), condition: 'greater' as const }
    expect(fire(greater, series([60, 75]), seen(1, 60))).toBe(true)
    expect(fire(greater, series([60, 75]), seen(1, 72))).toBe(false)
    expect(fire(greater, series([60, 75]), seen(1, 75, 80))).toBe(true)
    const signal = { ...live(), condition: 'signal' as const }
    expect(fire(signal, series([1, 1]), seen(1, 1))).toBe(false)
    expect(fire(signal, series([1, 1]), seen(1, null))).toBe(true)
    expect(fire(signal, series([1, 1]), seen(0, 1))).toBe(true)
  })
})

describe('跟着图改', () => {
  it('参数换了：从现在按新的看，写明从什么换来；停着的还停着', () => {
    const { book } = create()
    const id = book.alerts[0]!.id
    const watch = { ...rsi, label: 'RSI 21', left: { ...rsi.left, inputs: { length: 21 } } as never }
    const stopped = applyAlertAction(book, { type: 'stop', id }, 50, newId).book
    const after = applyAlertAction(stopped, { type: 'follow', id, watch, orphan: false }, 90, newId)
    expect(after.result.ok).toBe(true)
    expect(after.book.alerts[0]).toMatchObject({
      status: 'stopped',
      armedAt: 90,
      watch: { label: 'RSI 21', seen: null, orphan: false, followed: { at: 90, from: 'RSI 14' } },
    })
  })
  it('松手先说「正在换」：换好以后从松手那一刻起按新的看；没换成的收回', () => {
    const { book } = create()
    const id = book.alerts[0]!.id
    const changing = applyAlertAction(book, { type: 'changing', id }, 50, newId).book
    expect(changing.alerts[0]!.watch!.changing).toBe(50)
    const watch = { ...rsi, label: 'RSI 21' }
    const done = applyAlertAction(changing, { type: 'follow', id, watch, orphan: false }, 90, newId).book
    expect(done.alerts[0]).toMatchObject({ armedAt: 50, watch: { changing: null, seen: null } })
    const back = applyAlertAction(changing, { type: 'follow', id, orphan: false }, 90, newId).book
    expect(back).toEqual(book)
  })
  it('图上删了：标出来，条件与进度不动', () => {
    const { book } = create()
    const id = book.alerts[0]!.id
    const after = applyAlertAction(book, { type: 'follow', id, orphan: true }, 90, newId).book.alerts[0]!
    expect(after).toMatchObject({ armedAt: 0, watch: { orphan: true, label: 'RSI 14' } })
  })
})

describe('记下来', () => {
  const watch = { label: 'RSI 14', interval: 'M1', timing: 'close' as const, bar: STEP, value: 71, bound: 70 }
  it('错过的合成一条记次数；响过哪根存进提醒；仅一次响完就停', () => {
    const { book } = create()
    const id = book.alerts[0]!.id
    const missed = { count: 3, from: STEP, to: 5 * STEP, partial: false }
    const after = recordAlerts(book, [{ id, at: 9 * STEP, last: 100, watch: { ...watch, missed } }], [], newId)
    expect(after.log).toHaveLength(1)
    expect(after.log[0]).toMatchObject({ alert: id, watch: { missed } })
    expect(after.alerts[0]!.watch!.firedBar).toBe(5 * STEP)
    expect(decodeAlerts(JSON.parse(JSON.stringify(after)))).toEqual(after)
  })
  it('补上了的缺口只记一笔：不算触发，仅一次的也不停', () => {
    const { book } = create({ repeat: 'once' })
    const id = book.alerts[0]!.id
    const late = { count: 1, from: STEP, to: STEP, hits: 1 }
    const after = recordAlerts(book, [{ id, at: 9 * STEP, last: 100, watch: { ...watch, late } }], [], newId)
    expect(after.alerts).toEqual(book.alerts)
    expect(after.log).toMatchObject([{ alert: id, watch: { late } }])
    const skipped = markSeen(after, [{ id, armedAt: 0, bar: null, skipped: [{ after: 0, before: 2 * STEP }] }])
    expect(decodeAlerts(JSON.parse(JSON.stringify(skipped)))).toEqual(skipped)
  })
  it('看到哪一根只进不退；提醒改过以后旧进度不作数', () => {
    const { book } = create()
    const id = book.alerts[0]!.id
    const one = markSeen(book, [{ id, armedAt: 0, bar: 5 * STEP }])
    expect(one.alerts[0]!.watch!.seen).toBe(5 * STEP)
    expect(markSeen(one, [{ id, armedAt: 0, bar: 3 * STEP }])).toBe(one)
    expect(markSeen(one, [{ id, armedAt: 7, bar: 9 * STEP }])).toBe(one)
  })
})

describe('每分钟冷却与 OHLCV 快照（CAP-05）', () => {
  it('收盘判定：repeat=minute 按 K 线收盘时间同域计算，M1 连续触发不受墙钟延迟影响，子分钟 60 秒内压制', () => {
    // M1：第 1 根在 120s 收盘、墙钟 122s 才确认（triggeredAt = 122_000），第 2 根在 180s 收盘（与 120s 满 60s）不得漏报
    const m1Data = series([60, 75, 60, 75])
    const m1Alert = {
      ...made({ repeat: 'minute', watch: { ...rsi, interval: 'M1' } }, 0, { firedBar: STEP }),
      triggeredAt: 2 * STEP + 2_000,
    }
    expect(judgeClosed(m1Alert, m1Data, { end }).hits).toEqual([3])

    // S15：第 1 根 30s 收盘触发，第 3 根 60s 收盘（距 30s 仅 30s）压制，第 5 根 90s 收盘（满 60s）放行
    const SUB = 15_000
    const subEnd = (time: number) => time + SUB
    const subData: WatchData = {
      times: [0, SUB, 2 * SUB, 3 * SUB, 4 * SUB, 5 * SUB, 6 * SUB],
      left: [60, 75, 60, 75, 60, 75, 75],
      lower: [70, 70, 70, 70, 70, 70, 70],
    }
    const subAlert = made({ repeat: 'minute', watch: { ...rsi, interval: 'S15' } })
    expect(judgeClosed(subAlert, subData, { end: subEnd }).hits).toEqual([1, 5])
    // 已有 firedBar = 0（收盘 15s）时，第 1 根 30s 与第 3 根 60s（距 15s 仅 15s/45s）均压制，第 5 根 90s（75s）放行
    expect(
      judgeClosed({ ...subAlert, watch: { ...subAlert.watch, firedBar: 0 } }, subData, { end: subEnd }).hits,
    ).toEqual([5])
    // 重设 armedAt 晚于旧 firedBar 收盘时间后，旧 firedBar 不再拦截
    expect(
      judgeClosed({ ...subAlert, armedAt: 20_000, watch: { ...subAlert.watch, firedBar: 0 } }, subData, { end: subEnd })
        .hits,
    ).toEqual([1, 5])
  })

  it('收盘与实时状态类（greater + repeat=minute）：持续成立期间满 60 秒后仍再次触发，不会永久失活', () => {
    const SUB = 15_000
    const subEnd = (time: number) => time + SUB
    const highData: WatchData = {
      times: [0, SUB, 2 * SUB, 3 * SUB, 4 * SUB, 5 * SUB],
      left: [60, 75, 76, 77, 78, 79],
      lower: [70, 70, 70, 70, 70, 70],
    }
    const stateClosed = made({ condition: 'greater', repeat: 'minute', watch: { ...rsi, interval: 'S15' } })
    expect(judgeClosed(stateClosed, highData, { end: subEnd }).hits).toEqual([1, 5])

    const liveData: WatchData = { times: [0, 30_000], left: [75, 76], lower: [70, 70] }
    const before: Observed = { bar: 30_000, left: 75, lower: 70, upper: null }
    const stateLive = made(
      { condition: 'greater', repeat: 'minute', watch: { ...rsi, interval: 'S30', timing: 'live' } },
      0,
      {
        firedBar: 0,
      },
    )
    expect(judgeLive({ ...stateLive, triggeredAt: 10_000 }, liveData, before, 50_000).fire).toBe(false)
    expect(judgeLive({ ...stateLive, triggeredAt: 10_000 }, liveData, before, 75_000).fire).toBe(true)
  })

  it('实时判定：repeat=minute 未传 nowMs 时在 K 线开盘时刻域与 firedBar 比较，不混用墙钟', () => {
    const SUB = 30_000
    const subData: WatchData = { times: [0, SUB], left: [60, 75], lower: [70, 70] }
    const before: Observed = { bar: SUB, left: 60, lower: 70, upper: null }
    const base = made({ repeat: 'minute', watch: { ...rsi, interval: 'S30', timing: 'live' } }, 0, { firedBar: 0 })
    expect(judgeLive(base, subData, before).fire).toBe(false)
    const m1Data: WatchData = { times: [0, STEP], left: [60, 75], lower: [70, 70] }
    const m1Base = made({ repeat: 'minute', watch: { ...rsi, interval: 'M1', timing: 'live' } }, 0, { firedBar: 0 })
    expect(judgeLive(m1Base, m1Data, { bar: STEP, left: 60, lower: 70, upper: null }).fire).toBe(true)
  })

  it('TriggerWatch.ohlcv 编解码往返保留，缺字段或非有限数时忽略', () => {
    const { book } = create()
    const id = book.alerts[0]!.id
    const ohlcv = { open: 99, high: 105, low: 98, close: 102.5, volume: 450 }
    const watch = { label: 'RSI 14', interval: 'M1', timing: 'close' as const, bar: STEP, value: 71, bound: 70, ohlcv }
    const after = recordAlerts(book, [{ id, at: 2 * STEP, last: 102.5, watch }], [], newId)
    expect(decodeAlerts(JSON.parse(JSON.stringify(after))).log[0]?.watch?.ohlcv).toEqual(ohlcv)
    const bad = JSON.parse(JSON.stringify(after))
    bad.log[0].watch.ohlcv = { open: 'bad', high: 1, low: 1, close: 1 }
    expect(decodeAlerts(bad).log[0]?.watch?.ohlcv).toBeUndefined()
  })
})
