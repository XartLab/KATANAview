// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { createStore } from '@tanstack/react-store'
import { isMessage } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'
import { localService, type ServiceEndpoint } from './local-service'

// 行情刷新的设置（#2926）：A 股行情与分钟线多久取一次、实时行情开不开、面板自动刷新的总开关与逐个开关、分时与日 K 的传输压缩。
// 轮询在本机服务里跑，所以设置存在服务那边，页面经 GET / PUT /refresh/settings 读写同一份（形状见 packages/service/src/refresh/settings.ts；
// 服务的包不进前端依赖图，响应的形状在这里自己校验，认不得的整份当作读不到）。偏好不放浏览器里。
// 页面这头每次连上服务读一次，窗口切回来再读一次（多窗口时另一个窗口改过）；没连上或读不到时设置页写没连上、控件不能动，
// 面板按最后读到的设置走，从没读到过就是默认（面板照常刷新）。

/** 间隔范围（秒）：3–60 取自 TSP 的轮询滑块与分时刷新滑块（shy3130/tick-stock-panel，Monitoring.tsx，2026-12-20 读）；没有实测，待定。 */
export const SECONDS_MIN = 3
export const SECONDS_MAX = 60

/** 受全局开关管的面板自动刷新：屏幕、自选热榜、新闻、品种详情、涨跌列。运行中心、DOM 资金费率、通达信灯是基础设施轮询，不在这里。 */
export const PANEL_KEYS = ['screener', 'hot', 'news', 'details', 'columns'] as const
export type PanelRefreshKey = (typeof PANEL_KEYS)[number]
export const COMPRESS_KEYS = ['intraday', 'daily'] as const
export type CompressKey = (typeof COMPRESS_KEYS)[number]

export type RefreshSettings = {
  realtime: boolean
  quoteSeconds: number
  barSeconds: number
  panels: Record<'all' | PanelRefreshKey, boolean>
  compress: Record<CompressKey, boolean>
}

/** 一次修改：只写要改的项。 */
export type RefreshPatch = {
  realtime?: boolean
  quoteSeconds?: number
  barSeconds?: number
  panels?: Partial<RefreshSettings['panels']>
  compress?: Partial<RefreshSettings['compress']>
}

/** 同服务那边的默认值，也是还没读到时面板按的：全开，行情 5 秒、分钟线 10 秒。 */
export const DEFAULT_REFRESH: RefreshSettings = {
  realtime: true,
  quoteSeconds: 5,
  barSeconds: 10,
  panels: { all: true, screener: true, hot: true, news: true, details: true, columns: true },
  compress: { intraday: true, daily: true },
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const flags = <K extends string>(value: unknown, keys: readonly K[]): Record<K, boolean> | null => {
  if (!isRecord(value) || Object.keys(value).length !== keys.length) return null
  const out = {} as Record<K, boolean>
  for (const key of keys) {
    if (typeof value[key] !== 'boolean') return null
    out[key] = value[key]
  }
  return out
}

const inRange = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= SECONDS_MIN && value <= SECONDS_MAX

export type RefreshView = { settings: RefreshSettings; persistent: boolean }

/** 服务的回答形状自己校验；形状不对返回 null。 */
export function parseRefreshView(json: unknown): RefreshView | null {
  if (!isRecord(json) || typeof json.persistent !== 'boolean' || !isRecord(json.settings)) return null
  const { realtime, quoteSeconds, barSeconds } = json.settings
  const panels = flags(json.settings.panels, ['all', ...PANEL_KEYS])
  const compress = flags(json.settings.compress, COMPRESS_KEYS)
  if (typeof realtime !== 'boolean' || !inRange(quoteSeconds) || !inRange(barSeconds) || !panels || !compress)
    return null
  return { settings: { realtime, quoteSeconds, barSeconds, panels, compress }, persistent: json.persistent }
}

/** 这个面板的自动刷新现在开不开：总开关与它自己的开关都开着才开。 */
export const panelRefreshOn = (settings: RefreshSettings, key: PanelRefreshKey): boolean =>
  settings.panels.all && settings.panels[key]

export type RefreshSave = { ok: true; view: RefreshView } | { ok: false; message: string }

export type RefreshClient = {
  /** 读不到（没连服务、不是这一版、形状认不得）是 null。 */
  get(): Promise<RefreshView | null>
  save(patch: RefreshPatch): Promise<RefreshSave>
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createRefreshClient(
  endpoint: () => ServiceEndpoint | null = () => localService.endpoint(),
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): RefreshClient {
  const call = async (method: 'GET' | 'PUT', body?: unknown): Promise<Response | null> => {
    const at = endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}/refresh/settings`, {
        method,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: 'no-store',
      })
    } catch {
      return null
    }
  }
  return {
    async get() {
      const response = await call('GET')
      return response?.ok ? parseRefreshView(await response.json().catch(() => null)) : null
    },
    async save(patch) {
      const response = await call('PUT', patch)
      if (!response) return { ok: false, message: t`连不上本机服务` }
      const json: unknown = await response.json().catch(() => null)
      const view = response.ok ? parseRefreshView(json) : null
      if (view) return { ok: true, view }
      const given = isRecord(json) ? json.message : undefined
      const message = typeof given === 'string' ? given : isMessage(given) ? translateText(given) : null
      return { ok: false, message: message ?? t`本机服务回了 ${response.status}` }
    },
  }
}

export type RefreshState = {
  settings: RefreshSettings
  /** 设置会不会落盘；不会（本机服务没有数据目录）就是只在这次运行里有效。 */
  persistent: boolean
  /** pending：还没读到过；online：最近一次读到了；offline：最近一次读不到（settings 还是最后读到的）。 */
  link: 'pending' | 'online' | 'offline'
}

export type RefreshSettingsStore = {
  store: ReturnType<typeof createStore<RefreshState>>
  get(): RefreshState
  /** 开始跟着本机服务读（几个地方各开各的，最后一个关掉才停）；返回关掉的函数。 */
  start(): () => void
  /** 立刻读一次。 */
  refresh(): Promise<void>
  /** 存一次修改；成功后页面这头的设置换成服务回来的，失败不动。 */
  save(patch: RefreshPatch): Promise<RefreshSave>
}

export function createRefreshSettingsStore(
  client: RefreshClient = createRefreshClient(),
  service: Pick<typeof localService, 'get' | 'subscribe'> = localService,
): RefreshSettingsStore {
  const store = createStore<RefreshState>({ settings: DEFAULT_REFRESH, persistent: false, link: 'pending' })
  let users = 0
  let stop: (() => void) | null = null
  // 每次读与存加一：晚回来的旧回答不盖掉新的。
  let epoch = 0

  const refresh = async () => {
    const mine = ++epoch
    const view = await client.get()
    if (mine !== epoch) return
    if (view) store.setState(() => ({ ...view, link: 'online' }))
    else store.setState((state) => ({ ...state, link: 'offline' }))
  }

  const start = () => {
    let connected = false
    const sync = () => {
      const status = service.get().status
      const now = status === 'connected'
      if (now && !connected) void refresh()
      // 断了就不再当成读到的：晚回来的旧回答作废，页面写没连上（设置留着最后读到的）。
      else if (!now && status !== 'checking') {
        epoch++
        store.setState((state) => ({ ...state, link: 'offline' }))
      }
      connected = now
    }
    const onFocus = () => {
      if (connected) void refresh()
    }
    const unsubscribe = service.subscribe(sync)
    sync()
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus)
    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
    }
  }

  return {
    store,
    get: () => store.state,
    start() {
      if (users++ === 0) stop = start()
      let done = false
      return () => {
        if (done) return
        done = true
        if (--users === 0) {
          stop?.()
          stop = null
        }
      }
    },
    refresh,
    async save(patch) {
      const mine = ++epoch
      const result = await client.save(patch)
      if (result.ok && mine === epoch) store.setState(() => ({ ...result.view, link: 'online' }))
      else if (result.ok) void refresh()
      return result
    },
  }
}

/** 应用里共用的那一个。 */
export const refreshSettings = createRefreshSettingsStore()
