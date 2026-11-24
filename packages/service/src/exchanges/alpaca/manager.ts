// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca 连接的管理：连接的元数据在连接列表（connection-list.ts），密钥在保险箱（名字 alpaca-<id>，值 {apiKey, apiSecret, env, feed}），
// 做法对齐 QMT 管理器（exchanges/qmt/manager.ts）：存之前先向 Alpaca 验一次，没过什么也不存；存了不等于连，用户点「连接」才连、点「断开」就停。
// 和 QMT 不同：行情只有一条流（Alpaca 多数套餐一条连接，endpoints.ts），所以同一时刻只有一个连接是「连着」的，后连的顶掉前一个。
// 密钥只在三处出现：PUT 请求体、保险箱、连接器向 CredentialSource 要的那一刻；回答、日志、错误里没有（no-secrets.test.ts 守着）。
// 验证 = 一次行情请求（最新报价，验密钥与行情源）加一次交易接口请求（时钟，验密钥与环境对得上：模拟盘的密钥打到实盘地址是 401）。

import type { Message, Text } from '@katanaview/market/wire/message'
import { VaultError, type SecretVault } from '../../secrets/vault.ts'
import { createLimiter } from '../limiter.ts'
import type { AlpacaCredentials, CredentialSource } from './credentials.ts'
import { ALPACA_ENDPOINTS, type AlpacaEndpoints, type AlpacaFeed } from './endpoints.ts'
import { AlpacaError, createRestClient } from './rest.ts'

export type AlpacaRecord = { apiKey: string; apiSecret: string; env: 'demo' | 'live'; feed: AlpacaFeed }

export type AlpacaLink = 'idle' | 'connecting' | 'live' | 'down' | 'rejected'

export type AlpacaConnectionStatus = {
  id: string
  provider: 'alpaca'
  env?: 'demo' | 'live'
  stored: 'ok' | 'unreadable'
  /** 用户有没有把它连上（点了「连接」）。 */
  connected: boolean
  link: AlpacaLink
  reason?: Text
  warnings: Message[]
}

export type FailureClass = 'rejected' | 'permission' | 'env_mismatch' | 'network' | 'other' | 'vault_unavailable'
export type Failure = {
  ok: false
  error: FailureClass
  message: Message
  code?: string
  field?: string
  detail?: string
}

export type AlpacaManager = {
  /** 连接器要密钥的口子。 */
  credentials: CredentialSource
  connections(): AlpacaConnectionStatus[]
  /** 流那一侧告诉管理器链路现状（连上、断开、被拒）。 */
  setLink(link: AlpacaLink, reason?: Text): void
  validate(record: AlpacaRecord): Promise<{ ok: true; warnings: Message[] } | Failure>
  /** 验证，过了才存。没过什么也不存。 */
  configure(
    id: string,
    record: AlpacaRecord,
  ): Promise<{ ok: true; connection: AlpacaConnectionStatus; warnings: Message[] } | Failure>
  connect(id: string): AlpacaConnectionStatus | null
  disconnect(id: string): AlpacaConnectionStatus | null
  clear(id: string): Promise<void>
  /** 连着的那个连接的 id；没有是 null。 */
  activeId(): string | null
}

export type AlpacaManagerOptions = {
  vault: SecretVault
  endpoints?: AlpacaEndpoints
  fetch?: typeof fetch
  log?: (message: string) => void
}

const NAME = (id: string) => `alpaca-${id}`
const PREFIX = 'alpaca-'

const BAD_BODY: Message = /*i18n*/ { id: 'service.credentials.badBody', message: '请求体不对' }

/** 请求体 → 记录；格式不对返回原因。feed 不给是 iex（不要订阅的那个）。 */
export function parseRecord(body: unknown): { ok: true; record: AlpacaRecord } | { ok: false; message: Message } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, message: BAD_BODY }
  const { apiKey, apiSecret, env, feed } = body as Record<string, unknown>
  if (typeof apiKey !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(apiKey.trim()))
    return {
      ok: false,
      message: /*i18n*/ {
        id: 'service.alpaca.badKey',
        message: 'API Key 要是 8 到 64 位的字母数字（Alpaca 的 Key ID）',
      },
    }
  if (typeof apiSecret !== 'string' || !/^[A-Za-z0-9]{8,128}$/.test(apiSecret.trim()))
    return {
      ok: false,
      message: /*i18n*/ { id: 'service.alpaca.badSecret', message: 'Secret 要是 8 到 128 位的字母数字' },
    }
  // 只收模拟盘（paper）密钥（同 OKX「实盘只存不连」的先例）：Alpaca 的密钥不能按权限拆分（待核对），一把实盘密钥进了保险箱就等于下单权限，
  // 而行情对两种密钥完全一样，收了没有任何好处。等 Execution Gateway 接 Alpaca 下单另开票时再放开。
  if (env === 'live')
    return {
      ok: false,
      message: /*i18n*/ {
        id: 'service.alpaca.liveRefused',
        message: '这一版只收 Alpaca 模拟盘（paper）的密钥：行情用不着实盘密钥，实盘密钥还带下单权限，先不收',
      },
    }
  if (env !== 'demo') return { ok: false, message: /*i18n*/ { id: 'service.alpaca.badEnv', message: '要选模拟盘' } }
  if (feed !== undefined && feed !== 'iex' && feed !== 'sip')
    return { ok: false, message: /*i18n*/ { id: 'service.alpaca.badFeed', message: '行情源只能是 iex 或 sip' } }
  return { ok: true, record: { apiKey: apiKey.trim(), apiSecret: apiSecret.trim(), env, feed: feed ?? 'iex' } }
}

const asCredentials = (record: AlpacaRecord): AlpacaCredentials => ({
  key: record.apiKey,
  secret: record.apiSecret,
  env: record.env,
  feed: record.feed,
})

export function createAlpacaManager(options: AlpacaManagerOptions): AlpacaManager {
  const { vault } = options
  const endpoints = options.endpoints ?? ALPACA_ENDPOINTS
  const listeners = new Set<() => void>()
  let active: { id: string; record: AlpacaRecord } | null = null
  let link: AlpacaLink = 'idle'
  let reason: Text | undefined
  const notify = () => {
    for (const listener of listeners) listener()
  }

  const read = (id: string): AlpacaRecord | 'missing' | 'unreadable' => {
    const stored = vault.read(NAME(id))
    if (!stored.ok) return stored.reason === 'missing' ? 'missing' : 'unreadable'
    const parsed = parseRecord(stored.value)
    return parsed.ok ? parsed.record : 'unreadable'
  }

  const ids = (): string[] =>
    vault
      .list()
      .filter((name) => name.startsWith(PREFIX))
      .map((name) => name.slice(PREFIX.length))

  const statusOf = (id: string): AlpacaConnectionStatus => {
    const found = read(id)
    const connected = active?.id === id
    return {
      id,
      provider: 'alpaca',
      ...(typeof found === 'object' ? { env: found.env } : {}),
      stored: typeof found === 'object' ? 'ok' : 'unreadable',
      connected,
      link: connected ? link : 'idle',
      ...(connected && reason !== undefined ? { reason } : {}),
      warnings: [],
    }
  }

  /** 拿这份记录向 Alpaca 验一次：先行情，再交易接口。 */
  async function check(record: AlpacaRecord): Promise<{ ok: true; warnings: Message[] } | Failure> {
    const rest = createRestClient({
      endpoints,
      credentials: { current: () => asCredentials(record), watch: () => () => {} },
      ...(options.fetch ? { fetch: options.fetch } : {}),
      timeoutMs: 8000,
      limiter: createLimiter({ capacity: 10, windowMs: 60_000 }),
    })
    const fail = (error: unknown, step: 'data' | 'trading'): Failure => {
      if (!(error instanceof AlpacaError))
        return {
          ok: false,
          error: 'other',
          message: /*i18n*/ { id: 'service.alpaca.unknown', message: '验证时出了意外' },
        }
      const code = error.upstream?.code
      switch (error.kind) {
        case 'unauthorized':
          return step === 'trading'
            ? {
                ok: false,
                error: 'env_mismatch',
                field: 'env',
                code: 'env',
                message: /*i18n*/ {
                  id: 'service.alpaca.envMismatch',
                  message: '行情验过了，但交易接口不认这对密钥：模拟盘（paper）的密钥要选模拟盘，实盘的选实盘',
                },
              }
            : {
                ok: false,
                error: 'rejected',
                field: 'apiKey',
                ...(code ? { code } : {}),
                message: /*i18n*/ { id: 'service.alpaca.rejected', message: 'Alpaca 不认这对密钥' },
                detail: error.message,
              }
        case 'forbidden':
          return {
            ok: false,
            error: 'permission',
            ...(code ? { code } : {}),
            message: /*i18n*/ {
              id: 'service.alpaca.permission',
              message: '这个账户没有所选行情源的权限（SIP 要订阅 Algo Trader Plus，没订阅就用 IEX）',
            },
            detail: error.message,
          }
        case 'network':
          return {
            ok: false,
            error: 'network',
            field: 'network',
            message: /*i18n*/ { id: 'service.alpaca.network', message: '连不上 Alpaca：检查网络或代理设置' },
            detail: error.message,
          }
        default:
          return {
            ok: false,
            error: 'other',
            ...(code ? { code } : {}),
            message: /*i18n*/ {
              id: 'service.alpaca.other',
              message: 'Alpaca 没有通过验证：{detail}',
              values: { detail: error.message },
            },
            detail: error.message,
          }
      }
    }
    try {
      await rest.get('data', '/v2/stocks/AAPL/quotes/latest', { feed: record.feed })
    } catch (error) {
      return fail(error, 'data')
    }
    try {
      await rest.get('trading', '/v2/clock', {})
    } catch (error) {
      return fail(error, 'trading')
    }
    const warnings: Message[] = []
    if (record.feed === 'iex')
      warnings.push(
        /*i18n*/ {
          id: 'service.alpaca.iexNote',
          message:
            '用的是 IEX 行情：只覆盖美国股票成交量的一小部分（约 2.5%），成交量与 K 线会比全市场的小；要全市场行情需订阅 SIP',
        },
      )
    return { ok: true, warnings }
  }

  return {
    credentials: {
      current: () => (active ? asCredentials(active.record) : null),
      watch(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    connections: () => ids().map(statusOf),
    setLink(next, why) {
      if (link === next && reason === why) return
      link = next
      reason = why
      notify()
    },
    validate: check,
    async configure(id, record) {
      if (vault.status().state !== 'ready')
        return {
          ok: false,
          error: 'vault_unavailable',
          message: /*i18n*/ { id: 'service.alpaca.vaultDown', message: '密钥保险箱用不了，不能保存' },
        }
      const checked = await check(record)
      if (!checked.ok) return checked
      try {
        vault.write(NAME(id), record)
      } catch (error) {
        if (error instanceof VaultError)
          return {
            ok: false,
            error: 'vault_unavailable',
            message: /*i18n*/ { id: 'service.alpaca.vaultDown', message: '密钥保险箱用不了，不能保存' },
          }
        throw error
      }
      // 连着的那个换了密钥：新密钥马上用上（流重连）。
      if (active?.id === id) {
        active = { id, record }
        link = 'connecting'
        reason = undefined
        notify()
      }
      return { ok: true, connection: statusOf(id), warnings: checked.warnings }
    },
    connect(id) {
      const found = read(id)
      if (typeof found !== 'object') return found === 'missing' ? null : statusOf(id)
      active = { id, record: found }
      link = 'connecting'
      reason = undefined
      notify()
      return statusOf(id)
    },
    disconnect(id) {
      if (read(id) === 'missing') return null
      if (active?.id === id) {
        active = null
        link = 'idle'
        reason = undefined
        notify()
      }
      return statusOf(id)
    },
    async clear(id) {
      if (active?.id === id) {
        active = null
        link = 'idle'
        reason = undefined
        notify()
      }
      try {
        vault.remove(NAME(id))
      } catch (error) {
        options.log?.(`Alpaca 的密钥没能删掉：${error instanceof Error ? error.name : 'error'}`)
        throw error
      }
    },
    activeId: () => active?.id ?? null,
  }
}
