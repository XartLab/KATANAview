// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  createRefreshClient,
  createRefreshSettingsStore,
  DEFAULT_REFRESH,
  panelRefreshOn,
  parseRefreshView,
  type RefreshClient,
  type RefreshSettings,
  type RefreshView,
} from './refresh-settings'
import type { LocalServiceState } from './local-service'

const endpoint = { url: 'http://127.0.0.1:5555', token: 'tok' }
const reply = (status: number, json: unknown) =>
  Promise.resolve({
    status,
    ok: status >= 200 && status < 300,
    json: () => Promise.resolve(json),
  } as unknown as Response)

const VIEW: RefreshView = { settings: DEFAULT_REFRESH, persistent: true }
const changed = (patch: Partial<RefreshSettings>): RefreshView => ({
  persistent: true,
  settings: { ...DEFAULT_REFRESH, ...patch },
})

describe('服务的回答', () => {
  it('形状对的认，形状不对整份不认', () => {
    expect(parseRefreshView(VIEW)).toEqual(VIEW)
    expect(parseRefreshView({ ...VIEW, persistent: false })).toMatchObject({ persistent: false })
    const bad: [string, unknown][] = [
      ['间隔低于 3 秒', changed({ quoteSeconds: 2 })],
      ['间隔高于 60 秒', changed({ barSeconds: 61 })],
      ['间隔不是整数', changed({ quoteSeconds: 5.5 })],
      ['少一个面板开关', changed({ panels: { all: true, screener: true } as RefreshSettings['panels'] })],
      ['多一个压缩开关', changed({ compress: { intraday: true, daily: true, tick: true } as never })],
      ['开关不是布尔', changed({ realtime: 1 as never })],
      ['没写落不落盘', { settings: DEFAULT_REFRESH }],
      ['不是对象', 'x'],
    ]
    for (const [, json] of bad) expect(parseRefreshView(json)).toBeNull()
  })

  it('面板自动刷新：总开关关了，逐个开着也不刷新；总开关开着，看自己的开关', () => {
    expect(panelRefreshOn(DEFAULT_REFRESH, 'news')).toBe(true)
    const off = { ...DEFAULT_REFRESH.panels, all: false }
    expect(panelRefreshOn({ ...DEFAULT_REFRESH, panels: off }, 'news')).toBe(false)
    const one = { ...DEFAULT_REFRESH.panels, hot: false }
    expect(panelRefreshOn({ ...DEFAULT_REFRESH, panels: one }, 'hot')).toBe(false)
    expect(panelRefreshOn({ ...DEFAULT_REFRESH, panels: one }, 'screener')).toBe(true)
  })
})

describe('跟服务说话', () => {
  it('GET 与 PUT：带 token，PUT 只发要改的项', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url, init })
      return reply(200, VIEW)
    }) as unknown as typeof fetch
    const client = createRefreshClient(() => endpoint, fetchImpl)
    expect(await client.get()).toEqual(VIEW)
    expect(await client.save({ quoteSeconds: 30 })).toEqual({ ok: true, view: VIEW })
    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ['GET', `${endpoint.url}/refresh/settings`],
      ['PUT', `${endpoint.url}/refresh/settings`],
    ])
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ quoteSeconds: 30 })
  })

  it('读不到：没连服务、回了错、形状认不得都是 null', async () => {
    expect(await createRefreshClient(() => null).get()).toBeNull()
    const refused = createRefreshClient(() => endpoint, (() => reply(404, {})) as unknown as typeof fetch)
    expect(await refused.get()).toBeNull()
    const odd = createRefreshClient(() => endpoint, (() => reply(200, { settings: 1 })) as unknown as typeof fetch)
    expect(await odd.get()).toBeNull()
    const down = createRefreshClient(() => endpoint, (() =>
      Promise.reject(new Error('boom'))) as unknown as typeof fetch)
    expect(await down.get()).toBeNull()
  })

  it('存不上：服务的一句话带出来；没连上、没有这句话时也各有一句', async () => {
    const said = createRefreshClient(() => endpoint, (() =>
      reply(500, { error: 'write_failed', message: '写不进数据目录' })) as unknown as typeof fetch)
    expect(await said.save({ realtime: false })).toEqual({ ok: false, message: '写不进数据目录' })
    const described = createRefreshClient(() => endpoint, (() =>
      reply(400, {
        error: 'invalid',
        message: { id: 'service.refresh.invalid', message: '设置不对' },
      })) as unknown as typeof fetch)
    expect(await described.save({ realtime: false })).toMatchObject({ ok: false, message: expect.any(String) })
    const bare = createRefreshClient(() => endpoint, (() => reply(502, {})) as unknown as typeof fetch)
    const result = await bare.save({ realtime: false })
    expect(result).toMatchObject({ ok: false })
    expect(result.ok ? '' : result.message).toContain('502')
    const offline = await createRefreshClient(() => null).save({ realtime: false })
    expect(offline.ok).toBe(false)
  })
})

describe('设置的现状', () => {
  afterEach(() => vi.unstubAllGlobals())

  const serviceOf = (initial: LocalServiceState['status']) => {
    let status = initial
    const listeners = new Set<() => void>()
    return {
      get: () => (status === 'connected' ? { status, version: '1', latencyMs: 1 } : { status }) as LocalServiceState,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      set(next: LocalServiceState['status']) {
        status = next
        for (const listener of listeners) listener()
      },
      listeners,
    }
  }
  const clientOf = (reads: (RefreshView | null)[]): RefreshClient & { gets: number; saves: unknown[] } => {
    const client = {
      gets: 0,
      saves: [] as unknown[],
      get: async () => {
        client.gets++
        return reads.shift() ?? null
      },
      save: async (patch: unknown) => {
        client.saves.push(patch)
        return { ok: true as const, view: changed({ realtime: false }) }
      },
    }
    return client
  }

  it('没读到时是默认、面板照常刷新；连上服务才读，读到换成服务的', async () => {
    const service = serviceOf('checking')
    const client = clientOf([changed({ panels: { ...DEFAULT_REFRESH.panels, all: false } })])
    const settings = createRefreshSettingsStore(client, service)
    const stop = settings.start()
    expect(client.gets).toBe(0)
    expect(settings.get()).toMatchObject({ link: 'pending', settings: DEFAULT_REFRESH })
    expect(panelRefreshOn(settings.get().settings, 'news')).toBe(true)
    service.set('connected')
    await vi.waitFor(() => expect(settings.get().link).toBe('online'))
    expect(client.gets).toBe(1)
    expect(panelRefreshOn(settings.get().settings, 'news')).toBe(false)
    stop()
    expect(service.listeners.size).toBe(0)
  })

  it('没有本机服务、或连上以后断了：写没连上，不留着「读到了」；断开前发出的读晚回来也不翻回在线', async () => {
    const none = createRefreshSettingsStore(clientOf([]), serviceOf('absent'))
    const stopNone = none.start()
    expect(none.get().link).toBe('offline')
    stopNone()

    const service = serviceOf('connected')
    let release: (view: RefreshView | null) => void = () => {}
    const kept = changed({ quoteSeconds: 20 })
    const reads = [Promise.resolve(kept), new Promise<RefreshView | null>((resolve) => (release = resolve))]
    const client: RefreshClient = {
      get: () => reads.shift() ?? Promise.resolve(null),
      save: async () => ({ ok: false, message: '' }),
    }
    const settings = createRefreshSettingsStore(client, service)
    const stop = settings.start()
    await vi.waitFor(() => expect(settings.get().link).toBe('online'))
    const late = settings.refresh()
    service.set('disconnected')
    expect(settings.get()).toMatchObject({ link: 'offline', settings: { quoteSeconds: 20 } })
    release(VIEW)
    await late
    expect(settings.get()).toMatchObject({ link: 'offline', settings: { quoteSeconds: 20 } })
    stop()
  })

  it('读不到：标成没连上，留着最后读到的', async () => {
    const service = serviceOf('connected')
    const kept = changed({ quoteSeconds: 20 })
    const settings = createRefreshSettingsStore(clientOf([kept, null]), service)
    const stop = settings.start()
    await vi.waitFor(() => expect(settings.get().link).toBe('online'))
    await settings.refresh()
    expect(settings.get()).toMatchObject({ link: 'offline', settings: { quoteSeconds: 20 } })
    stop()
  })

  it('窗口切回来再读一次（另一个窗口可能改过）；没连上时不读；停了就不再听', async () => {
    const window = new EventTarget()
    vi.stubGlobal('window', window)
    const service = serviceOf('connected')
    const client = clientOf([VIEW, changed({ realtime: false }), VIEW, VIEW])
    const settings = createRefreshSettingsStore(client, service)
    const stop = settings.start()
    await vi.waitFor(() => expect(client.gets).toBe(1))
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(settings.get().settings.realtime).toBe(false))
    expect(client.gets).toBe(2)
    service.set('absent')
    window.dispatchEvent(new Event('focus'))
    expect(client.gets).toBe(2)
    service.set('connected')
    await vi.waitFor(() => expect(client.gets).toBe(3))
    stop()
    window.dispatchEvent(new Event('focus'))
    expect(client.gets).toBe(3)
  })

  it('几处一起用只订一次，最后一个关掉才停', () => {
    const service = serviceOf('absent')
    const settings = createRefreshSettingsStore(clientOf([]), service)
    const a = settings.start()
    const b = settings.start()
    expect(service.listeners.size).toBe(1)
    a()
    a()
    expect(service.listeners.size).toBe(1)
    b()
    expect(service.listeners.size).toBe(0)
  })

  it('存：成功换成服务回来的，失败不动；晚回来的读不盖掉存的', async () => {
    const service = serviceOf('connected')
    let release: (view: RefreshView | null) => void = () => {}
    const client: RefreshClient = {
      get: () => new Promise((resolve) => (release = resolve)),
      save: async (patch) =>
        patch.realtime === false
          ? { ok: true, view: changed({ realtime: false }) }
          : { ok: false, message: '连不上本机服务' },
    }
    const settings = createRefreshSettingsStore(client, service)
    const read = settings.refresh()
    expect(await settings.save({ realtime: false })).toMatchObject({ ok: true })
    release(VIEW)
    await read
    expect(settings.get().settings.realtime).toBe(false)
    expect(await settings.save({ realtime: true })).toEqual({ ok: false, message: '连不上本机服务' })
    expect(settings.get().settings.realtime).toBe(false)
  })
})
