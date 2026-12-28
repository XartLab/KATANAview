// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import {
  CAPABILITY_IDS,
  PROTOCOL_VERSION,
  SUBPROTOCOL,
  WireError,
  type SourceInfo,
} from '@katanaview/market/wire/protocol'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { type ChannelHandlers } from '@katanaview/market/wire/link'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ServiceEndpoint } from './local-service'
import { msg } from '@lingui/core/macro'
import { activateLocale } from '../../i18n/i18n'
import { textOf, type Text } from '../../i18n/text'

/** 文案是 Text（描述符）：比对的是渲染出来的字。 */
const shown = <S extends object>(state: S): S =>
  'message' in state && state.message !== undefined ? { ...state, message: textOf(state.message as Text) } : state
import {
  createServiceLink,
  HEARTBEAT_MS,
  HELLO_TIMEOUT_MS,
  SILENCE_MS,
  type ServiceLink,
  type SocketLike,
} from './service-link'
import { describeServiceLink } from './service-link-view'

// 行情链路（假 WebSocket、假 fetch、假定时器）：换票据、等 hello、排队的请求、退避重连、心跳、协议版本不符。
// 线上的帧怎么编解码由市场包的一致性测试管，这里只管传输的状态机。

const ENDPOINT: ServiceEndpoint = { url: 'http://127.0.0.1:50123', token: 'tok-tok-tok-tok-tok-tok-tok-tok-tok' }
const OTHER: ServiceEndpoint = { url: 'http://127.0.0.1:50999', token: 'other-other-other-other-other-other' }

class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = []
  protocol = SUBPROTOCOL
  sent: string[] = []
  closed: { code?: number } | null = null
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  readonly url: string
  readonly protocols: string[]
  constructor(url: string, protocols: string[]) {
    this.url = url
    this.protocols = protocols
    FakeSocket.instances.push(this)
  }
  send(text: string) {
    this.sent.push(text)
  }
  close(code?: number) {
    this.closed = { code }
  }
  /** 服务发来一帧。 */
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
  /** 服务那头把连接断了。 */
  drop() {
    this.onclose?.()
  }
}

const hello = (protocol = PROTOCOL_VERSION, version = '1.2.3') => ({ type: 'hello', protocol, version })
const ticketReply = (ticket = 'ticket-1') => new Response(JSON.stringify({ ticket, expiresIn: 10 }), { status: 200 })

type Setup = { service: ServiceLink; fetchImpl: ReturnType<typeof vi.fn> }
function setup(
  options: { lazy?: boolean; replies?: (() => Promise<Response>)[] } = {},
): Setup & { socket(): FakeSocket } {
  const replies = [...(options.replies ?? [])]
  let issued = 0
  const fetchImpl = vi.fn(async () => (replies.shift() ?? (async () => ticketReply(`ticket-${++issued}`)))())
  const service = createServiceLink({
    lazy: options.lazy,
    webSocket: FakeSocket,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    backoff: { initialMs: 500, maxMs: 4000 },
  })
  return { service, fetchImpl, socket: () => FakeSocket.instances.at(-1)! }
}

/** 让 await 链跑完（假定时器下 fetch 的 Promise 不靠定时器，但要等微任务）。 */
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}

const noopHandlers = (log: string[] = []): ChannelHandlers => ({
  data: () => {},
  status: () => {},
  done: () => {},
  error: (error) => log.push(`${error.code}:${error.message}`),
})

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.instances = []
})
afterEach(() => {
  vi.useRealTimers()
})

async function connected(lazy = false) {
  const t = setup({ lazy })
  t.service.setEndpoint(ENDPOINT)
  await flush()
  t.socket().receive(hello())
  await flush()
  return t
}

describe('连上：换票据、建连接、等 hello', () => {
  it('票据走 POST /ticket 的 Bearer，不在 URL 里；WebSocket 的子协议是 katana.v6 加 ticket.<票据>；收到 hello 才算连上', async () => {
    const t = setup()
    t.service.setEndpoint(ENDPOINT)
    expect(shown(t.service.state())).toEqual({ status: 'connecting' })
    await flush()
    const [url, init] = t.fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:50123/ticket')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${ENDPOINT.token}`)
    const socket = t.socket()
    expect(socket.url).toBe('ws://127.0.0.1:50123/ws')
    expect(socket.url).not.toContain(ENDPOINT.token)
    expect(socket.protocols).toEqual([SUBPROTOCOL, 'ticket.ticket-1'])
    // 还没打招呼：链路还不能用。
    expect(t.service.link.state()).toBe('down')
    socket.receive(hello())
    expect(t.service.link.state()).toBe('up')
    expect(shown(t.service.state())).toEqual({ status: 'up', version: '1.2.3' })
  })

  it('连接还没建好时开的请求排队，连上了按先后发出去；连不上就带原因结束', async () => {
    const t = setup()
    t.service.setEndpoint(ENDPOINT)
    await flush()
    const log: string[] = []
    t.service.link.open('replay.end', { session: 1 }, noopHandlers(log))
    t.service.link.open('replay.end', { session: 2 }, noopHandlers(log))
    const closed = t.service.link.open('replay.end', { session: 3 }, noopHandlers(log))
    closed.close()
    expect(t.socket().sent).toEqual([])
    t.socket().receive(hello())
    expect(t.socket().sent.map((text) => JSON.parse(text).params.session)).toEqual([1, 2])
    expect(log).toEqual([])

    const failing = setup({ replies: [async () => new Response('{}', { status: 401 })] })
    failing.service.setEndpoint(ENDPOINT)
    const failLog: string[] = []
    failing.service.link.open('replay.end', { session: 1 }, noopHandlers(failLog))
    await flush()
    await Promise.resolve()
    expect(failLog).toEqual(['disconnected:本机服务没连上'])
  })

  it('没有地址时请求马上以「未连接本机服务」结束，不排队', async () => {
    const t = setup()
    const log: string[] = []
    t.service.link.open('replay.end', { session: 1 }, noopHandlers(log))
    await Promise.resolve()
    expect(log).toEqual(['disconnected:本机服务没连上'])
    expect(shown(t.service.state())).toEqual({ status: 'idle' })
  })

  it('惰性链路（Worker）：有地址也不连，第一个请求来了才连', async () => {
    const t = setup({ lazy: true })
    t.service.setEndpoint(ENDPOINT)
    await flush()
    expect(t.fetchImpl).not.toHaveBeenCalled()
    expect(shown(t.service.state())).toEqual({ status: 'waiting' })
    const log: string[] = []
    t.service.link.open('replay.end', { session: 7 }, noopHandlers(log))
    await flush()
    expect(t.fetchImpl).toHaveBeenCalledTimes(1)
    t.socket().receive(hello())
    expect(JSON.parse(t.socket().sent[0]).params.session).toBe(7)
  })

  it('惰性链路：只订阅、不发请求的面板（市场深度）也要把链路叫醒，连上后订阅自己开出去', async () => {
    const t = setup({ lazy: true })
    t.service.setEndpoint(ENDPOINT)
    await flush()
    expect(shown(t.service.state())).toEqual({ status: 'waiting' })
    const info: SourceInfo = {
      id: 'sim',
      venues: ['SIM'],
      name: 'sim',
      scope: '开发与测试',
      note: '说明',
      firstTime: 0,
      state: 'ready',
      capabilities: Object.fromEntries(CAPABILITY_IDS.map((capability) => [capability, { ok: true }])),
    }
    const feed = createRemoteSource(t.service.link, info).feed!
    const seen: string[] = []
    feed.subscribeDepth!(
      { symbol: 'SIM1USDT-PERP.SIM' },
      (update) => seen.push(`depth:${update.snapshot}`),
      (live) => seen.push(`live:${live}`),
    )
    await flush()
    expect(t.fetchImpl).toHaveBeenCalledTimes(1)
    t.socket().receive(hello())
    await flush()
    expect(JSON.parse(t.socket().sent[0])).toMatchObject({
      op: 'depth.subscribe',
      params: { symbol: 'SIM1USDT-PERP.SIM' },
    })
  })
})

describe('连不上、被拒、版本不符', () => {
  it('网络错误按退避重连：500、1000、2000，最长 4000；连上以后从头算', async () => {
    const t = setup({ replies: [0, 1, 2].map(() => async () => Promise.reject(new TypeError('Failed to fetch'))) })
    t.service.setEndpoint(ENDPOINT)
    await flush()
    expect(shown(t.service.state())).toMatchObject({ status: 'retrying', message: '连不上本机服务' })
    expect(t.fetchImpl).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(499)
    expect(t.fetchImpl).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.fetchImpl).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(999)
    expect(t.fetchImpl).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.fetchImpl).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(2000)
    // 第四次起有票据了：连上。
    t.socket().receive(hello())
    expect(t.service.state().status).toBe('up')
    // 再断：从头算（500），不是 4000。
    t.socket().drop()
    await flush()
    expect(shown(t.service.state())).toMatchObject({ status: 'retrying', message: '本机服务已断开' })
    await vi.advanceTimersByTimeAsync(500)
    expect(t.fetchImpl).toHaveBeenCalledTimes(5)
  })

  it('换票据被 401 / 403 拒了：不重试（重试也一样），状态 rejected，等新的地址', async () => {
    for (const [status, text] of [
      [401, '凭据'],
      [403, '拒绝'],
    ] as const) {
      const t = setup({ replies: [async () => new Response('{}', { status })] })
      t.service.setEndpoint(ENDPOINT)
      await flush()
      expect(shown(t.service.state())).toMatchObject({ status: 'rejected', message: expect.stringContaining(text) })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(t.fetchImpl).toHaveBeenCalledTimes(1)
      // 主线程给了新地址：马上换。
      t.service.setEndpoint(OTHER)
      await flush()
      expect(t.fetchImpl).toHaveBeenCalledTimes(2)
      expect(t.socket().url).toBe('ws://127.0.0.1:50999/ws')
    }
  })

  it('hello 里的协议版本和界面不一样：关掉、不重试，状态写服务是几、界面要几', async () => {
    const t = setup()
    t.service.setEndpoint(ENDPOINT)
    await flush()
    const socket = t.socket()
    socket.receive(hello(PROTOCOL_VERSION + 1, '9.0.0'))
    expect(socket.closed).not.toBeNull()
    expect(t.service.link.state()).toBe('down')
    const state = t.service.state()
    expect(state).toMatchObject({ status: 'incompatible' })
    expect(textOf((state as { message: Text }).message)).toContain(`服务 ${PROTOCOL_VERSION + 1}`)
    expect(textOf((state as { message: Text }).message)).toContain(`界面 ${PROTOCOL_VERSION}`)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.fetchImpl).toHaveBeenCalledTimes(1)
    // 请求带着这句原因结束，面板能写出来。
    const log: string[] = []
    t.service.link.open('replay.end', { session: 1 }, noopHandlers(log))
    await Promise.resolve()
    expect(log[0]).toBe('disconnected:本机服务没连上')
    // 本机服务状态弹出层里的说法。
    expect(describeServiceLink(state)).toMatchObject({ led: 'danger', label: '行情通道版本不符' })
  })

  it('握手后一直不打招呼：关掉重连', async () => {
    const t = setup()
    t.service.setEndpoint(ENDPOINT)
    await flush()
    const first = t.socket()
    await vi.advanceTimersByTimeAsync(HELLO_TIMEOUT_MS)
    expect(first.closed).not.toBeNull()
    expect(shown(t.service.state())).toMatchObject({ status: 'retrying', message: '本机服务没有打招呼' })
  })

  it('服务没选中约定的子协议：当作连错了，重连', async () => {
    const t = setup()
    t.service.setEndpoint(ENDPOINT)
    await flush()
    t.socket().protocol = ''
    t.socket().receive(hello())
    expect(shown(t.service.state())).toMatchObject({ status: 'retrying' })
  })
})

describe('断线、续订、换地址', () => {
  it('连接断了：进行中的通道以 disconnected 结束；重连后链路状态回到 up（订阅者靠它按 since 重订）', async () => {
    const t = await connected()
    const log: string[] = []
    t.service.link.open('replay.end', { session: 1 }, noopHandlers(log))
    const states: string[] = []
    t.service.link.onState((state) => states.push(state))
    t.socket().drop()
    await flush()
    // 断线的错误由市场包的链路（packages/market/src/wire/link.ts）发出，不经这里。
    expect(log).toEqual(['disconnected:本机服务已断开'])
    await vi.advanceTimersByTimeAsync(500)
    t.socket().receive(hello())
    expect(states).toEqual(['down', 'up'])
    // 重连用的是新票据。
    expect(t.socket().protocols[1]).toBe('ticket.ticket-2')
  })

  it('换地址：旧连接关掉，按新地址重连；同一个地址再设一遍什么也不做；设成 null 回到未连接', async () => {
    const t = await connected()
    const first = t.socket()
    t.service.setEndpoint({ ...ENDPOINT })
    await flush()
    expect(t.fetchImpl).toHaveBeenCalledTimes(1)
    t.service.setEndpoint(OTHER)
    await flush()
    expect(first.closed).not.toBeNull()
    expect(t.fetchImpl).toHaveBeenCalledTimes(2)
    t.socket().receive(hello())
    expect(t.service.state().status).toBe('up')
    t.service.setEndpoint(null)
    expect(shown(t.service.state())).toEqual({ status: 'idle' })
    expect(t.service.link.state()).toBe('down')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('旧连接迟到的事件不再生效', async () => {
    const t = await connected()
    const old = t.socket()
    t.service.setEndpoint(OTHER)
    await flush()
    old.drop()
    old.receive({ type: 'pong' })
    expect(shown(t.service.state())).toEqual({ status: 'connecting' })
  })
})

describe('心跳', () => {
  it(`每 ${HEARTBEAT_MS / 1000} 秒发一个 ping；收到任何帧都算还活着`, async () => {
    const t = await connected()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS)
    expect(t.socket().sent).toEqual(['{"type":"ping"}'])
    t.socket().receive({ type: 'pong' })
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS)
    expect(t.socket().sent).toHaveLength(2)
    expect(t.socket().closed).toBeNull()
  })

  it('墙上时钟往前跳（系统校时、睡眠醒来）不算静默：连接还在帧就没断', async () => {
    const t = await connected()
    vi.setSystemTime(Date.now() + 60 * 60_000)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS)
    expect(t.socket().closed).toBeNull()
    expect(t.socket().sent).toEqual(['{"type":"ping"}'])
    expect(shown(t.service.state())).toMatchObject({ status: 'up' })
  })

  it(`超过 ${SILENCE_MS / 1000} 秒什么帧也没收到：关掉重连`, async () => {
    const t = await connected()
    const socket = t.socket()
    // 心跳每 10 秒看一次：第 30 秒那次发现已经 30 秒没有帧（超过 25）。
    await vi.advanceTimersByTimeAsync(3 * HEARTBEAT_MS)
    expect(socket.closed).not.toBeNull()
    expect(shown(t.service.state())).toMatchObject({ status: 'retrying', message: '本机服务没有回应' })
  })
})

describe('连接窗里怎么说', () => {
  it('每种状态都有说法；没有服务（idle）不列这一行', () => {
    expect(describeServiceLink({ status: 'idle' })).toBeNull()
    expect(describeServiceLink({ status: 'up', version: '1.0.0' })).toMatchObject({ led: 'ok' })
    expect(describeServiceLink({ status: 'retrying', message: '连不上本机服务' })).toMatchObject({ led: 'warn' })
    expect(describeServiceLink({ status: 'rejected', message: 'x' })).toMatchObject({ led: 'danger' })
    expect(describeServiceLink({ status: 'waiting' })?.label).toBe('行情通道待用')
    expect(describeServiceLink({ status: 'connecting' })?.label).toBe('行情通道连接中')
  })

  it('WireError 的 disconnected 是排队失败时用的代码', () => {
    expect(new WireError('disconnected', 'x').code).toBe('disconnected')
  })
})

describe('状态文案在渲染时按语言取', () => {
  afterEach(() => activateLocale('zh-CN'))

  it('状态里存的是描述符：建的时候是中文，切到英文后再描述，读到的是英文', async () => {
    const state = { status: 'retrying' as const, message: msg`未连接本机服务` }
    expect(describeServiceLink(state)).toMatchObject({ detail: '未连接本机服务，稍后自动重连' })
    await activateLocale('en')
    expect(describeServiceLink(state)).toMatchObject({
      detail: 'Not connected to the local service, reconnecting shortly',
    })
  })
})
