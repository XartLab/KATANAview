// SPDX-License-Identifier: AGPL-3.0-only
// k-atana#3881：面板起的引擎，成交等提醒由面板推手机；接外部引擎时不推（那边看护进程在发）。
import { describe, expect, it } from 'vite-plus/test'
import { createRouter, FILL_WINDOW_MS, type Silence } from '../alerts/router.ts'
import { engineOutage } from './engine-outage.ts'
import { createEventLog } from './events.ts'
import { redactReason } from './service.ts'

function rig(pushes: (code: string) => boolean, silences: Silence[] = [], groupWaitMs = 10_000) {
  let now = 1_000_000
  const timers: { at: number; tick: () => void }[] = []
  const sent: string[] = []
  const router = createRouter({
    now: () => now,
    after: (ms, tick) => {
      timers.push({ at: now + ms, tick })
      return () => {}
    },
    destinations: () => [{ id: 'd1', name: '假渠道', preset: 'json', url: 'https://example.invalid', enabled: true }],
    silences: () => silences,
    publish: () => {},
    isOpen: () => false,
    failed: () => {},
    pushes: (event) => pushes(event.code),
    groupWaitMs,
    send: async (_destination, text) => {
      sent.push(text)
      return { ok: true, attempts: 1 }
    },
  })
  const events = createEventLog(() => now)
  events.subscribe((event) => router.handle(event))
  return {
    sent,
    add: (code: string, subject: string) => events.append({ tier: 'notice', code, subject, detail: '' }),
    router,
    advance: async (ms: number) => {
      now += ms
      for (const timer of timers.filter((item) => item.at <= now)) {
        timers.splice(timers.indexOf(timer), 1)
        timer.tick()
      }
      await router.settled()
    },
  }
}

describe('引擎提醒推不推', () => {
  it('面板起的推一条，日报不推；外部引擎一条不推', async () => {
    for (const managed of [true, false]) {
      const t = rig((code) => managed && code === 'engine.fill')
      t.add('engine.fill', '成交 BTC')
      t.add('engine.report', '日报')
      await t.advance(10_000)
      expect(t.sent).toHaveLength(managed ? 1 : 0)
      if (managed) expect(t.sent[0]).toContain('成交 BTC')
    }
  })

  it('重启原因里的账户号、UUID、密钥形状先抹掉', () => {
    const key = ['Ab3dEf6h', 'Ij9lMn2p', 'Qr5tUv8x'].join('')
    const out = redactReason(
      `uid 281474976710655 key ${key} id 1f2e3d4c-aaaa-bbbb-cccc-0123456789ab: connection refused`,
    )
    expect(out).toBe('uid *** key *** id ***: connection refused')
  })

  it('成交密的时候 5 分钟一条、写明几笔；止损不受影响', async () => {
    const t = rig(() => true)
    t.add('engine.fill', '第1笔')
    await t.advance(10_000)
    expect(t.sent).toHaveLength(1)
    for (const n of [2, 3, 4]) t.add('engine.fill', `第${n}笔`)
    t.add('engine.stop', '止损单')
    await t.advance(10_000)
    expect(t.sent).toHaveLength(2)
    expect(t.sent[1]).toContain('止损单')
    await t.advance(FILL_WINDOW_MS)
    expect(t.sent).toHaveLength(3)
    expect(t.sent[2]).toContain('这段时间成交 3 笔')
  })
})

describe('退出前的推送', () => {
  const closing = {
    id: 'engine.closing',
    at: 0,
    tier: 'notice',
    code: 'engine.report',
    subject: '引擎随面板停了',
    detail: '',
    needsAction: false,
    resolvedAt: null,
  } as const

  it('还在等合并的成交立即发掉，不随退出丢失，也不重发', async () => {
    const t = rig(() => true)
    t.add('engine.fill', '第1笔')
    await t.advance(10_000)
    t.add('engine.fill', '第2笔')
    t.router.flush()
    await t.advance(FILL_WINDOW_MS)
    expect(t.sent).toHaveLength(2)
    expect(t.sent[1]).toContain('第2笔')
  })

  it('全局静默期里退出，不发退出通知', async () => {
    const t = rig(() => true, [{ id: 's1', from: 0, to: Number.MAX_SAFE_INTEGER, note: '' }])
    t.router.sendNow({ ...closing, at: 1 })
    await t.router.settled()
    expect(t.sent).toEqual([])
  })
})

describe('面板引擎掉线告警', () => {
  const feed = (states: Parameters<ReturnType<typeof engineOutage>>[0][]) => {
    const next = engineOutage()
    return states.map((state) => next(state)?.subject ?? null).filter((subject) => subject !== null)
  }
  const up = { link: 'running', pid: 1 } as const
  const crashed = { link: 'restarting' } as const
  const again = { link: 'starting', pid: 2 } as const

  it('反复重起只发一条；真放弃了再发「停了」，这一条不丢', () => {
    expect(feed([up, crashed, again, crashed, again, crashed])).toEqual(['引擎异常退出，正在重新拉起'])
    expect(feed([up, crashed, again, { link: 'failed' }])).toEqual([
      '引擎异常退出，正在重新拉起',
      '引擎停了，没能重新拉起',
    ])
    expect(feed([up, { link: 'failed' }])).toEqual(['引擎停了，没能重新拉起'])
  })

  it('旧连接迟到的 stopped 不让在跑引擎的掉线告警丢掉', () => {
    const next = engineOutage(() => true)
    next(up)
    next({ link: 'stopped' })
    expect(next(crashed)?.subject).toBe('引擎异常退出，正在重新拉起')
  })

  it('被别处接手不报「停了」；网关断开不算引擎退出；没起来过、人自己关的不发', () => {
    expect(feed([up, crashed, again, { link: 'failed', elsewhere: true }])).toEqual(['引擎异常退出，正在重新拉起'])
    expect(feed([up, { link: 'restarting', pid: 1 }, up])).toEqual([])
    expect(feed([again, { link: 'failed' }])).toEqual([])
    expect(feed([up, { link: 'stopped' }])).toEqual([])
  })
})
