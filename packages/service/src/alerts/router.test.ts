// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { InboxInput } from '../inbox/store.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import { createRouter, ESCALATE_AFTER_MS, GROUP_WAIT_MS, type Destination, type Silence } from './router.ts'

function rig(options: { silences?: Silence[]; open?: () => boolean; fail?: string[] } = {}) {
  let now = 0
  const timers: { at: number; run: () => void; live: boolean }[] = []
  const sent: { destination: string; text: string; data: Record<string, unknown> }[] = []
  const inbox: InboxInput[] = []
  const failures: string[] = []
  const destinations: Destination[] = [
    { id: 'a', name: 'feishu-a', url: 'https://example.invalid/a', preset: 'json', enabled: true },
    { id: 'b', name: 'feishu-b', url: 'https://example.invalid/b', preset: 'json', enabled: true },
    { id: 'c', name: 'off', url: 'https://example.invalid/c', preset: 'json', enabled: false },
  ]
  const router = createRouter({
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run, live: true }
      timers.push(timer)
      return () => {
        timer.live = false
      }
    },
    destinations: () => destinations,
    silences: () => options.silences ?? [],
    publish: (input) => inbox.push(input),
    isOpen: options.open ?? (() => true),
    send: async (destination, text, data) => {
      sent.push({ destination: destination.name, text, data })
      return options.fail?.includes(destination.name)
        ? { ok: false, attempts: 3, reason: `${destination.name}：HTTP 500` }
        : { ok: true, attempts: 1 }
    },
    failed: (destination, reason) => failures.push(`${destination}|${reason}`),
  })
  const advance = (ms: number) => {
    now += ms
    for (const timer of timers) {
      if (!timer.live || timer.at > now) continue
      timer.live = false
      timer.run()
    }
  }
  let n = 0
  const event = (over: Partial<MonitorEvent> = {}): MonitorEvent => ({
    id: `e${++n}`,
    at: now,
    tier: 'action',
    needsAction: true,
    code: 'alert.price',
    subject: 'BTCUSDT.OKX',
    detail: 'crossed 70000',
    resolvedAt: null,
    ...over,
  })
  return { router, advance, sent, inbox, failures, event, setNow: (value: number) => (now = value) }
}

describe('通知路由', () => {
  it('要人处理的事先攒一个窗口，到点只发一条给每个开着的渠道', async () => {
    const { router, advance, sent, event } = rig()
    router.handle(event())
    expect(sent).toEqual([])
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.map((item) => item.destination)).toEqual(['feishu-a', 'feishu-b'])
    expect(sent[0]?.text).toContain('BTCUSDT.OKX')
    expect(sent[0]?.text).toContain('crossed 70000')
  })

  it('同类事件窗口内五次只推一条合并通知，带次数', async () => {
    const { router, advance, sent, event } = rig()
    for (let i = 0; i < 5; i += 1) {
      router.handle(event({ detail: `tick ${i}` }))
      advance(1000)
    }
    advance(GROUP_WAIT_MS)
    await router.settled()
    const forA = sent.filter((item) => item.destination === 'feishu-a')
    expect(forA).toHaveLength(1)
    expect(forA[0]?.data.count).toBe(5)
    expect(forA[0]?.text).toContain('同类事件 5 次')
  })

  it('告警只勾了几个渠道：只推那几个；勾的渠道不同的不合并成一条', async () => {
    const { router, advance, sent, event } = rig()
    router.handle(event({ to: ['b'], detail: 'only b' }))
    router.handle(event({ detail: 'everyone' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.filter((item) => item.text.includes('only b')).map((item) => item.destination)).toEqual(['feishu-b'])
    expect(sent.filter((item) => item.text.includes('everyone')).map((item) => item.destination)).toEqual([
      'feishu-a',
      'feishu-b',
    ])
  })

  it('不同告警推往同一批渠道也不合并：各推各的，各带自己的消息；同一条告警窗口内连着触发仍合并', async () => {
    const { router, advance, sent, event } = rig()
    router.handle(event({ key: 'alert.price:a1', detail: 'message one' }))
    router.handle(event({ key: 'alert.price:a2', detail: 'message two' }))
    router.handle(event({ key: 'alert.price:a1', detail: 'message one again' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    const toA = sent.filter((item) => item.destination === 'feishu-a')
    expect(toA).toHaveLength(2)
    expect(toA.find((item) => item.text.includes('message two'))?.data.count).toBe(1)
    const one = toA.find((item) => item.text.includes('message one again'))
    expect(one?.data.count).toBe(2)
    expect(toA.some((item) => item.text.includes('message two') && item.text.includes('message one'))).toBe(false)
  })

  it('to 是空数组（一个渠道都不推）：不推送、不进升级，通知中心写明', async () => {
    const { router, advance, sent, inbox, event } = rig()
    router.handle(event({ to: [], key: 'alert.price:a1' }))
    advance(GROUP_WAIT_MS)
    router.tick()
    advance(ESCALATE_AFTER_MS + 1)
    router.tick()
    await router.settled()
    expect(sent).toEqual([])
    expect(router.escalatedKeys()).toEqual([])
    expect(inbox[0]?.body).toContain('没有勾推送渠道')
  })

  it('不同类的各发各的', async () => {
    const { router, advance, sent, event } = rig()
    router.handle(event())
    router.handle(event({ code: 'link.down', subject: 'okx' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.filter((item) => item.destination === 'feishu-a')).toHaveLength(2)
  })

  it('静默窗口内：不推送，但通知中心有记录并写明静默', async () => {
    const { router, advance, sent, inbox, event } = rig({
      silences: [{ id: 's', from: 0, to: 60_000, note: '维护', code: 'alert.price' }],
    })
    router.handle(event())
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
    expect(inbox).toHaveLength(1)
    expect(inbox[0]?.body).toContain('静默中')
    expect(inbox[0]?.body).toContain('维护')
  })

  it('推送之后才加的静默：到点也不升级；静默过了还没解除再升级', async () => {
    const silences: Silence[] = []
    const { router, advance, sent, event } = rig({ silences })
    router.handle(event({ code: 'link.down', key: 'link.down:x' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    const base = sent.length
    expect(base).toBeGreaterThan(0)
    silences.push({ id: 's', from: 0, to: GROUP_WAIT_MS + ESCALATE_AFTER_MS + 10_000, note: '', code: 'link.down' })
    advance(ESCALATE_AFTER_MS)
    router.tick()
    await router.settled()
    expect(sent.length).toBe(base)
    expect(router.escalatedKeys()).toEqual([])
    advance(20_000)
    router.tick()
    await router.settled()
    expect(sent.length).toBe(base * 2)
    expect(router.escalatedKeys()).toEqual(['link.down:x'])
  })

  it('投递记录带事件编号，界面据此对回触发', async () => {
    const { router, advance, event } = rig()
    router.handle(event({ ref: 't1' }))
    router.handle(event({ ref: 't2' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(router.deliveries().every((item) => item.refs.join() === 't1,t2')).toBe(true)
  })

  it('静默只管匹配的：别的事件码照推', async () => {
    const { router, advance, sent, event } = rig({
      silences: [{ id: 's', from: 0, to: 60_000, note: '', code: 'link.down' }],
    })
    router.handle(event())
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.length).toBeGreaterThan(0)
  })

  it('notice 与 record：notice 只进通知中心，record 什么都不做', async () => {
    const { router, advance, sent, inbox, event } = rig()
    router.handle(event({ tier: 'notice', needsAction: false }))
    router.handle(event({ tier: 'record', needsAction: false }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
    expect(inbox).toHaveLength(1)
  })

  it('一个渠道失败：写明原因，别的渠道照发', async () => {
    const { router, advance, sent, failures, event } = rig({ fail: ['feishu-a'] })
    router.handle(event())
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.map((item) => item.destination)).toEqual(['feishu-a', 'feishu-b'])
    expect(failures).toEqual(['feishu-a|feishu-a：HTTP 500'])
    expect(router.deliveries().map((item) => [item.destination, item.ok])).toEqual(
      expect.arrayContaining([
        ['feishu-a', false],
        ['feishu-b', true],
      ]),
    )
  })

  it('带键的要人处理的事一直没解除：隔升级延迟再推一次，解除了就不再推', async () => {
    let open = true
    const { router, advance, sent, event } = rig({ open: () => open })
    router.handle(event({ code: 'link.down', key: 'link.down:x' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    const base = sent.length
    advance(ESCALATE_AFTER_MS - 1)
    router.tick()
    await router.settled()
    expect(sent.length).toBe(base)
    advance(2)
    router.tick()
    await router.settled()
    expect(sent.length).toBe(base * 2)
    expect(sent.at(-1)?.data.escalated).toBe(true)
    open = false
    advance(ESCALATE_AFTER_MS)
    router.tick()
    await router.settled()
    expect(sent.length).toBe(base * 2)
  })

  // A 股监控规则的命中（#2169）：普通、警告级别是 notice，重要是 action；notice 只有自己点了渠道才推。
  describe('A 股监控的事件', () => {
    const hit = (over: Partial<MonitorEvent> = {}) =>
      ({
        tier: 'notice',
        needsAction: false,
        code: 'alert.ashare',
        subject: '涨停监控',
        detail: 'hit',
        ...over,
      }) as Partial<MonitorEvent>

    it('notice 不点渠道：只进通知中心，不推；写明原因', async () => {
      const { router, advance, sent, inbox, event } = rig()
      router.handle(event(hit()))
      advance(GROUP_WAIT_MS)
      await router.settled()
      expect(sent).toEqual([])
      expect(inbox).toHaveLength(1)
      expect(inbox[0]!.body).toContain('只记录，不推送')
    })

    it('notice 点了渠道：只推点的那个；渠道是空的也不推', async () => {
      const { router, advance, sent, inbox, event } = rig()
      router.handle(event(hit({ to: ['b'], detail: 'to b' })))
      router.handle(event(hit({ to: [], detail: 'to nobody' })))
      advance(GROUP_WAIT_MS)
      await router.settled()
      expect(sent.map((item) => [item.destination, item.text.includes('to b')])).toEqual([['feishu-b', true]])
      expect(inbox.find((item) => item.body.includes('to nobody'))!.body).toContain('只记录，不推送')
    })

    it('notice 点了渠道，静默期里也不推（仍进通知中心）', async () => {
      const { router, advance, sent, inbox, event } = rig({
        silences: [{ id: 's', from: 0, to: 60_000, code: 'alert.ashare', note: '开会' }],
      })
      router.handle(event(hit({ to: ['a'] })))
      advance(GROUP_WAIT_MS)
      await router.settled()
      expect(sent).toEqual([])
      expect(inbox[0]!.body).toContain('静默中')
    })

    it('命中各推各的：同一规则同一窗口里的几只票不合并成一条', async () => {
      const { router, advance, sent, event } = rig()
      router.handle(event(hit({ to: ['a'], detail: 'stock one' })))
      router.handle(event(hit({ to: ['a'], detail: 'stock two' })))
      advance(GROUP_WAIT_MS)
      await router.settled()
      expect(sent.map((item) => item.data.count)).toEqual([1, 1])
      expect(sent.map((item) => item.text).join('\n')).toContain('stock two')
    })

    it('重要级别（action）不点渠道：推到所有开着的渠道，没有键就不升级', async () => {
      const { router, advance, sent, event } = rig()
      router.handle(event({ code: 'alert.ashare', subject: '涨停监控', detail: 'big' }))
      advance(GROUP_WAIT_MS)
      await router.settled()
      expect(sent.map((item) => item.destination)).toEqual(['feishu-a', 'feishu-b'])
      advance(ESCALATE_AFTER_MS)
      router.tick()
      await router.settled()
      expect(sent).toHaveLength(2)
    })
  })
})
