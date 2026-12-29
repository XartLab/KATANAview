// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertLine, AlertWatchDraft } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import { createScriptRunner, type ScriptRun } from '../research/script-runner.ts'
import { ACCEPT_MS, CLOSE_GRACE_MS, POLL_MS, RETRY_MS, STALE_MS } from './bar-stream.ts'
import { barCalendar } from './bar-calendar.ts'
import { bar, barAt, LIVE, MIN, PRICE, rig, T0 } from './test-support.ts'
import { BEHIND_MS, CHANGING_MS, HUNG_RETRY_MS, type WatchedAlert } from './watch-alerts.ts'

// 判定的算法在 @katanaview/alerts 的测试里；这里看 K 线怎么来、什么时候判、判不了时写什么。

const GRACE = CLOSE_GRACE_MS / 1000
const at = (minute: number) => T0 + minute * MIN
const fired = (minute: number) => ({ bar: minute, missed: null })
const sma = (length: number, offset = 0): AlertWatchDraft => ({
  ...PRICE,
  left: { kind: 'study', layer: 'm', study: 'sma', inputs: { length, offset }, plot: 'sma' },
  label: `SMA ${length}`,
})

describe('收盘后判定只看确认过的 K 线', () => {
  it('正在走的那根越过了不响；收了、重取确认了才响', async () => {
    const k = rig()
    await k.create()
    k.send(10, 75, 30)
    await k.clock(11, 1)
    k.send(11, 76, 1)
    await k.settled()
    expect(k.log()).toEqual([])
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([fired(10)])
  })

  it('推来 80、定下来是 60：不响（下一根来得再快也等确认）', async () => {
    const k = rig()
    await k.create()
    k.send(10, 80, 30)
    k.truth(10, 60)
    await k.push(bar(11, 60))
    expect(k.log()).toEqual([])
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
  })

  it('没有推送也按时重取；取过就不再催', async () => {
    const k = rig()
    await k.create()
    k.truth(10, 71)
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([fired(10)])
    await k.push(bar(11, 71), at(11) + 4000)
    const asked = k.requests()
    await k.clock(11, 30)
    expect(k.requests()).toBe(asked)
  })

  it('补取失败就停在那里，写明；补齐后从停的地方逐根判，穿过算在真穿过的那根', async () => {
    const k = rig({ now: at(16) + 1000, history: Array.from({ length: 17 }, (_, i) => bar(i, 60)) })
    await k.create()
    await k.clock(17, GRACE)
    expect(k.alert().watch!.seen).toBe(at(16))
    k.fail('HTTP 503')
    k.send(19, 80)
    k.send(20, 60)
    await k.clock(20, GRACE)
    expect(k.log()).toEqual([])
    expect(k.fault()).toMatchObject({ code: 'history', detail: 'HTTP 503' })
    k.fail(null)
    k.truth(17, null)
    k.truth(18, null)
    await k.clock(20, GRACE + RETRY_MS / 1000)
    expect(k.fault()).toMatchObject({ code: 'gap' })
    expect(k.log()).toEqual([])
    k.truth(17, 80)
    k.truth(18, 80)
    await k.clock(20, GRACE + (RETRY_MS / 1000) * 2)
    expect(k.log()).toEqual([{ bar: 17, missed: { count: 1, from: at(17), to: at(17), partial: false } }])
    expect(k.fault()).toBeNull()
  })

  it('热身差一根：停着等补齐，补来以后照样报那一次', async () => {
    const k = rig({ history: [bar(9, 60), bar(10, 60)] })
    await k.create({ watch: sma(2) })
    k.send(10, 100, 50)
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
    expect(k.fault()).toMatchObject({ code: 'novalue' })
    k.truth(8, 60)
    await k.clock(11, GRACE + RETRY_MS / 1000)
    expect(k.log()).toEqual([fired(10)])
    expect(k.fault()).toBeNull()
  })

  it('往左平移一根的均线：那根的值要等后一根也收了才定', async () => {
    const k = rig()
    const { left, label } = sma(2, -1)
    await k.create({ price: 0, watch: { ...PRICE, right: left, against: label } })
    await k.clock(10, 5)
    k.truth(10, 60)
    k.send(11, 100)
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
    const high = rig()
    await high.create({ watch: sma(2, -1) })
    high.truth(10, 60)
    high.send(11, 100)
    await high.clock(11, GRACE)
    expect(high.log()).toEqual([])
    // 第 11 根收在 100 才算：第 10 根位置上的均线是 80。
    await high.clock(12, GRACE)
    expect(high.log()).toEqual([fired(10)])
  })

  it('一直取不到的那根：重取够次数以后当作没有成交，接着往后判', async () => {
    const k = rig()
    await k.create()
    k.truth(10, null)
    k.truth(11, 80)
    k.truth(12, 80)
    await k.clock(12, GRACE)
    expect(k.fault()).toMatchObject({ code: 'gap' })
    for (let time = k.now(); time < at(12) + ACCEPT_MS + RETRY_MS * 2; time += 5000) await k.at(time)
    expect(k.log().map((item) => item.bar)).toEqual([11])
  })
})

describe('盘中实时只比同一次连续观察', () => {
  it('穿过当场响，同一根来回穿也只响一次，收盘不再补一次', async () => {
    const k = rig()
    await k.create({ watch: LIVE })
    for (const [i, close] of [75, 60, 80].entries()) {
      k.send(10, close, 20 + i * 10)
      await k.settled()
    }
    expect(k.log()).toEqual([fired(10)])
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([fired(10)])
  })

  it('建的时候这根已经在上面，重启一次、价格没变：都不响', async () => {
    const history = [...Array.from({ length: 10 }, (_, i) => bar(i, 60)), bar(10, 80)]
    const k = rig({ history })
    await k.create({ watch: LIVE })
    k.send(10, 80, 20)
    await k.settled()
    k.judge.close()
    const again = rig({ store: k.saved, history, now: at(10) + 30_000 })
    again.judge.sync()
    await again.settled()
    again.send(10, 80, 40)
    await again.settled()
    await again.clock(11, GRACE)
    expect(again.log()).toEqual([])
  })

  it('只来了一个新复权因子，历史整段变了：不响', async () => {
    const day = (n: number) => Date.UTC(2026, 0, 5 + n)
    const now = day(2) + 3 * 3_600_000
    const k = rig({ symbol: '600519.XSHG', now, history: [100, 100, 80].map((close, i) => barAt(day(i), close)) })
    await k.create({ watch: { ...LIVE, interval: 'D', adjust: 'forward' } })
    k.history([50, 50, 80].map((close, i) => barAt(day(i), close)))
    await k.reset()
    await k.push(barAt(day(2), 80), now + 1000)
    expect(k.log()).toEqual([])
    // 之后真的又从下面上来，照常响。
    await k.push(barAt(day(2), 69), now + 2000)
    await k.push(barAt(day(2), 71), now + 3000)
    expect(k.log()).toHaveLength(1)
  })

  it('断线重连后第一笔只记样子，之后再穿才响；断着的时候穿过的不补', async () => {
    const k = rig()
    await k.create({ watch: LIVE })
    k.send(10, 60, 5)
    await k.status(false)
    k.truth(10, 80)
    await k.status(true)
    k.send(10, 81, 40)
    await k.settled()
    expect(k.log()).toEqual([])
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
    for (const [i, close] of [60, 80].entries()) await k.push(bar(11, close), at(11) + 10_000 + i * 1000)
    expect(k.log()).toEqual([fired(11)])
  })

  it('重连后适配器补来断着时候的几根：都不当成刚发生的', async () => {
    const k = rig()
    await k.create({ watch: LIVE })
    await k.push(bar(10, 60), at(10) + 5000)
    await k.status(false)
    k.fail('offline')
    await k.at(at(14) + 10_000)
    await k.status(true)
    for (const [i, close] of [80, 60, 80, 60].entries()) await k.backfill(bar(11 + i, close))
    expect(k.log()).toEqual([])
    // 补来的正在走的那根也不算样子：第一笔直播只记着。
    await k.push(bar(14, 80), at(14) + 12_000)
    expect(k.log()).toEqual([])
    await k.push(bar(14, 60), at(14) + 13_000)
    await k.push(bar(14, 80), at(14) + 14_000)
    expect(k.log()).toEqual([fired(14)])
  })

  it('没标明是补来的，早就收了的那根也不当成盘中的一笔', async () => {
    const k = rig()
    await k.create({ watch: LIVE })
    await k.push(bar(10, 60), at(10) + 5000)
    await k.push(bar(11, 80), at(12) + CLOSE_GRACE_MS + 1000)
    expect(k.log()).toEqual([])
  })

  it('静默到写了「没在监控」，恢复的第一笔只记样子', async () => {
    const k = rig({
      history: Array.from({ length: 11 }, (_, i) => barAt(T0 + (i - 10) * 60 * MIN, 60)),
      now: T0 + 1000,
    })
    await k.create({ watch: { ...LIVE, interval: 'H1' } })
    await k.push(barAt(T0, 60), T0 + 2000)
    k.truth(0, 80, 9)
    for (let time = T0 + 3000; time <= T0 + 2000 + STALE_MS + 1000; time += 1000) await k.at(time)
    expect(k.fault()).toMatchObject({ code: 'stale' })
    await k.push(barAt(T0, 80), k.now() + 1000)
    expect(k.log()).toEqual([])
    expect(k.fault()).toBeNull()
    await k.push(barAt(T0, 60), k.now() + 1000)
    await k.push(barAt(T0, 80), k.now() + 1000)
    expect(k.log()).toHaveLength(1)
  })

  for (const from of ['推来', '取来'])
    it(`上一根收了又被改正（${from}的）：均线因此越过不算穿过`, async () => {
      const k = rig({ history: [...Array.from({ length: 10 }, (_, i) => bar(i, 60)), bar(10, 69.98)] })
      await k.create({ watch: { ...sma(2), timing: 'live' } })
      await k.push(bar(10, 69.98), at(10) + 50_000)
      await k.push(bar(11, 70), at(11) + 1000)
      k.truth(10, 70.02)
      if (from === '推来') await k.push(bar(10, 70.02), at(11) + 2000)
      await k.clock(11, GRACE)
      await k.push({ ...bar(11, 70), volume: 5 }, at(11) + 10_000)
      expect(k.log()).toEqual([])
      await k.push(bar(11, 60), at(11) + 11_000)
      await k.push(bar(11, 75), at(11) + 12_000)
      expect(k.log()).toEqual([fired(11)])
    })

  it('脚本盘中一下一下按顺序判：65→80→60 来得再快，80 那一下也响', async () => {
    const seen: number[] = []
    const scripts = {
      run: async (_source: string, packed: Float64Array): Promise<ScriptRun> => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        const close = packed.at(-2)!
        seen.push(close)
        const intents =
          close > 70
            ? [{ bar: packed.length / 6 - 1, kind: 'entry' as const, signal: 0, direction: 1 as const, qty: 1 }]
            : []
        return { ok: true, outputs: [], intents }
      },
    }
    const k = rig({ scripts })
    const left = { kind: 'strategy', layer: 's', source: 'x', slots: 1, inputs: [], pick: 'long' } as const
    await k.create({ condition: 'signal', price: 0, watch: { ...LIVE, left, label: '策略' } })
    for (const close of [65, 80, 60]) k.send(10, close, 20)
    await k.settled()
    expect(seen.slice(-3)).toEqual([65, 80, 60])
    expect(k.log()).toEqual([fired(10)])
  })

  it('真忙不过来：写「盘中没跟上」，从头记，不装正常', async () => {
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    const scripts = {
      run: async (): Promise<ScriptRun> => {
        await gate
        return { ok: true, outputs: [new Float64Array(11).fill(80)], intents: [] }
      },
    }
    const k = rig({ scripts })
    const left = { kind: 'script', layer: 's', source: 'x', slots: 1, inputs: [], output: 0 } as const
    const made = k.create({ watch: { ...LIVE, left, label: '脚本' } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    k.send(10, 60, 20)
    k.send(10, 80, 20 + BEHIND_MS / 1000 + 1)
    expect(k.fault()).toMatchObject({ code: 'behind' })
    open()
    await made
    expect(k.log()).toEqual([])
    k.send(10, 80, 40)
    await k.settled()
    expect(k.fault()).toBeNull()
  })
})

describe('重启、断线', () => {
  it('重启后不重复响，停着的时候错过的合成一条，写明几次与头尾', async () => {
    const first = rig()
    await first.create()
    first.send(10, 75, 30)
    await first.clock(11, GRACE)
    expect(first.log()).toEqual([fired(10)])
    first.judge.close()
    const history = Array.from({ length: 42 }, (_, i) => bar(i, [10, 12, 14].includes(i) ? 75 : 60))
    const second = rig({ store: first.saved, now: at(40), history })
    second.judge.sync()
    await second.settled()
    const missed = { count: 2, from: at(12), to: at(14), partial: false }
    expect(second.log()).toEqual([fired(10), { bar: 14, missed }])
    await second.clock(40, GRACE)
    expect(second.log()).toHaveLength(2)
  })

  it('停机很久：往回翻页补到停的那一根', async () => {
    const first = rig()
    await first.create()
    await first.clock(11, GRACE)
    first.judge.close()
    const history = Array.from({ length: 5001 }, (_, i) => bar(i, i === 20 ? 75 : 60))
    const second = rig({ store: first.saved, now: at(5000) + 10_000, history })
    second.judge.sync()
    await second.settled()
    expect(second.log()).toEqual([{ bar: 20, missed: { count: 1, from: at(20), to: at(20), partial: false } }])
  })

  it('断线写明从几点起没在看；连上先补齐再判', async () => {
    const k = rig()
    await k.create()
    await k.status(true)
    k.fail('offline')
    await k.status(false, '重连中')
    expect(k.fault()).toEqual({ code: 'offline', detail: '重连中', since: k.now() })
    ;[75, 60, 75, 60, 75, 76].forEach((close, i) => k.truth(10 + i, close))
    await k.clock(15, 5)
    expect(k.log()).toEqual([])
    k.fail(null)
    await k.status(true)
    expect(k.fault()).toBeNull()
    expect(k.log().map(({ bar: at, missed }) => [at, missed?.count ?? 1])).toEqual([
      [12, 2],
      [14, 1],
    ])
  })

  it('仅一次的停机时响过：记一条就停，不再盯', async () => {
    const k = rig()
    await k.create({ repeat: 'once' })
    ;[60, 75, 60, 75, 60, 60, 60, 60, 60, 60, 60].forEach((close, i) => k.truth(10 + i, close))
    await k.clock(20, GRACE)
    expect(k.log()).toEqual([{ bar: 11, missed: { count: 1, from: at(11), to: at(11), partial: false } }])
    expect(k.alert().status).toBe('triggered')
    expect(k.subscriptions()).toBe(0)
  })
})

describe('「在监控」要有证据', () => {
  it('重载回来是空的：写明取不到，一直重试，好了接着看', async () => {
    const k = rig()
    await k.create()
    k.history([])
    await k.reset()
    expect(k.fault()).toMatchObject({ code: 'history' })
    ;[...Array(12)].forEach((_, i) => k.truth(i, i === 10 ? 75 : 60))
    await k.clock(11, RETRY_MS / 1000)
    expect(k.fault()).toBeNull()
    expect(k.log()).toEqual([fired(10)])
  })

  it('连着，但一整天没有新数据：主动去取，写明从几点起没在监控', async () => {
    const k = rig()
    await k.create()
    const asked = k.requests()
    const last = k.now()
    for (let time = last; time < last + 24 * 3_600_000; time += 60_000) await k.at(time)
    expect(k.requests()).toBeGreaterThan(asked + 100)
    expect(k.fault()).toMatchObject({ code: 'stale' })
    expect(k.fault()!.since).toBeLessThan(last + STALE_MS + POLL_MS)
  })

  it('休市不算：A 股夜里没有新 K 线还是在监控，开市后不来才写', async () => {
    const close = Date.UTC(2026, 0, 5, 7, 0)
    const history = Array.from({ length: 60 }, (_, i) => barAt(close - (60 - i) * MIN, 60))
    const k = rig({ symbol: '600519.XSHG', now: close + 60_000, history })
    await k.create()
    for (let time = k.now(); time < Date.UTC(2026, 0, 6, 1, 30); time += 10 * MIN) await k.at(time)
    expect(k.fault()).toBeNull()
    for (let time = k.now(); time < Date.UTC(2026, 0, 6, 1, 40); time += 5000) await k.at(time)
    expect(k.fault()).toMatchObject({ code: 'stale' })
  })

  it('取数一直不回来：到时限算失败，重新取', async () => {
    const k = rig()
    await k.create()
    k.truth(10, 75)
    k.fail('hang')
    void k.clock(11, GRACE)
    k.fail(null)
    await k.push(bar(11, 75), at(11) + 20_000)
    await k.clock(11, GRACE + 30)
    expect(k.fault()).toBeNull()
    expect(k.log()).toEqual([fired(10)])
  })
})

describe('改了参数、拖了线；到期', () => {
  const level = (price: number): AlertWatchDraft => ({
    ...PRICE,
    line: {
      drawing: 'd',
      shape: 'level',
      points: [{ time: T0, price }],
      extend: [true, true],
      coeffs: [],
      log: false,
    },
    against: '水平线',
  })

  it('收盘前 300 毫秒把线从 70 拖到 90：不拿旧的 70 报；换好后按新的判', async () => {
    const k = rig()
    await k.create({ price: 0, watch: level(70) })
    const { id } = k.alert()
    k.send(10, 80, 59.7)
    await k.act({ type: 'changing', id })
    expect(k.fault()).toMatchObject({ code: 'changing' })
    k.truth(11, 95)
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
    await k.act({ type: 'follow', id, watch: level(90), orphan: false })
    expect(k.alert().armedAt).toBe(at(10) + 59_700)
    expect(k.log()).toEqual([])
    await k.clock(12, GRACE)
    expect(k.log()).toEqual([fired(11)])
  })

  it('说了在换、新的一直没来：到点接着按原来的看，停着的那几根补判', async () => {
    const k = rig()
    await k.create({ price: 0, watch: level(70) })
    k.send(10, 80, 50)
    await k.act({ type: 'changing', id: k.alert().id })
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
    await k.at(at(10) + 50_000 + CHANGING_MS)
    expect(k.log()).toEqual([fired(10)])
  })

  it('参数改了：之前的 K 线不拿新条件回头算', async () => {
    const k = rig()
    await k.create()
    for (const minute of [10, 11]) k.send(minute, 65, 30)
    await k.act({ type: 'edit', id: k.alert().id, patch: { price: 62 } })
    for (const [minute, close] of [
      [12, 60],
      [13, 63],
      [14, 63],
    ] as const)
      k.send(minute, close, 5)
    await k.clock(14, 6)
    expect(k.log()).toEqual([fired(13)])
  })

  it('正好在 01:17 到期：01:16 那根收盘确认、判完，才算可以到期', async () => {
    const k = rig({ now: at(16) + 1000, history: Array.from({ length: 17 }, (_, i) => bar(i, 60)) })
    await k.create({ expiresAt: at(17) })
    const alert = () => k.alert() as Parameters<typeof k.judge.done>[0]
    k.send(16, 80, 50)
    await k.clock(17, 0)
    expect(k.judge.done(alert())).toBe(false)
    await k.clock(17, GRACE)
    expect(k.log()).toEqual([fired(16)])
    expect(k.judge.done(alert())).toBe(true)
  })
})

describe('指标、脚本、画线', () => {
  const line = (points: [number, number][], patch: Partial<AlertLine> = {}): AlertLine => ({
    drawing: 'd',
    shape: 'line',
    points: points.map(([minute, price]) => ({ time: at(minute), price })),
    extend: [false, false],
    coeffs: [],
    log: false,
    ...patch,
  })

  it('到期前收的最后一根还缺着：不算判完，补来以后照样报；放行了才算可以到期', async () => {
    const expiresAt = at(17) + 10_000
    for (const back of [true, false]) {
      const k = rig({ now: at(15) + 1000, history: Array.from({ length: 16 }, (_, i) => bar(i, 60)) })
      await k.create({ expiresAt })
      const done = () => k.judge.done(k.alert() as WatchedAlert)
      k.truth(17, 60)
      await k.clock(18, GRACE)
      expect(k.alert().watch!.seen).toBe(at(15))
      expect(done()).toBe(false)
      expect(k.fault()).toMatchObject({ code: 'settling' })
      if (back) {
        k.truth(16, 80)
        await k.clock(18, GRACE + RETRY_MS / 1000)
        expect(k.log().map((item) => item.bar)).toEqual([16])
      } else for (let time = k.now(); time < at(18) + ACCEPT_MS + RETRY_MS * 2; time += 5000) await k.at(time)
      expect(done()).toBe(true)
    }
  })

  it('脚本跑不起来：写明没在看，进度不动；修好以后补上', async () => {
    let result: ScriptRun = { ok: false, error: 'boom' }
    const k = rig({ scripts: { run: () => Promise.resolve(result) } })
    const left = { kind: 'strategy', layer: 's', source: 'x', slots: 0, inputs: [], pick: 'long' } as const
    await k.create({ condition: 'signal', price: 0, watch: { ...PRICE, left, label: '策略' } })
    expect(k.fault()).toMatchObject({ code: 'script', detail: 'boom' })
    k.send(11, 60)
    await k.clock(11, GRACE)
    expect(k.alert().watch!.seen).toBeNull()
    const entry = (index: number, direction: 1 | -1) => ({
      bar: index,
      kind: 'entry' as const,
      signal: 0,
      direction,
      qty: 1,
    })
    result = { ok: true, outputs: [], intents: [entry(9, -1), entry(10, 1), entry(11, 1)] }
    k.send(12, 60)
    await k.clock(12, GRACE)
    expect(k.fault()).toBeNull()
    expect(k.log().map((item) => item.bar)).toEqual([10])
  })

  it('死循环的脚本只停它自己，同时的正常脚本照判；没到重试的时候不再占线程', { timeout: 120_000 }, async () => {
    const runner = createScriptRunner({ runTimeout: 300 })
    let runs = 0
    const scripts = { run: (...job: Parameters<typeof runner.run>) => (runs++, runner.run(...job)) }
    const k = rig({ scripts })
    const head = 'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void'
    const script = (body: string): AlertWatchDraft => ({
      ...PRICE,
      left: { kind: 'script', layer: 's', source: `${head} { ${body} }`, slots: 1, inputs: [], output: 0 },
      label: body,
    })
    const [stuck, fine] = [k.create({ watch: script('while (true) {}') }), k.create({ watch: script('out(0, close)') })]
    await Promise.all([stuck, fine])
    const byLabel = (label: string) => k.saved.get().alerts.find((alert) => alert.watch!.label.includes(label))!
    expect(k.judge.fault(byLabel('while'))).toMatchObject({ code: 'script' })
    expect(k.judge.fault(byLabel('out'))).toBeNull()
    k.send(10, 80, 50)
    const before = runs
    await k.clock(11, GRACE)
    expect(k.saved.get().log.map((item) => item.watch!.label)).toEqual(['out(0, close)'])
    expect(runs).toBe(before + 1)
    expect(HUNG_RETRY_MS).toBeGreaterThan(MIN)
    await runner.close()
  })

  it('内置指标：跟图上同一段代码；K 线不够算出值时写明', async () => {
    const k = rig()
    await k.create({ watch: { ...PRICE, right: sma(3).left, against: 'SMA 3' }, price: 0 })
    expect(k.fault()).toBeNull()
    const watch = { ...PRICE, right: sma(500).left, against: 'SMA 500' }
    await k.act({ type: 'follow', id: k.alert().id, watch, orphan: false })
    expect(k.fault()).toMatchObject({ code: 'novalue' })
  })

  it('对数轴的水平通道 100–110：99 到 105 是进入', async () => {
    const k = rig({ history: Array.from({ length: 11 }, (_, i) => bar(i, 99)) })
    const channel = line(
      [
        [0, 100],
        [5, 100],
        [0, 110],
      ],
      { shape: 'channel', extend: [true, true], coeffs: [0, 1], log: true },
    )
    await k.create({ condition: 'enter', price: 0, watch: { ...PRICE, line: channel } })
    k.send(10, 105, 50)
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([fired(10)])
  })

  it('M1 上画的斜线拿到 M5 上判：跟图上一样落在包含锚点的那根，01:10 是 120', async () => {
    const five = (n: number, close: number) => bar(n * 5, close)
    const k = rig({ now: at(10) + 1000, history: [five(0, 105), five(1, 105), five(2, 105)] })
    const trend = line(
      [
        [2, 100],
        [5, 110],
      ],
      { extend: [false, true] },
    )
    await k.create({ price: 0, watch: { ...PRICE, interval: 'M5', line: trend } })
    k.truth(10, 122)
    await k.clock(15, GRACE)
    expect(k.log()).toEqual([fired(10)])
  })

  it('斜线的起点比载入的早得多：往回翻到起点，斜率跟图上一样', async () => {
    const count = 2600
    const k = rig({ now: at(count - 1) + 1000, history: Array.from({ length: count }, (_, i) => bar(i, 60)) })
    // 第 10 根到第 1010 根从 10 涨到 60：第 2599 根上是 139.45。
    const watch = {
      ...PRICE,
      line: line(
        [
          [10, 10],
          [1010, 60],
        ],
        { extend: [false, true] },
      ),
    }
    await k.create({ price: 0, watch })
    if (k.fault()?.code === 'anchor') await k.at(k.now() + 1000)
    expect(k.fault()).toBeNull()
    k.send(count - 1, 139, 50)
    await k.clock(count, GRACE)
    expect(k.log()).toEqual([])
    k.send(count, 139.6, 50)
    await k.clock(count + 1, GRACE)
    expect(k.log()).toEqual([fired(count)])
  })

  it('画线走到头：写明没在看', async () => {
    const k = rig()
    const watch = {
      ...PRICE,
      line: line([
        [0, 70],
        [11, 70],
      ]),
    }
    await k.create({ price: 0, watch })
    expect(k.fault()).toBeNull()
    k.send(11, 75, 50)
    await k.clock(12, GRACE)
    k.send(12, 75, 50)
    await k.clock(13, GRACE)
    expect(k.fault()).toMatchObject({ code: 'ended' })
    expect(k.log()).toEqual([fired(11)])
  })
})

describe('盘中只看眼下，跟收盘判定互不相干', () => {
  const day = (n: number) => Date.UTC(2026, 0, 5 + n)

  it('第 10 根没推到、补取也失败，第 12 根先响：盘中的不记进度，同时那条收盘判定照样补上第 10 根', async () => {
    const k = rig({ history: Array.from({ length: 10 }, (_, i) => bar(i, 60)), now: at(9) + 1000 })
    await k.create({ watch: LIVE })
    await k.create()
    await k.push(bar(9, 60))
    await k.clock(10, GRACE)
    k.fail('HTTP 503')
    k.truth(10, 80)
    await k.push(bar(11, 60))
    await k.push(bar(12, 60))
    await k.push(bar(12, 80), at(12) + 5000)
    k.truth(11, 60)
    k.truth(12, 80)
    k.fail(null)
    for (let time = k.now(); time < at(13) + 30_000; time += 1000) await k.at(time)
    const [live, closed] = k.saved.get().alerts
    const bars = (id: string) =>
      k.saved
        .get()
        .log.toReversed()
        .filter((item) => item.alert === id)
        .map((item) => (item.watch!.bar - T0) / MIN)
    expect(bars(live!.id)).toEqual([12])
    expect(bars(closed!.id)).toEqual([10, 12])
    expect(live!.watch!.seen).toBeNull()
  })

  it('前复权 100、100、80 改成 50、50、80，当天价没变：刷新当下、收盘确认都不响', async () => {
    const now = day(2) + 3 * 3_600_000
    const k = rig({ symbol: '600519.XSHG', now, history: [100, 100, 80].map((close, i) => barAt(day(i), close)) })
    await k.create({ watch: { ...LIVE, interval: 'D', adjust: 'forward' } })
    await k.push(barAt(day(2), 80), now + 1000)
    k.history([50, 50, 80].map((close, i) => barAt(day(i), close)))
    await k.reset()
    await k.push(barAt(day(2), 80), now + 2000)
    await k.at(Date.UTC(2026, 0, 7, 7, 5, 10))
    expect(k.log()).toEqual([])
  })

  it('数据源没了 5 秒，回来时历史最新是 80，再落回 60：不拿走之前的样子比', async () => {
    const k = rig()
    await k.create({ watch: LIVE })
    k.send(10, 60, 5)
    await k.settled()
    await k.source(false)
    await k.at(at(10) + 10_000)
    k.truth(10, 80)
    await k.source(true)
    await k.push(bar(10, 80), at(10) + 11_000)
    k.truth(10, 60)
    await k.push(bar(10, 60), at(10) + 12_000)
    await k.clock(11, GRACE)
    expect(k.log()).toEqual([])
    k.send(11, 80, 20)
    await k.settled()
    expect(k.log()).toEqual([fired(11)])
  })

  it('只有成交量变了也是新的一下：1 到 100 上穿 70', async () => {
    const k = rig()
    const left = { kind: 'study', layer: 'v', study: 'volume', inputs: {}, plot: 'volume' } as const
    await k.create({ watch: { ...LIVE, left, label: '成交量' } })
    for (const [i, volume] of [1, 100].entries()) await k.push({ ...bar(10, 60), volume }, at(10) + 10_000 + i * 1000)
    expect(k.log()).toEqual([fired(10)])
  })

  it('价格类缺了前一根照样判：第 12 根 60→80→60 响一次', async () => {
    const k = rig()
    await k.create({ watch: { ...LIVE }, condition: 'greater' })
    k.truth(11, null)
    for (const [i, close] of [60, 80, 60].entries()) await k.push(bar(12, close), at(12) + 1000 * (i + 1))
    expect(k.log()).toEqual([fired(12)])
    expect(k.fault()).toBeNull()
  })

  it('指标类缺了前一根先不判，写明；补齐后重新看一次才开始', async () => {
    const k = rig()
    await k.create({ watch: { ...sma(2), timing: 'live' } })
    k.truth(11, null)
    await k.push(bar(12, 60))
    await k.push(bar(12, 100), at(12) + 2000)
    expect(k.fault()).toMatchObject({ code: 'gap' })
    expect(k.log()).toEqual([])
    k.truth(11, 60)
    await k.clock(12, 20)
    expect(k.fault()).toBeNull()
    await k.push(bar(12, 101), at(12) + 21_000)
    expect(k.log()).toEqual([])
    await k.push(bar(12, 70), at(12) + 22_000)
    await k.push(bar(12, 90), at(12) + 23_000)
    expect(k.log()).toEqual([fired(12)])
  })

  it('接口先取到新价、随后才推来同样的一下：照样算一下', async () => {
    const k = rig({ history: [bar(0, 60), bar(5, 60), bar(10, 60)] })
    await k.create({ watch: { ...LIVE, interval: 'M5' } })
    await k.push(bar(10, 60), at(10) + 5000)
    k.truth(10, 80)
    const asked = k.requests()
    await k.at(at(10) + 5000 + POLL_MS)
    expect(k.requests()).toBeGreaterThan(asked)
    await k.push(bar(10, 80), at(10) + 70_000)
    expect(k.log()).toEqual([fired(10)])
  })
})

describe('缺口放行的条件', () => {
  it('每 15 秒一次成功一次失败：330 秒了也不放行；补回来以后算在第 10 根', async () => {
    const k = rig({ history: Array.from({ length: 10 }, (_, i) => bar(i, 60)), now: at(9) + 1000 })
    await k.create()
    await k.clock(10, GRACE)
    k.truth(10, null)
    let asked = k.requests()
    let broken = false
    const run = async (until: number) => {
      for (let time = k.now(); time < until; time += 5000) {
        const minute = Math.floor((time - T0) / MIN)
        if (minute > 10) k.truth(minute, 80)
        if (k.requests() !== asked) broken = !broken
        asked = k.requests()
        k.fail(broken ? 'HTTP 503' : null)
        await k.at(time)
      }
    }
    await run(at(12) + 330_000 + 30_000)
    expect(k.log()).toEqual([])
    expect(k.fault()).not.toBeNull()
    k.fail(null)
    k.truth(10, 80)
    for (let i = 0; i < 6; i++) await k.at(k.now() + 5000)
    expect(k.log().map((item) => item.bar)).toEqual([10])
  })

  it('放行以后那根又来了：不再响，记一条「按完整数据应响」；重启以后来的也一样', async () => {
    for (const restart of [false, true]) {
      let k = rig()
      await k.create()
      k.truth(10, null)
      const run = async (until: number) => {
        for (let time = k.now(); time < until; time += 5000) {
          const minute = Math.floor((time - T0) / MIN)
          if (minute > 10) k.truth(minute, 80)
          await k.at(time)
        }
      }
      await run(at(12) + ACCEPT_MS + RETRY_MS * 2)
      expect(k.log().map((item) => item.bar)).toEqual([11])
      const now = k.now()
      if (restart) {
        k.judge.close()
        const history = Array.from({ length: Math.floor((now - T0) / MIN) + 1 }, (_, i) => bar(i, i < 10 ? 60 : 80))
        k = rig({ store: k.saved, now, history })
        k.judge.sync()
        await k.settled()
      } else k.truth(10, 80)
      await run(now + 3 * MIN)
      expect(k.log().map((item) => item.bar)).toEqual([11])
      expect(k.late()).toEqual([{ count: 1, from: at(10), to: at(10), hits: 1 }])
    }
  })

  it('指标预热不够不放行：六分钟后还停着写明；补来第 8 根以后报出第 10 根', async () => {
    const k = rig({ history: [bar(9, 60), bar(10, 60)] })
    await k.create({ watch: sma(2) })
    k.truth(10, 100)
    const run = async (until: number) => {
      for (let time = k.now(); time < until; time += 5000) {
        const minute = Math.floor((time - T0) / MIN)
        if (minute > 10) k.truth(minute, 100)
        await k.at(time)
      }
    }
    await run(at(16) + 30_000)
    expect(k.fault()).toMatchObject({ code: 'novalue' })
    expect(k.alert().watch!.seen).toBeNull()
    k.truth(8, 60)
    await run(at(17) + 30_000)
    expect(k.log().map((item) => item.bar)).toEqual([10])
  })
})

describe('有没有在监控，看推送', () => {
  const day = (n: number) => Date.UTC(2026, 0, 5 + n)
  const daily = (closes: number[]) => closes.map((close, i) => barAt(day(i), close))

  it('BTC 日线开盘后历史只给到昨天、一小时没有推送：收盘后的写「靠定时取数」，盘中的没在看', async () => {
    const k = rig({ history: daily([60, 60]), now: day(1) + 23 * 3_600_000 })
    await k.create({ watch: { ...PRICE, interval: 'D' } })
    await k.create({ watch: { ...LIVE, interval: 'D' } })
    for (let time = day(2) - 60_000; time <= day(2) + 3_600_000; time += 30_000) {
      if (time < day(2)) await k.push(barAt(day(1), 60 + (time % 7)), time)
      await k.at(time)
    }
    expect(k.fault()).toMatchObject({ code: 'polling' })
    expect(k.judge.fault(k.saved.get().alerts[1]!)).toMatchObject({ code: 'stale' })
    // 今天这根收了、接口还是只给到昨天：取数也拿不到了。
    await k.at(day(3) + 63_000)
    await k.at(day(3) + 90_000)
    expect(k.fault()).toMatchObject({ code: 'stale' })
  })

  it('推送断了、定时取数还行：收盘后的照样判、照样响，写「靠定时取数」；取数也不行才算没在监控', async () => {
    for (const broken of ['quiet', 'offline']) {
      const k = rig()
      await k.create()
      await k.push(bar(10, 60), at(10) + 2000)
      if (broken === 'offline') await k.status(false)
      const run = async (until: number) => {
        for (let time = k.now(); time < until; time += 5000) {
          const minute = Math.floor((time - T0) / MIN)
          k.truth(minute, minute === 13 ? 80 : 60)
          await k.at(time)
        }
      }
      await run(at(15))
      expect({ broken, fault: k.fault() }).toMatchObject({ broken, fault: { code: 'polling' } })
      expect(k.log()).toEqual([fired(13)])
      k.fail('HTTP 503')
      await run(at(17))
      expect(k.fault()).toMatchObject({ code: broken === 'offline' ? 'offline' : 'history' })
      k.fail(null)
      await run(at(19))
      expect(k.fault()).toMatchObject({ code: 'polling' })
      if (broken === 'offline') await k.status(true)
      await k.push(bar(19, 60), at(19) + 2000)
      expect(k.fault()).toBeNull()
    }
  })

  it('接口里价在动、推送没来：没在监控；接口跟最后推来的一样，是真没动静', async () => {
    const k = rig()
    await k.create({ watch: LIVE })
    await k.push(bar(10, 60), at(10) + 2000)
    const run = async (minutes: number, close: (minute: number) => number, volume: number) => {
      const until = k.now() + minutes * MIN
      for (let time = k.now(); time < until; time += 5000) {
        const minute = Math.floor((time - T0) / MIN)
        for (let i = 10; i <= minute; i++) k.truth(i, close(i), volume)
        await k.at(time)
      }
    }
    await run(5, () => 60, 0)
    expect(k.fault()).toBeNull()
    await run(5, (minute) => 60 + minute, 1)
    expect(k.fault()).toMatchObject({ code: 'stale' })
  })
})

it('同一个脚本两组参数，一组死循环：另一组照判', { timeout: 120_000 }, async () => {
  const runner = createScriptRunner({ runTimeout: 300 })
  const k = rig({ scripts: runner })
  const head = 'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void'
  const source = `${head} { if (input(0) == 0) { while (true) {} } out(0, close) }`
  const watch = (input: number): AlertWatchDraft => ({
    ...PRICE,
    left: { kind: 'script', layer: 's', source, slots: 1, inputs: [input], output: 0 },
    label: `参数 ${input}`,
  })
  await k.create({ watch: watch(0) })
  await k.create({ watch: watch(1) })
  const [bad, good] = k.saved.get().alerts as Parameters<typeof k.judge.fault>[0][]
  expect(k.judge.fault(bad!)).toMatchObject({ code: 'script' })
  expect(k.judge.fault(good!)).toBeNull()
  k.send(10, 80, 50)
  await k.clock(11, GRACE)
  expect(k.saved.get().log.map((item) => item.watch!.label)).toEqual(['参数 1'])
  await runner.close()
})

it('对数轴的水平线 70：收在 70 就是碰到，跟线性轴一样响', async () => {
  for (const log of [false, true]) {
    const k = rig()
    const line: AlertLine = {
      drawing: 'd',
      shape: 'level',
      points: [{ time: T0, price: 70 }],
      extend: [true, true],
      coeffs: [],
      log,
    }
    await k.create({ price: 0, watch: { ...PRICE, line, against: '水平线' } })
    k.send(10, 70, 50)
    await k.clock(11, GRACE)
    expect({ log, bars: k.log() }).toEqual({ log, bars: [fired(10)] })
  }
})

it('没有这个品种的数据源：写明；停了的不订', async () => {
  const k = rig()
  await k.create({ symbol: 'X.NOPE' })
  expect(k.fault()).toEqual({ code: 'source' })
  expect(k.subscriptions()).toBe(0)
})

describe('交易日历', () => {
  it('A 股日线、周线按下午收盘算，不等到第二天早上；加密按 UTC', () => {
    const day = Date.UTC(2026, 0, 5)
    for (const symbol of ['600519.SH', '600519.XSHG']) {
      const end = (interval: string) => barCalendar(symbol, interval)!.end(day)
      expect(end('D')).toBe(Date.UTC(2026, 0, 5, 7, 5))
      expect(end('W')).toBe(Date.UTC(2026, 0, 9, 7, 5))
      expect(end('M5')).toBe(day + 5 * MIN)
    }
    expect(barCalendar('BTCUSDT.OKX', 'D')!.end(day)).toBe(Date.UTC(2026, 0, 6))
  })
  it('午休、夜里、周末之后的下一根', () => {
    const cn = barCalendar('600519.XSHG', 'M1')!
    expect(cn.next(Date.UTC(2026, 0, 5, 3, 29))).toBe(Date.UTC(2026, 0, 5, 5, 0))
    expect(cn.next(Date.UTC(2026, 0, 9, 6, 59))).toBe(Date.UTC(2026, 0, 12, 1, 30))
    expect(barCalendar('600519.XSHG', 'D')!.next(Date.UTC(2026, 0, 9))).toBe(Date.UTC(2026, 0, 12))
    expect(barCalendar('X.UNKNOWN', 'M1')!.known).toBe(false)
  })
})
