// SPDX-License-Identifier: AGPL-3.0-only
import { localService, type ServiceEndpoint } from './local-service'
import { log } from '../../logging/log'
import { sanitizeInstallInput } from './pack-install-input'

// 扩展包（#2058，决策记录 0055）：装了哪些、各登记了什么，都在本机服务里（packages/service/src/packs/，接口形状见 route.ts 的文件头；
// 服务的包不进前端依赖图，响应的形状在这里自己校验）。这里只管取、缓存和通知：工具、看板模板、语言、配色、帮助各自的深校验在用它们的那一层
// （analysis/pack-tools.ts、workspace/pack-boards.ts、workspace/follow-packs.ts），过不了的在那里标出原因，不进目录。
// 取的办法是长轮询：带上已知的修订号，服务等到登记表变了（装、卸载、热重载）才回，所以页面不用定时刷。

export type PackPermissions = { network: readonly string[]; runner: readonly string[] }

export type PackEntry = {
  id: string
  version: string | null
  /** disabled：人在设置里停用的，服务没装载它（#2783）；failed：装载失败，自动停用，error 写原因。 */
  state: 'active' | 'failed' | 'disabled'
  /** 随应用发的内置包：卸不掉。 */
  builtin: boolean
  /** npm 包名（卸载用）；内置包没有。 */
  name: string | null
  markets: readonly string[]
  permissions: PackPermissions
  /** 每一类登记了几项。 */
  contributes: Readonly<Record<string, number>>
  error: string | null
  /** 清单要的权限比人确认过的多：包没装载，等人重新确认（设置 › 扩展里有入口）。 */
  needsConfirmation: PackPermissions | null
  /** 人停用它的时刻（毫秒）；没停用是 null。 */
  disabledAt: number | null
}

export type PackItem = { id: string; pack: string; data: unknown }

export type PacksView = {
  revision: number
  installable: boolean
  packs: readonly PackEntry[]
  items: Readonly<Record<string, readonly PackItem[]>>
}

/** loading：还没问到；unavailable：没有本机服务（或这一版没有扩展包接口）；ready：有数。 */
export type PacksState =
  | { status: 'loading'; view: null }
  | { status: 'unavailable'; view: null }
  | { status: 'ready'; view: PacksView }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

function parsePermissions(value: unknown): PackPermissions {
  const record = isRecord(value) ? value : {}
  return { network: strings(record.network), runner: strings(record.runner) }
}

function parseEntry(value: unknown): PackEntry | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null
  const counts: Record<string, number> = {}
  if (isRecord(value.contributes))
    for (const [key, count] of Object.entries(value.contributes)) if (typeof count === 'number') counts[key] = count
  return {
    id: value.id,
    version: typeof value.version === 'string' ? value.version : null,
    state: value.state === 'failed' ? 'failed' : value.state === 'disabled' ? 'disabled' : 'active',
    builtin: value.builtin === true,
    name: typeof value.name === 'string' ? value.name : null,
    markets: strings(value.markets),
    permissions: parsePermissions(value.permissions),
    contributes: counts,
    error: typeof value.error === 'string' ? value.error : null,
    needsConfirmation: isRecord(value.needsConfirmation) ? parsePermissions(value.needsConfirmation) : null,
    disabledAt: typeof value.disabledAt === 'number' && Number.isFinite(value.disabledAt) ? value.disabledAt : null,
  }
}

/** 服务回的整份登记情况；形状不对返回 null（当作这一版服务没有扩展包接口）。 */
export function parsePacksView(value: unknown): PacksView | null {
  if (!isRecord(value) || typeof value.revision !== 'number' || !Array.isArray(value.packs) || !isRecord(value.items))
    return null
  const items: Record<string, PackItem[]> = {}
  for (const [category, list] of Object.entries(value.items)) {
    if (!Array.isArray(list)) continue
    items[category] = list.flatMap((item) =>
      isRecord(item) && typeof item.id === 'string' && typeof item.pack === 'string'
        ? [{ id: item.id, pack: item.pack, data: item.data }]
        : [],
    )
  }
  return {
    revision: value.revision,
    installable: value.installable === true,
    packs: value.packs.flatMap((pack) => parseEntry(pack) ?? []),
    items,
  }
}

export type AddInspection = {
  id: string
  pack: {
    id: string
    version: string
    markets: readonly string[]
    permissions: PackPermissions
    contributes: Readonly<Record<string, number>>
  }
}
function readInspection(data: Record<string, unknown>): AddInspection | null {
  const inspection = data.inspection
  if (typeof data.id !== 'string' || !isRecord(inspection) || typeof inspection.id !== 'string') return null
  return {
    id: data.id,
    pack: {
      id: inspection.id,
      version: typeof inspection.version === 'string' ? inspection.version : '',
      markets: strings(inspection.markets),
      permissions: parsePermissions(inspection.permissions),
      contributes: isRecord(inspection.contributes) ? (inspection.contributes as Record<string, number>) : {},
    },
  }
}

export type PackResult<T> = { ok: true; value: T } | { ok: false; message: string }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createPacksClient(
  endpoint: () => ServiceEndpoint | null = () => localService.endpoint(),
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  const post = async <T>(
    path: string,
    body: unknown,
    read: (data: Record<string, unknown>) => T | null,
  ): Promise<PackResult<T>> => {
    const res = await call(path, { method: 'POST', body: JSON.stringify(body) })
    if (!res) return { ok: false, message: '' }
    const data: unknown = await res.json().catch(() => null)
    if (res.ok && isRecord(data)) {
      const value = read(data)
      if (value !== null) return { ok: true, value }
    }
    // 服务的文字可能是纯文字，也可能是消息描述符 { id, message }（BodyError 回的是后者）：都取到可显示的文字。
    const raw = isRecord(data) ? data.message : undefined
    const message = typeof raw === 'string' ? raw : isRecord(raw) && typeof raw.message === 'string' ? raw.message : ''
    return { ok: false, message }
  }
  return {
    /** after 给了就等登记表的修订号超过它（长轮询）；读不到是 null。 */
    async view(after?: number, signal?: AbortSignal): Promise<PacksView | null> {
      const res = await call(after === undefined ? '/packs' : `/packs?after=${after}`, { signal })
      const data: unknown = res?.ok ? await res.json().catch(() => null) : null
      return parsePacksView(data)
    },
    /** 装的第一步：pnpm 装进来、读清单，回要给人看的权限。 */
    add: (spec: string) => post<AddInspection>('/packs/add', { spec }, readInspection),
    /** 权限变了的包重新确认的第一步：回新权限，之后同样用 decide。 */
    reconfirm: (name: string) => post<AddInspection>('/packs/reconfirm', { name }, readInspection),
    /** 第二步：人同意或拒绝。 */
    decide: (id: string, approve: boolean) =>
      post<{ installed: boolean }>(`/packs/add/${encodeURIComponent(id)}/decision`, { approve }, (data) =>
        typeof data.installed === 'boolean' ? { installed: data.installed } : null,
      ),
    remove: (name: string) => post<true>('/packs/remove', { name }, (data) => (data.ok === true ? true : null)),
    /** 启停（#2783）：停用的服务不装载；启用再装一次，装不上的停在装载失败。 */
    setEnabled: (id: string, enabled: boolean) =>
      post<true>('/packs/enabled', { id, enabled }, (data) => (data.ok === true ? true : null)),
  }
}

export const packsClient = createPacksClient()

/** 日志里写的安装来源：只留类别，不写网址与本地路径（见 pack-install-input.ts）。 */
export const describeInstallInput = sanitizeInstallInput

// ---- 取到的东西放在这里，谁用谁订阅 ----

/** 取不到清单后多久再问：1.5 秒，起步值，没有依据，待测量（#2065）。 */
const RETRY_MS = 1500

export type PacksStore = {
  get(): PacksState
  /** 订阅变化；第一个订阅者进来时开始取，最后一个走了就停。 */
  subscribe(listener: () => void): () => void
}

export function createPacksStore(client = packsClient, retryMs = RETRY_MS): PacksStore {
  let state: PacksState = { status: 'loading', view: null }
  const listeners = new Set<() => void>()
  let running = false
  let abort: AbortController | null = null
  let stopService: (() => void) | null = null
  const set = (next: PacksState) => {
    state = next
    for (const listener of Array.from(listeners)) listener()
  }
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  async function loop() {
    let revision: number | undefined
    while (running) {
      abort = new AbortController()
      let view: PacksView | null = null
      try {
        view = await client.view(revision, abort.signal)
      } catch {
        view = null
      }
      if (!running) return
      if (view) {
        revision = view.revision
        if (state.status !== 'ready' || state.view.revision !== view.revision) set({ status: 'ready', view })
        continue
      }
      // 没有服务、服务重启中、这一版没有接口：从头再问，先标成取不到（已有的数据留着不撤，免得一断线整个目录闪没）。
      revision = undefined
      if (state.status !== 'ready')
        set({ status: localService.get().status === 'checking' ? 'loading' : 'unavailable', view: null })
      await sleep(retryMs)
    }
  }
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        running = true
        stopService = localService.subscribe(() => {})
        // 服务的发现要有人订阅才进行（localService 的第一个订阅者起定时检查）。
        void loop().catch((error: unknown) => log.warn('connections.service', `取扩展包清单出错：${String(error)}`))
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          running = false
          abort?.abort()
          stopService?.()
          stopService = null
        }
      }
    },
  }
}

export const packsStore = createPacksStore()
