// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PARAMS, SESSIONS, type Activity, type AttentionParams, type Session } from '@katanaview/attention'
import { describe, expect, it } from 'vite-plus/test'
import { createAttentionStore, type AttentionStore } from '../attention/store.ts'
import type { InboxInput } from '../inbox/store.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import { createRouter, ESCALATE_AFTER_MS, GROUP_WAIT_MS, type Destination, type Silence } from './router.ts'

function rig(
  options: {
    silences?: Silence[]
    open?: () => boolean
    fail?: string[]
    /** 事件的敞口；不给是 0（与持仓无关）。 */
    exposure?: (event: MonitorEvent) => number
    activity?: Activity
    session?: Session
    params?: AttentionParams
    store?: AttentionStore
  } = {},
) {
  let now = 0
  let activity: Activity = options.activity ?? 'idle'
  const store =
    options.store ??
    createAttentionStore({
      ...(options.params ? { params: options.params } : {}),
      after: () => () => {},
    })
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
    exposure: options.exposure ?? (() => 0),
    context: () => ({ session: options.session ?? 'intraday', activity, now }),
    attention: store,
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
  return {
    router,
    advance,
    sent,
    inbox,
    failures,
    event,
    store,
    setNow: (value: number) => (now = value),
    setActivity: (value: Activity) => (activity = value),
  }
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
    router.handle(event({ tier: 'notice', needsAction: false, code: 'link.up' }))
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
})

describe('通知路由接上注意力路由（#2209）', () => {
  const SAFETY: Partial<MonitorEvent> = { code: 'instance.error', subject: 'bot-1', key: 'instance.error:bot-1' }
  /** 把盘中的打断预算压到 2 次 / 小时、疲劳项关掉、步长调大：几次打断就能看到门槛价把下一条普通事件压下去。 */
  const tight: AttentionParams = {
    ...DEFAULT_PARAMS,
    fatigue: 0,
    eta: 1,
    budgetPerHour: { ...DEFAULT_PARAMS.budgetPerHour, intraday: 2 },
  }

  it('安全类：预算已超、用户正在下单，照样推送', async () => {
    const { router, advance, sent, inbox, store, setActivity, event } = rig({ exposure: () => 1, activity: 'ordering' })
    // 每个时段的门槛价都顶到天上，普通事件无论如何打不断。
    store.update({ ...store.state(), lambda: Object.fromEntries(SESSIONS.map((s) => [s, 1e9])) as never })
    setActivity('ordering')
    router.handle(event(SAFETY))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.length).toBeGreaterThan(0)
    expect(inbox[0]?.attention).toMatchObject({ channel: 'interrupt', reason: 'safety' })
    expect(inbox[0]?.body).toContain('安全类必推')
  })

  it('用户自己建的规则（价格告警、监控规则）：预算已超、用户离开，照样推，收件箱写「你建的规则，照推」，不记进预算', async () => {
    const { router, advance, sent, inbox, store, event } = rig({ activity: 'away' })
    store.update({ ...store.state(), lambda: Object.fromEntries(SESSIONS.map((s) => [s, 1e9])) as never })
    router.handle(event({ code: 'alert.price' }))
    router.handle(event({ code: 'alert.health', subject: 'trend-btc' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.some((item) => item.text.includes('价格告警'))).toBe(true)
    expect(sent.some((item) => item.text.includes('监控告警'))).toBe(true)
    expect(inbox.map((item) => item.attention)).toEqual([
      expect.objectContaining({ channel: 'interrupt', reason: 'user' }),
      expect.objectContaining({ channel: 'interrupt', reason: 'user' }),
    ])
    expect(inbox[0]?.body).toContain('你建的规则，照推')
    expect(store.state().interrupts).toEqual([])
  })

  it('用户自己建的规则被静默时也不推', async () => {
    const { router, advance, sent, event } = rig({
      silences: [{ id: 's', from: 0, to: 60_000, note: '', code: 'alert.price' }],
    })
    router.handle(event({ code: 'alert.price' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
  })

  it('用户离开（away）时，系统自己产生的 notice 不会因为离开被压：敞口约 2% 的照推', async () => {
    const { router, advance, sent, inbox, event } = rig({ activity: 'away', exposure: () => 0.0225 })
    router.handle(event({ tier: 'notice', needsAction: false, code: 'link.up' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.length).toBeGreaterThan(0)
    expect(inbox[0]?.attention).toMatchObject({ channel: 'interrupt', reason: 'best' })
  })

  it('安全类被静默时不推，收件箱写静默', async () => {
    const { router, advance, sent, inbox, event } = rig({
      exposure: () => 1,
      silences: [{ id: 's', from: 0, to: 60_000, note: '维护', code: 'instance.error' }],
    })
    router.handle(event(SAFETY))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
    expect(inbox[0]?.body).toContain('静默中')
    expect(inbox[0]?.attention).toBeUndefined()
  })

  it('静默也管 notice：notice 在静默期里不推，写静默', async () => {
    const { router, advance, sent, inbox, event } = rig({
      exposure: () => 1,
      silences: [{ id: 's', from: 0, to: 60_000, note: '', code: 'link.up' }],
    })
    router.handle(event({ tier: 'notice', needsAction: false, code: 'link.up' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
    expect(inbox[0]?.body).toContain('静默中')
  })

  it('与持仓无关的 notice：不推，进收件箱，原因是与持仓无关', async () => {
    const { router, advance, sent, inbox, event } = rig()
    router.handle(event({ tier: 'notice', needsAction: false, code: 'link.up' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
    expect(inbox).toHaveLength(1)
    expect(inbox[0]?.attention).toMatchObject({ channel: 'digest', reason: 'unrelated' })
    expect(inbox[0]?.body).toContain('与持仓无关')
  })

  it('跟持仓有关的 notice 算出来是打断就推（以前 notice 从不推）', async () => {
    const { router, advance, sent, inbox, event } = rig({ exposure: () => 1 })
    router.handle(event({ tier: 'notice', needsAction: false, code: 'link.up' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent.length).toBeGreaterThan(0)
    expect(inbox[0]?.attention).toMatchObject({ channel: 'interrupt', reason: 'best' })
  })

  it('同一时段里普通 action 打断超过预算后，下一条只进收件箱，原因是预算；安全类不受影响', async () => {
    const { router, advance, sent, inbox, event } = rig({
      params: tight,
      exposure: (e) => (e.code === 'instance.error' ? 1 : 0),
    })
    // 八条不同码的 action：各自开一组，各算一次打断（预算 2 次 / 小时）。
    for (let i = 0; i < 8; i += 1) router.handle(event({ code: `x.${i}`, subject: `s${i}` }))
    advance(59 * 60_000)
    router.tick()
    await router.settled()
    const before = sent.length
    router.handle(event({ code: 'x.next', subject: 'next' }))
    advance(GROUP_WAIT_MS)
    router.handle(event({ ...SAFETY }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    const next = inbox.find((item) => item.title?.includes('x.next'))
    expect(next?.attention).toMatchObject({ reason: 'budget' })
    expect(next?.attention?.channel).not.toBe('interrupt')
    expect(next?.body).toContain('这一小时打断已多')
    // 被压下的那条没有发出去；安全类照推（发出去的条数只因安全类多了）。
    expect(sent.some((item) => item.text.includes('x.next'))).toBe(false)
    expect(sent.length).toBeGreaterThan(before)
    expect(sent.some((item) => item.text.includes('bot-1') || item.text.includes('instance.error'))).toBe(true)
  })

  it('同一组里合并进来的事件不算新的打断', () => {
    const { router, store, event } = rig()
    for (let i = 0; i < 5; i += 1) router.handle(event({ code: 'x.merge', detail: `tick ${i}` }))
    expect(store.state().interrupts).toHaveLength(1)
  })

  it('安全类的打断不记进预算：不会把普通事件的门槛抬高', () => {
    const { router, store, event } = rig({ exposure: () => 1 })
    router.handle(event(SAFETY))
    expect(store.state().interrupts).toEqual([])
  })

  it('急停已执行（estop.done，notice）不推：人自己按的，只进收件箱', async () => {
    const { router, advance, sent, inbox, event } = rig()
    router.handle(event({ tier: 'notice', needsAction: false, code: 'estop.done', subject: 'trading' }))
    advance(GROUP_WAIT_MS)
    await router.settled()
    expect(sent).toEqual([])
    expect(inbox).toHaveLength(1)
    expect(inbox[0]?.attention?.reason).not.toBe('safety')
  })

  it('每条没被静默的事件写一行决策日志（带渠道、原因、倾向分数）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'attention-'))
    try {
      const store = createAttentionStore({ dir, after: () => () => {} })
      const { router, event } = rig({ store })
      router.handle(event())
      router.handle(event({ tier: 'notice', needsAction: false, code: 'link.up' }))
      const rows = readFileSync(join(dir, 'log.jsonl'), 'utf-8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      expect(rows.map((row: { code: string; channel: string }) => [row.code, row.channel])).toEqual([
        ['alert.price', 'interrupt'],
        ['link.up', 'digest'],
      ])
      expect(rows[0]).toMatchObject({ reason: 'user', propensity: 1, bucket: 'intraday:idle' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('状态与日志写不进盘：只记日志，推送照常', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'attention-'))
    try {
      // 把「目录」放在一个普通文件底下：建目录、写状态、追加日志都会失败。
      const blocker = join(dir, 'file')
      writeFileSync(blocker, 'x')
      const logged: string[] = []
      const store = createAttentionStore({
        dir: join(blocker, 'attention'),
        after: () => () => {},
        log: (message) => logged.push(message),
      })
      const { router, advance, sent, event } = rig({ store })
      router.handle(event())
      store.flush()
      advance(GROUP_WAIT_MS)
      await router.settled()
      expect(sent.length).toBeGreaterThan(0)
      expect(logged.length).toBeGreaterThan(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
