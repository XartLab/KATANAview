// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  checkHealth,
  createLocalServiceMonitor,
  describeLocalService,
  discoverEndpoint,
  ENDPOINT_PATH,
  SERVICE_PROTOCOL,
  validateEndpoint,
  type LocalServiceState,
  type ServiceEndpoint,
} from './local-service'
import { textOf, type Text } from '../../i18n/text'

/** 文案是 Text（描述符）：比对的是渲染出来的字。 */
const shown = <S extends object>(state: S): S =>
  'message' in state && state.message !== undefined ? { ...state, message: textOf(state.message as Text) } : state

const ENDPOINT: ServiceEndpoint = { url: 'http://127.0.0.1:50123', token: 'tok-tok-tok-tok-tok-tok-tok-tok-tok' }
const HEALTHY = { ok: true, service: 'katana-service', protocol: SERVICE_PROTOCOL, version: '1.2.3' }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('找到本机服务时的校验', () => {
  it('只认回环地址加端口、带 token 的交接：指到别处的不连，免得 token 发给不该收的人', () => {
    expect(validateEndpoint(ENDPOINT)).toEqual(ENDPOINT)
    for (const url of [
      'http://localhost:50123',
      'http://127.0.0.1',
      'https://127.0.0.1:50123',
      'http://127.0.0.1:50123/x',
      'http://127.0.0.1.evil.example:50123',
      'http://evil.example:50123#@127.0.0.1:1',
    ])
      expect(validateEndpoint({ url, token: ENDPOINT.token }), url).toBeNull()
    expect(validateEndpoint({ url: ENDPOINT.url, token: '' })).toBeNull()
    expect(validateEndpoint({ url: ENDPOINT.url })).toBeNull()
    expect(validateEndpoint(null)).toBeNull()
    expect(validateEndpoint('http://127.0.0.1:1')).toBeNull()
  })
})

describe('浏览器里向同源要服务的地址', () => {
  const reply = (body: string, status: number, type: string) =>
    new Response(body, { status, headers: { 'content-type': type } })

  it('开发服务器的插件或网页版的服务交出来的：校验后用', async () => {
    const fetchImpl = vi.fn(async () => reply(JSON.stringify(ENDPOINT), 200, 'application/json; charset=utf-8'))
    expect(await discoverEndpoint(fetchImpl)).toEqual(ENDPOINT)
    expect(fetchImpl).toHaveBeenCalledWith(ENDPOINT_PATH, { cache: 'no-store' })
  })

  it('没有这条路径（静态托管，或单页回退回了 index.html）：没有服务，不是错误', async () => {
    expect(await discoverEndpoint(async () => reply('{"error":"no_service"}', 404, 'application/json'))).toBeNull()
    expect(await discoverEndpoint(async () => reply('<!doctype html>', 200, 'text/html'))).toBeNull()
  })

  it('网页版还没登记这个浏览器（401）：报原因，叫用户用启动时的链接再开一次', async () => {
    await expect(
      discoverEndpoint(async () => reply('{"error":"no_session"}', 401, 'application/json')),
    ).rejects.toThrow('启动时')
  })
})

describe('健康检查', () => {
  it('token 走 Authorization 头，不进 URL；形状对、协议版本对才算连上', async () => {
    const fetchImpl = vi.fn(async () => json(HEALTHY))
    expect(await checkHealth(ENDPOINT, fetchImpl)).toEqual({ ok: true, version: '1.2.3' })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:50123/health')
    expect(url).not.toContain(ENDPOINT.token)
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${ENDPOINT.token}`)
  })

  it('各种连不上都带原因：网络错误、401、403、别的状态、不是 JSON、不是 KATANA 服务、协议版本不符', async () => {
    const check = async (reply: () => Promise<Response>) => shown(await checkHealth(ENDPOINT, reply))
    expect(await check(async () => Promise.reject(new TypeError('Failed to fetch')))).toEqual({
      ok: false,
      message: '连不上本机服务',
    })
    expect(await check(async () => json({}, 401))).toMatchObject({
      ok: false,
      message: expect.stringContaining('凭据'),
    })
    expect(await check(async () => json({}, 403))).toMatchObject({
      ok: false,
      message: expect.stringContaining('拒绝'),
    })
    expect(await check(async () => json({}, 500))).toMatchObject({ ok: false, message: expect.stringContaining('500') })
    expect(await check(async () => new Response('<html>'))).toMatchObject({
      ok: false,
      message: expect.stringContaining('JSON'),
    })
    expect(
      await check(async () => json({ ok: true, service: 'something-else', protocol: SERVICE_PROTOCOL, version: '1' })),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining('不是 KATANA'),
    })
    expect(await check(async () => json({ ...HEALTHY, protocol: SERVICE_PROTOCOL + 1 }))).toMatchObject({
      ok: false,
      message: expect.stringContaining('版本对不上'),
    })
  })
})

describe('状态监视器', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 一个可控的服务：up 为真时健康检查通过；endpoint 为 null 时找不到服务。 */
  function rig(initial: { up: boolean; endpoint: ServiceEndpoint | null }) {
    const world = { ...initial, discovers: 0, health: 0 }
    let tick = 0
    const monitor = createLocalServiceMonitor({
      discover: async () => {
        world.discovers++
        return world.endpoint
      },
      fetchImpl: (async () => {
        world.health++
        if (!world.up) throw new TypeError('Failed to fetch')
        return json(HEALTHY)
      }) as typeof fetch,
      available: () => true,
      watch: () => () => {},
      intervalMs: 1000,
      // 每次读一下加 5 毫秒：一次健康检查前后各读一次，延迟恰好是 5。
      now: () => (tick += 5),
    })
    const seen: LocalServiceState[] = []
    const stop = monitor.subscribe(() => seen.push(monitor.get()))
    return { world, monitor, seen, stop }
  }

  it('服务在：先「正在连接」，检查通过后「已连接」', async () => {
    const { monitor, stop } = rig({ up: true, endpoint: ENDPOINT })
    expect(shown(monitor.get())).toEqual({ status: 'checking' })
    await vi.advanceTimersByTimeAsync(0)
    expect(shown(monitor.get())).toEqual({ status: 'connected', version: '1.2.3', latencyMs: 5 })
    stop()
  })

  it('endpoint()：只有检查通过的地址才给出去（经服务的行情链路据此连接）；断了、没了就是 null', async () => {
    const { world, monitor, stop } = rig({ up: true, endpoint: ENDPOINT })
    expect(monitor.endpoint()).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    expect(monitor.endpoint()).toEqual(ENDPOINT)
    world.up = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(monitor.endpoint()).toBeNull()
    world.up = true
    world.endpoint = { url: 'http://127.0.0.1:5399', token: 'new-token' }
    await vi.advanceTimersByTimeAsync(2000)
    expect(monitor.endpoint()).toEqual({ url: 'http://127.0.0.1:5399', token: 'new-token' })
    stop()
  })

  it('找不到服务：空态 absent，不是错误；服务起来以后自己连上', async () => {
    const { world, monitor, stop } = rig({ up: true, endpoint: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(shown(monitor.get())).toEqual({ status: 'absent' })
    world.endpoint = ENDPOINT
    await vi.advanceTimersByTimeAsync(1000)
    expect(shown(monitor.get())).toEqual({ status: 'connected', version: '1.2.3', latencyMs: 5 })
    stop()
  })

  it('连着的服务被杀掉：下一次检查就变成「已断开」（连上过），原因写在里面', async () => {
    const { world, monitor, stop } = rig({ up: true, endpoint: ENDPOINT })
    await vi.advanceTimersByTimeAsync(0)
    expect(monitor.get().status).toBe('connected')
    world.up = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(shown(monitor.get())).toEqual({ status: 'disconnected', message: '连不上本机服务', wasConnected: true })
    expect(describeLocalService(monitor.get())).toMatchObject({ led: 'danger', label: '本机服务已断开' })
    stop()
  })

  it('断开后每一轮都重新找地址（外壳重启服务后端口与 token 都变了），找到并连上就恢复', async () => {
    const { world, monitor, stop } = rig({ up: true, endpoint: ENDPOINT })
    await vi.advanceTimersByTimeAsync(0)
    world.up = false
    await vi.advanceTimersByTimeAsync(1000)
    const before = world.discovers
    world.endpoint = { url: 'http://127.0.0.1:50999', token: 'new-new-new-new-new-new-new-new-new' }
    world.up = true
    await vi.advanceTimersByTimeAsync(1000)
    expect(world.discovers).toBeGreaterThan(before)
    expect(shown(monitor.get())).toEqual({ status: 'connected', version: '1.2.3', latencyMs: 5 })
    stop()
  })

  it('连上过的服务地址没了（服务退出、外壳不再给地址）：已断开，不是「未连接」', async () => {
    const { world, monitor, stop } = rig({ up: true, endpoint: ENDPOINT })
    await vi.advanceTimersByTimeAsync(0)
    world.up = false
    world.endpoint = null
    // 第一轮用缓存的地址检查，连不上；第二轮重新找，找不到。
    await vi.advanceTimersByTimeAsync(1000)
    expect(shown(monitor.get())).toMatchObject({ status: 'disconnected', message: '连不上本机服务' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(shown(monitor.get())).toEqual({ status: 'disconnected', message: '本机服务已退出', wasConnected: true })
    stop()
  })

  it('从没连上过但有地址、连不上（交接文件过期）：「连不上」，灯是警告不是红', async () => {
    const { monitor, stop } = rig({ up: false, endpoint: ENDPOINT })
    await vi.advanceTimersByTimeAsync(0)
    expect(describeLocalService(monitor.get())).toMatchObject({ led: 'warn', label: '连不上本机服务' })
    stop()
  })

  it('同源要地址回 401：断开，带 unregistered 标记（不靠 message 的字）；别的出错没有这个标记', async () => {
    const unregistered = createLocalServiceMonitor({
      discover: () =>
        discoverEndpoint(
          async () =>
            new Response('{"error":"no_session"}', { status: 401, headers: { 'content-type': 'application/json' } }),
        ),
      available: () => true,
      watch: () => () => {},
    })
    const stopA = unregistered.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(unregistered.get()).toMatchObject({ status: 'disconnected', wasConnected: false, unregistered: true })
    stopA()
    const plain = createLocalServiceMonitor({
      discover: () => Promise.reject(new Error('这个浏览器还没登记：和 401 一样的字，但不是 401')),
      available: () => true,
      watch: () => () => {},
    })
    const stopB = plain.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(plain.get()).toMatchObject({ status: 'disconnected' })
    expect(plain.get()).not.toHaveProperty('unregistered')
    stopB()
  })

  it('找服务本身出错（开发服务器回 500）：断开并带原因，不抛出去', async () => {
    const monitor = createLocalServiceMonitor({
      discover: async () => {
        throw new Error('开发服务器没有交出本机服务的地址（500）')
      },
      available: () => true,
      watch: () => () => {},
    })
    const stop = monitor.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(shown(monitor.get())).toMatchObject({ status: 'disconnected', message: expect.stringContaining('500') })
    stop()
  })

  it('没有办法找到服务（不在浏览器里）：absent，不开定时器、不发请求', async () => {
    const discover = vi.fn(async () => ENDPOINT)
    const monitor = createLocalServiceMonitor({ discover, available: () => false, watch: () => () => {} })
    const stop = monitor.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(10_000)
    expect(shown(monitor.get())).toEqual({ status: 'absent' })
    expect(discover).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    stop()
  })

  it('没人看就不检查：最后一个订阅者走了，定时器停', async () => {
    const { world, stop } = rig({ up: true, endpoint: ENDPOINT })
    await vi.advanceTimersByTimeAsync(0)
    stop()
    const checked = world.health
    await vi.advanceTimersByTimeAsync(10_000)
    expect(world.health).toBe(checked)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('外壳说服务换了：马上重新找，不等下一轮', async () => {
    let notify = () => {}
    const world = { endpoint: ENDPOINT as ServiceEndpoint | null }
    const monitor = createLocalServiceMonitor({
      discover: async () => world.endpoint,
      fetchImpl: (async () => json(HEALTHY)) as typeof fetch,
      available: () => true,
      watch: (listener) => {
        notify = listener
        return () => {}
      },
      intervalMs: 60_000,
    })
    const stop = monitor.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(monitor.get().status).toBe('connected')
    world.endpoint = null
    notify()
    await vi.advanceTimersByTimeAsync(0)
    expect(shown(monitor.get())).toMatchObject({ status: 'disconnected', wasConnected: true })
    stop()
  })
})

describe('状态的文字', () => {
  it('四种状态各说各的，灯的颜色跟着真实状态', () => {
    expect(describeLocalService({ status: 'connected', version: '0.1.0', latencyMs: 5 })).toEqual({
      led: 'ok',
      label: '已连接本机服务',
      detail: '版本 0.1.0',
    })
    expect(describeLocalService({ status: 'checking' })).toMatchObject({ led: 'on', label: '正在连接本机服务' })
    expect(describeLocalService({ status: 'absent' })).toMatchObject({ led: 'off', label: '未连接本机服务' })
  })
})
