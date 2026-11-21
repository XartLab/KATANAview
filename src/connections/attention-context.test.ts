// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  activityOf,
  CHECK_MS,
  createActivityReporter,
  HEARTBEAT_MS,
  IDLE_AFTER_MS,
  sendActivity,
  startAttentionReporting,
  type ActivityInputs,
  type ReportedActivity,
  type ReportingEnvironment,
} from './attention-context'

// 情境上报：拨时钟测状态的折算、状态切换才报、心跳节流；用假的 window 与 document 测事件接线，不起浏览器。

const base: ActivityInputs = { visible: true, focused: true, ordering: false, lastInputAt: 0 }

describe('起步值', () => {
  it('60 秒无输入算 idle、同一状态最多每 30 秒重报（实现决定里的数，改它要改决定）', () => {
    expect([IDLE_AFTER_MS, HEARTBEAT_MS]).toEqual([60_000, 30_000])
  })
})

describe('状态的折算', () => {
  it('页面不可见或窗口不在前是 background，压过其余', () => {
    expect(activityOf({ ...base, visible: false, ordering: true }, 0)).toBe('background')
    expect(activityOf({ ...base, focused: false }, 0)).toBe('background')
  })

  it('窗口在前、下单面板有焦点是 ordering，压过 idle', () => {
    expect(activityOf({ ...base, ordering: true }, 0)).toBe('ordering')
    expect(activityOf({ ...base, ordering: true }, IDLE_AFTER_MS * 10)).toBe('ordering')
  })

  it('窗口在前：最近有输入是 active，满 60 秒没输入是 idle', () => {
    expect(activityOf(base, IDLE_AFTER_MS - 1)).toBe('active')
    expect(activityOf(base, IDLE_AFTER_MS)).toBe('idle')
  })
})

describe('报不报', () => {
  function rig(connected = true) {
    let now = 0
    const sent: ReportedActivity[] = []
    let online = connected
    const reporter = createActivityReporter({
      now: () => now,
      send: (activity) => {
        if (!online) return false
        sent.push(activity)
        return true
      },
    })
    return {
      reporter,
      sent,
      advance: (ms: number) => (now += ms),
      setOnline: (value: boolean) => (online = value),
    }
  }

  it('第一次必报；状态没变不重报；变了马上报', () => {
    const { reporter, sent, advance } = rig()
    reporter.update(base)
    reporter.update(base)
    expect(sent).toEqual(['active'])
    advance(1000)
    reporter.update({ ...base, ordering: true })
    advance(1000)
    reporter.update({ ...base, visible: false })
    expect(sent).toEqual(['active', 'ordering', 'background'])
  })

  it('同一状态：心跳之前不重报，满 30 秒才重报一次', () => {
    const { reporter, sent, advance } = rig()
    const inputs = { ...base, lastInputAt: 0 }
    reporter.update(inputs)
    advance(HEARTBEAT_MS - 1)
    reporter.update(inputs)
    expect(sent).toHaveLength(1)
    advance(1)
    reporter.update(inputs)
    expect(sent).toHaveLength(2)
    advance(HEARTBEAT_MS - 1)
    reporter.update(inputs)
    expect(sent).toHaveLength(2)
  })

  it('没送出去（没连本机服务）不算报过：连上后下一次检查马上报', () => {
    const { reporter, sent, advance, setOnline } = rig(false)
    reporter.update(base)
    advance(1000)
    reporter.update(base)
    expect(sent).toEqual([])
    setOnline(true)
    reporter.update(base)
    expect(sent).toEqual(['active'])
  })
})

describe('发给服务', () => {
  it('POST /attention/context，带 token 与状态；没有服务地址是没发', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init! })
      return new Response('{"ok":true}')
    }
    expect(sendActivity(() => null, 'idle', fetchImpl)).toBe(false)
    expect(calls).toEqual([])
    expect(sendActivity(() => ({ url: 'http://127.0.0.1:9', token: 'tok' }), 'ordering', fetchImpl)).toBe(true)
    const [call] = calls
    expect(call?.url).toBe('http://127.0.0.1:9/attention/context')
    expect(call?.init.method).toBe('POST')
    expect(call?.init.body).toBe('{"activity":"ordering"}')
    expect(new Headers(call?.init.headers).get('Authorization')).toBe('Bearer tok')
  })

  it('请求失败不抛', () => {
    const fetchImpl = async () => {
      throw new Error('offline')
    }
    expect(() => sendActivity(() => ({ url: 'http://127.0.0.1:9', token: 't' }), 'idle', fetchImpl)).not.toThrow()
  })
})

describe('事件接线（假的 window 与 document）', () => {
  function env() {
    let now = 0
    let visible = true
    let focused = true
    const win = new EventTarget()
    const doc = Object.defineProperties(new EventTarget(), {
      visibilityState: { get: () => (visible ? 'visible' : 'hidden') },
      hasFocus: { value: () => focused },
    }) as ReportingEnvironment['document']
    let timer: (() => void) | null = null
    const environment: ReportingEnvironment = {
      window: win,
      document: doc,
      now: () => now,
      every: (ms, run) => {
        expect(ms).toBe(CHECK_MS)
        timer = run
        return () => {
          timer = null
        }
      },
    }
    return {
      environment,
      win,
      doc,
      advance: (ms: number) => (now += ms),
      tick: () => timer?.(),
      hide: () => {
        visible = false
        doc.dispatchEvent(new Event('visibilitychange'))
      },
      blur: (value: boolean) => {
        focused = !value
        win.dispatchEvent(new Event(value ? 'blur' : 'focus'))
      },
      stopped: () => timer === null,
    }
  }

  function start(ordering = () => false) {
    const world = env()
    const calls: string[] = []
    const stop = startAttentionReporting({
      ordering: () => ordering(),
      endpoint: () => ({ url: 'http://127.0.0.1:9', token: 't' }),
      fetch: async (_url, init) => {
        calls.push((JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { activity: string }).activity)
        return new Response('{}')
      },
      environment: world.environment,
    })
    return { ...world, calls, stop }
  }

  it('开始就报 active；60 秒没输入检查到 idle；一有输入回 active', () => {
    const { calls, advance, tick, win } = start()
    expect(calls).toEqual(['active'])
    advance(IDLE_AFTER_MS)
    tick()
    expect(calls).toEqual(['active', 'idle'])
    advance(1000)
    win.dispatchEvent(new Event('keydown'))
    expect(calls).toEqual(['active', 'idle', 'active'])
  })

  it('页面变不可见报 background；窗口失焦也是；回来又报', () => {
    const { calls, hide, blur } = start()
    hide()
    expect(calls).toEqual(['active', 'background'])
    blur(true)
    expect(calls).toEqual(['active', 'background'])
  })

  it('页面可见但窗口失焦也是 background，焦点回来报 active', () => {
    const { calls, blur } = start()
    blur(true)
    expect(calls).toEqual(['active', 'background'])
    blur(false)
    expect(calls).toEqual(['active', 'background', 'active'])
  })

  it('下单面板有了焦点：下一次检查报 ordering', () => {
    let ordering = false
    const { calls, advance, tick } = start(() => ordering)
    ordering = true
    advance(CHECK_MS)
    tick()
    expect(calls).toEqual(['active', 'ordering'])
  })

  it('停了以后事件与定时器都不再报', () => {
    const { calls, stop, win, stopped } = start()
    stop()
    win.dispatchEvent(new Event('blur'))
    expect(calls).toEqual(['active'])
    expect(stopped()).toBe(true)
  })

  it('同一状态的输入事件不刷屏：只在心跳到点才再报', () => {
    const { calls, advance, win } = start()
    for (let i = 0; i < 20; i += 1) {
      advance(100)
      win.dispatchEvent(new Event('pointermove'))
    }
    expect(calls).toEqual(['active'])
    advance(HEARTBEAT_MS)
    win.dispatchEvent(new Event('pointermove'))
    expect(calls).toEqual(['active', 'active'])
  })
})
