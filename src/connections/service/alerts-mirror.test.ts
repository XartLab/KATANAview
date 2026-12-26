// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { AlertBook, AlertTrigger } from '@katanaview/alerts'
import { createAlertMirror, runAlertAction } from './alerts-mirror'
import { createMonitorClient, parseAlertResult, parseAlertsView } from './monitor'
import type { AlertsRead } from './monitor'

const trigger = (id: string): AlertTrigger => ({
  id,
  alert: 'a-1',
  symbol: 'SIM1USDT.SIM',
  condition: 'above',
  price: 100,
  upper: null,
  window: null,
  at: 1,
  last: 101,
})
const changed = (rev: string, ids: string[], extra: { unjudged?: string[] } = {}): AlertsRead => ({
  kind: 'changed',
  view: {
    rev,
    at: 0,
    book: { alerts: [], log: ids.map(trigger) } as AlertBook,
    escalated: [],
    unjudged: extra.unjudged ?? [],
    faults: {},
  },
})

describe('告警镜像：轮询、304、断线', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('起一次就读，之后每个周期读一次；带上次的指纹，304 不动内容；没人用了就停', async () => {
    const reads: (string | null)[] = []
    const answers: AlertsRead[] = [changed('r1', ['t-1']), { kind: 'same' }, changed('r2', ['t-2', 't-1'])]
    const mirror = createAlertMirror(async (rev) => {
      reads.push(rev)
      return answers.shift() ?? { kind: 'same' }
    }, 1000)
    expect(mirror.get().link).toBe('pending')
    const stop = mirror.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(mirror.get()).toMatchObject({ link: 'online', rev: 'r1' })
    const first = mirror.get().book
    await vi.advanceTimersByTimeAsync(1000)
    expect(mirror.get().book).toBe(first)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mirror.get().book.log.map((item) => item.id)).toEqual(['t-2', 't-1'])
    expect(reads).toEqual([null, 'r1', 'r1'])
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(reads).toHaveLength(3)
  })

  it('几处各开各的只读一份，最后一个关掉才停', async () => {
    let reads = 0
    const mirror = createAlertMirror(async () => {
      reads += 1
      return { kind: 'same' }
    }, 1000)
    const a = mirror.start()
    const b = mirror.start()
    await vi.advanceTimersByTimeAsync(2000)
    expect(reads).toBe(3)
    a()
    a()
    await vi.advanceTimersByTimeAsync(1000)
    expect(reads).toBe(4)
    b()
    await vi.advanceTimersByTimeAsync(3000)
    expect(reads).toBe(4)
  })

  it('补记的那种（跳过去的 K 线后来又到了）只进记录，不当成触发报出去', async () => {
    const late = { ...trigger('t-1'), watch: { late: { count: 1, from: 0, to: 0, hits: 1 } } as never }
    const second = changed('r2', [])
    if (second?.kind === 'changed') second.view.book = { alerts: [], log: [late] }
    const answers: AlertsRead[] = [changed('r1', []), second]
    const mirror = createAlertMirror(async () => answers.shift() ?? null, 1000)
    const fired = vi.fn()
    mirror.onFired(fired)
    await mirror.refresh()
    await mirror.refresh()
    expect(mirror.get().book.log).toHaveLength(1)
    expect(fired).not.toHaveBeenCalled()
  })

  it('读不到标 offline、内容留着最后一次读到的；恢复后标回 online', async () => {
    const answers: AlertsRead[] = [changed('r1', ['t-1']), null, { kind: 'same' }]
    const mirror = createAlertMirror(async () => answers.shift() ?? null, 1000)
    await mirror.refresh()
    expect(mirror.get().link).toBe('online')
    await mirror.refresh()
    expect(mirror.get()).toMatchObject({ link: 'offline', rev: 'r1' })
    expect(mirror.get().book.log).toHaveLength(1)
    await mirror.refresh()
    expect(mirror.get().link).toBe('online')
  })

  it('告警簿里没有的生效告警标出来：unjudged 跟着读到的走', async () => {
    const mirror = createAlertMirror(async () => changed('r1', [], { unjudged: ['a-9'] }), 1000)
    await mirror.refresh()
    expect(mirror.get().unjudged).toEqual(['a-9'])
  })
})

describe('告警镜像：新触发', () => {
  it('第一次读到的只当起点；之后只报没见过的 id，旧的在前新的在后；断线再连上不重报', async () => {
    const answers: AlertsRead[] = [
      changed('r1', ['t-1']),
      changed('r2', ['t-3', 't-2', 't-1']),
      null,
      changed('r3', ['t-3', 't-2', 't-1']),
      changed('r4', []),
      changed('r5', ['t-3']),
    ]
    const mirror = createAlertMirror(async () => answers.shift() ?? null, 1000)
    const heard: string[][] = []
    mirror.onFired((fired) => heard.push(fired.map((item) => item.id)))
    await mirror.refresh()
    expect(heard).toEqual([])
    await mirror.refresh()
    expect(heard).toEqual([['t-2', 't-3']])
    await mirror.refresh()
    await mirror.refresh()
    await mirror.refresh()
    // 清空记录后同一个 id 又出现：只在记录里重新出现时当新的报一次（记录被清过，旧 id 已经不在「见过」里）。
    await mirror.refresh()
    expect(heard).toEqual([['t-2', 't-3'], ['t-3']])
  })

  it('取消订阅后不再报', async () => {
    const answers: AlertsRead[] = [changed('r1', []), changed('r2', ['t-1'])]
    const mirror = createAlertMirror(async () => answers.shift() ?? null, 1000)
    const heard: string[] = []
    const off = mirror.onFired((fired) => heard.push(...fired.map((item) => item.id)))
    await mirror.refresh()
    off()
    await mirror.refresh()
    expect(heard).toEqual([])
  })

  it('写完立刻读：读到一半时又要读，等这一次读完再补一次，拿到的是写之后的内容', async () => {
    const gates: (() => void)[] = []
    let reads = 0
    const mirror = createAlertMirror(
      () =>
        new Promise<AlertsRead>((resolve) => {
          reads += 1
          const n = reads
          gates.push(() => resolve(changed(`r${n}`, [])))
        }),
      1000,
    )
    const first = mirror.refresh()
    const second = mirror.refresh()
    expect(reads).toBe(1)
    gates.shift()!()
    await vi.waitFor(() => expect(reads).toBe(2))
    gates.shift()!()
    await Promise.all([first, second])
    expect(mirror.get().rev).toBe('r2')
  })
})

describe('发给服务的修改', () => {
  const refresh = vi.fn(async () => {})
  beforeEach(() => refresh.mockClear())

  it('服务回了答案：原样给出，并立刻刷新镜像', async () => {
    const act = vi.fn(async () => ({ ok: true as const, value: { ok: true, id: 'a-1' } }))
    const outcome = await runAlertAction(
      { type: 'create', symbol: 'X', condition: 'above', price: 1 },
      { act, mirror: { refresh } },
    )
    expect(outcome).toEqual({ ok: true, result: { ok: true, id: 'a-1' } })
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('服务拒绝的修改（回 ok:false 的 AlertResult）也是服务的回答，带着服务给的话', async () => {
    const message = { id: 'alerts.rule.priceBelowZero', message: '价格要大于 0' }
    const act = async () => ({ ok: true as const, value: { ok: false, message } })
    expect(await runAlertAction({ type: 'clearLog' }, { act, mirror: { refresh } })).toEqual({
      ok: true,
      result: { ok: false, message },
    })
  })

  it('没连上是 offline，服务回错误码或回答认不得是 refused；都不刷新', async () => {
    const down = async () => ({ ok: false as const, error: 'offline' })
    const bad = async () => ({ ok: false as const, error: 'http 400' })
    const odd = async () => ({ ok: true as const, value: { nope: 1 } })
    expect(await runAlertAction({ type: 'clearLog' }, { act: down, mirror: { refresh } })).toEqual({
      ok: false,
      reason: 'offline',
    })
    expect(await runAlertAction({ type: 'clearLog' }, { act: bad, mirror: { refresh } })).toEqual({
      ok: false,
      reason: 'refused',
    })
    expect(await runAlertAction({ type: 'clearLog' }, { act: odd, mirror: { refresh } })).toEqual({
      ok: false,
      reason: 'refused',
    })
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('读写接口的形状', () => {
  const endpoint = async () => ({ url: 'http://127.0.0.1:1', token: 't' })
  const raw = { rev: 'r', at: 5, alerts: [], log: [], escalated: ['a-1'], unjudged: [] }

  it('镜像的响应：顶层字段对才收，告警簿用 decodeAlerts 解（认不得的条目丢掉）', () => {
    expect(parseAlertsView(raw)).toMatchObject({ rev: 'r', escalated: ['a-1'], book: { alerts: [], log: [] } })
    expect(parseAlertsView({ ...raw, rev: 1 })).toBeNull()
    expect(parseAlertsView({ ...raw, unjudged: [1] })).toBeNull()
    expect(parseAlertsView({ ...raw, log: 'x' })).toBeNull()
    expect(parseAlertsView({ ...raw, log: [{ id: 'x' }] })?.book.log).toEqual([])
  })

  it('告警修改的回答：形状对才收', () => {
    expect(parseAlertResult({ ok: true, id: 'a-1' })).toEqual({ ok: true, id: 'a-1' })
    expect(parseAlertResult({ ok: false, message: { id: 'x', message: 'm' } })).toEqual({
      ok: false,
      message: { id: 'x', message: 'm' },
    })
    expect(parseAlertResult({ ok: false })).toBeNull()
    expect(parseAlertResult(null)).toBeNull()
  })

  it('读：带指纹发 ?rev=，304 是 same，读不到是 null', async () => {
    const urls: string[] = []
    const reply = (status: number, body?: unknown) => async (input: string) => {
      urls.push(input)
      return new Response(body === undefined ? null : JSON.stringify(body), { status })
    }
    expect(await createMonitorClient(endpoint, reply(200, raw)).alerts(null)).toMatchObject({ kind: 'changed' })
    expect(await createMonitorClient(endpoint, reply(304)).alerts('r')).toEqual({ kind: 'same' })
    expect(await createMonitorClient(endpoint, reply(404, { error: 'not_found' })).alerts('r')).toBeNull()
    expect(await createMonitorClient(endpoint, reply(200, { nope: 1 })).alerts(null)).toBeNull()
    expect(await createMonitorClient(async () => null).alerts(null)).toBeNull()
    expect(urls).toEqual([
      'http://127.0.0.1:1/monitor/alerts',
      'http://127.0.0.1:1/monitor/alerts?rev=r',
      'http://127.0.0.1:1/monitor/alerts?rev=r',
      'http://127.0.0.1:1/monitor/alerts',
    ])
  })
})
