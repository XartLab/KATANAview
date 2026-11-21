// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { Agent } from 'node:http'
import { join } from 'node:path'
import type { Message, Text } from '@katanaview/market/wire/message'
import { ProxyAgent } from 'proxy-agent'
import { VaultError, type SecretVault, type VaultStatus } from '../secrets/vault.ts'
import { createAgentFetch } from './agent-fetch.ts'
import {
  checkedProxy,
  chooseProxy,
  DEFAULT_PREFERENCES,
  describeEffective,
  parsePreferences,
  type EffectiveProxy,
  type ProxyCredentials,
  type ProxyPreferences,
  type ProxyState,
  type ProxyUpdate,
} from './proxy-config.ts'

// 本机服务对外的网络出口（#1609）：交易所连接器（OKX、币安）的 REST 与 WebSocket 都经这里的同一个 agent 出去，
// 按「设置 > 环境变量 > 直连」取代理（取法见 proxy-config.ts）。agent 是长寿的：每个请求现问当前设置，
// 所以改了设置以后新建的连接马上换路；已经连着的 WebSocket 不会自己断，连接器听 onChange 自己断开重连（用户 2026-11-06 定：不用重启服务）。
// 偏好（模式与自定义的类型、主机、端口）存在 <directory>/proxy.json，代理的用户名和密码存在保险箱（名字 network-proxy），
// 不进偏好文件、不回给界面。没给目录（开发入口没有 KATANA_DATA_DIR）偏好只在内存里。

/** 保险箱里放代理用户名和密码的名字。 */
export const PROXY_VAULT_NAME = 'network-proxy'

/** 「现在实际走哪里」与「测试」都拿 OKX 的地址当代表：国内用户要连的主要是交易所，NO_PROXY 也要看目标。 */
export const PROBE_URL = 'https://www.okx.com/api/v5/public/time'

/** 测试最多等多久，毫秒。取值：比 OKX REST 的单次超时（15 秒，okx/rest.ts）短一些，让人别干等；待实测调整。 */
export const TEST_TIMEOUT_MS = 8000

export type ProxyTestFailure = 'timeout' | 'proxy_auth' | 'network' | 'response'
export type ProxyTestResult =
  | { ok: true; latencyMs: number }
  | { ok: false; error: ProxyTestFailure; message: Message; code?: string }

export type NetworkState = {
  mode: ProxyPreferences['mode']
  /** 自定义的类型、主机、端口（没有密钥）；没填过是 null。 */
  custom: ProxyPreferences['custom']
  /** 代理的用户名和密码存过没有；内容不给：none 没存、saved 存了、unreadable 存过但读不出来（主密钥换过等）。 */
  credentials: 'none' | 'saved' | 'unreadable'
  vault: { state: 'ready' } | { state: 'unavailable'; reason: Text }
  /** 偏好会不会落盘（没有数据目录时只在内存里，服务一重启就回默认）。 */
  persistent: boolean
  effective: EffectiveProxy
}

export class NetworkError extends Error {
  readonly code: 'vault_unavailable' | 'write_failed'
  readonly text: Text
  constructor(code: NetworkError['code'], text: Text) {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 异常消息，不翻
    super('网络设置没存上')
    this.code = code
    this.text = text
  }
}

export type Network = {
  /** 长寿的 agent：每个请求现问当前设置。交易所的 REST（axios 的 httpsAgent）与 WebSocket（ws 的 agent）都传它。 */
  readonly agent: Agent
  /** 同一个出口的 fetch（币安的 REST 用）。 */
  readonly fetch: typeof fetch
  /** 实际生效的代理变了（设置、凭据、系统代理任一变化导致某个目标的取法变了）时调用；返回取消函数。 */
  onChange(listener: () => void): () => void
  state(): NetworkState
  /** 存并生效；保险箱用不了又要存凭据抛 NetworkError，什么也不改。 */
  update(change: ProxyUpdate): NetworkState
  /** 桌面外壳交来的系统代理（地址）；null 是系统说直连。 */
  setSystemProxy(proxy: string | null): void
  /** 用这个设置（不给就是现在的）连一次 OKX 的公开时间接口，看通不通。不存。 */
  test(change?: ProxyUpdate): Promise<ProxyTestResult>
  close(): void
}

export type NetworkOptions = {
  /** 偏好文件所在的目录（数据目录下的 network）；不给就不落盘。 */
  directory?: string
  /** 代理凭据存哪；不给等于用不了（不能存凭据）。 */
  vault?: SecretVault
  /** 桌面外壳起服务时就知道的系统代理。 */
  hostProxy?: string | null
  log?: (text: string, error?: unknown) => void
  /** 测试用：探测的地址与超时。 */
  probe?: { url?: string; timeoutMs?: number }
}

const FILE = 'proxy.json'

const UNAVAILABLE: Message = /*i18n*/ {
  id: 'service.network.noVault',
  message: '没有可用的保险箱：保存代理的用户名和密码需要桌面版',
}
const WRITE_FAILED: Message = /*i18n*/ { id: 'service.network.writeFailed', message: '代理设置没能写到本机' }

const TEST_FAILURES: Record<ProxyTestFailure, Message> = {
  timeout: /*i18n*/ { id: 'service.network.test.timeout', message: '超时：代理没有在限定时间内连通 OKX' },
  proxy_auth: /*i18n*/ { id: 'service.network.test.auth', message: '代理要求验证：检查用户名和密码' },
  network: /*i18n*/ { id: 'service.network.test.network', message: '连不上：检查代理的类型、主机和端口' },
  response: /*i18n*/ { id: 'service.network.test.response', message: '连上了，但回来的不是 OKX 的时间接口' },
}

export function createNetwork(options: NetworkOptions = {}): Network {
  const log = options.log ?? (() => {})
  const vault = options.vault
  const file = options.directory ? join(options.directory, FILE) : null

  const loadPreferences = (): ProxyPreferences => {
    if (!file) return DEFAULT_PREFERENCES
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('proxy settings could not be read', error)
      return DEFAULT_PREFERENCES
    }
    try {
      const parsed = parsePreferences(JSON.parse(text))
      if (parsed) return parsed
    } catch {
      // 落到下面的「不认」
    }
    log('proxy settings file is not valid, using defaults')
    return DEFAULT_PREFERENCES
  }

  const loadCredentials = (): { credentials: ProxyCredentials | null; stored: NetworkState['credentials'] } => {
    if (!vault) return { credentials: null, stored: 'none' }
    const read = vault.read(PROXY_VAULT_NAME)
    if (read.ok) {
      const { username, password } = (read.value ?? {}) as Partial<ProxyCredentials>
      if (typeof username === 'string' && typeof password === 'string')
        return { credentials: { username, password }, stored: 'saved' }
      return { credentials: null, stored: 'unreadable' }
    }
    return { credentials: null, stored: read.reason === 'unreadable' ? 'unreadable' : 'none' }
  }

  const loaded = loadCredentials()
  let state: ProxyState = {
    preferences: loadPreferences(),
    credentials: loaded.credentials,
    hostProxy: options.hostProxy ?? null,
  }
  let stored = loaded.stored
  const listeners = new Set<() => void>()

  const agent = new ProxyAgent({
    // 地址写错、协议不认得时 checkedProxy 抛不带地址的错：代理地址里可能有用户名和密码。
    getProxyForUrl: (url) => {
      const chosen = chooseProxy(state, url)
      if (!chosen) return ''
      checkedProxy(chosen.proxy)
      return chosen.proxy
    },
  })

  /** 这个状态下，对 OKX 与币安这类目标有没有可能不同的取法：用探测地址的取法代表，加上凭据本身（密码换了也要重连）。 */
  const signature = (next: ProxyState) => {
    const chosen = chooseProxy(next, PROBE_URL)
    return chosen ? `${chosen.source}:${chosen.proxy}` : 'direct'
  }
  const commit = (next: ProxyState) => {
    const before = signature(state)
    state = next
    if (signature(next) === before) return
    for (const listener of listeners) listener()
  }

  const apply = (change: ProxyUpdate, base: ProxyState): ProxyState => ({
    ...base,
    preferences: { mode: change.mode, custom: change.custom ?? base.preferences.custom },
    credentials: change.auth === undefined ? base.credentials : change.auth,
  })

  const writePreferences = (preferences: ProxyPreferences) => {
    if (!file) return
    const temporary = `${file}.${process.pid}.tmp`
    try {
      mkdirSync(options.directory!, { recursive: true })
      writeFileSync(temporary, JSON.stringify({ v: 1, ...preferences }), { mode: 0o600 })
      renameSync(temporary, file)
    } catch (error) {
      rmSync(temporary, { force: true })
      log('proxy settings could not be written', error)
      throw new NetworkError('write_failed', WRITE_FAILED)
    }
  }

  const vaultStatus = (): VaultStatus => vault?.status() ?? { state: 'unavailable', reason: UNAVAILABLE }

  const publicState = (): NetworkState => {
    const health = vaultStatus()
    return {
      mode: state.preferences.mode,
      custom: state.preferences.custom,
      credentials: stored,
      vault: health.state === 'ready' ? { state: 'ready' } : { state: 'unavailable', reason: health.reason },
      persistent: file !== null,
      effective: describeEffective(state, PROBE_URL),
    }
  }

  const failure = (error: ProxyTestFailure, code?: string): ProxyTestResult => ({
    ok: false,
    error,
    message: TEST_FAILURES[error],
    ...(code ? { code } : {}),
  })

  return {
    agent,
    fetch: createAgentFetch(agent),
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    state: publicState,
    update(change) {
      const next = apply(change, state)
      // 先写保险箱再写偏好，最后才换内存里的；偏好写失败时凭据已经换了，界面看到的是失败，再保存一次就对上。
      if (change.auth !== undefined) {
        const health = vaultStatus()
        if (health.state !== 'ready') {
          if (change.auth !== null) throw new NetworkError('vault_unavailable', health.reason)
        } else if (change.auth === null) vault!.remove(PROXY_VAULT_NAME)
        else {
          try {
            vault!.write(PROXY_VAULT_NAME, change.auth)
          } catch (error) {
            if (error instanceof VaultError) throw new NetworkError('vault_unavailable', UNAVAILABLE)
            throw error
          }
        }
      }
      writePreferences(next.preferences)
      if (change.auth !== undefined) stored = change.auth === null ? 'none' : 'saved'
      commit(next)
      return publicState()
    },
    setSystemProxy(proxy) {
      commit({ ...state, hostProxy: proxy })
    },
    async test(change) {
      const candidate = change ? apply(change, state) : state
      const probe = new ProxyAgent({
        getProxyForUrl: (url) => {
          const chosen = chooseProxy(candidate, url)
          if (!chosen) return ''
          checkedProxy(chosen.proxy)
          return chosen.proxy
        },
      })
      const started = Date.now()
      try {
        const reply = await createAgentFetch(probe)(options.probe?.url ?? PROBE_URL, {
          signal: AbortSignal.timeout(options.probe?.timeoutMs ?? TEST_TIMEOUT_MS),
        })
        if (reply.status === 407) return failure('proxy_auth')
        const body = (await reply.json().catch(() => null)) as { code?: unknown } | null
        if (!reply.ok || body === null || typeof body !== 'object' || body.code !== '0') return failure('response')
        return { ok: true, latencyMs: Date.now() - started }
      } catch (error) {
        const reason = error instanceof Error ? error : null
        if (reason?.name === 'TimeoutError') return failure('timeout')
        // http-proxy-agent / https-proxy-agent 在代理回 407 时的错误信息里带状态码；只据此归类，不把信息本身放出去（可能含代理地址）。
        if (/\(407\)|\b407\b/.test(reason?.message ?? '')) return failure('proxy_auth')
        const code = (reason as NodeJS.ErrnoException | null)?.code
        return failure('network', typeof code === 'string' && /^[A-Z_]{3,32}$/.test(code) ? code : undefined)
      } finally {
        probe.destroy()
      }
    },
    close() {
      listeners.clear()
      agent.destroy()
    },
  }
}
