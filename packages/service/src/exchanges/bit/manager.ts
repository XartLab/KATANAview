// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { ExchangeIdentity } from '@katanaview/execution'
import { bitSnapshotFrom } from '@katanaview/ledger'
import type { Message } from '@katanaview/market/wire/message'
import type { AdminReply, ConnectionAdmin } from '../../credential-admin.ts'
import type { SecretVault } from '../../secrets/vault.ts'
import type { ExchangeLedgerSink } from '../okx/account/ledger-sink.ts'
import { bitUsSymbol, bitVenueSnapshot, type BitSnapshot } from './ledger.ts'
import { openSecurities, type BitSession } from './securities.ts'
import { readUtaSnapshot } from './uta.ts'

type RecordData = {
  provider: 'bit'
  env: 'live'
  bitApi: 'securities' | 'uta'
  apiKey: string
  apiSecret: string
  passphrase: string
  symbols: string
}

function parse(body: unknown): RecordData | null {
  if (!body || typeof body !== 'object') return null
  const { provider, env, bitApi, apiKey, apiSecret, passphrase, symbols } = body as Partial<RecordData>
  if (provider !== 'bit' || env !== 'live' || (bitApi !== 'securities' && bitApi !== 'uta')) return null
  if (typeof symbols !== 'string' || symbols.length > 200) return null
  if (symbols && !symbols.split(',').every(bitUsSymbol)) return null
  const clean = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && !/[\r\n\0]/.test(s)
  if (!clean(apiKey) || !clean(apiSecret)) return null
  if (typeof passphrase !== 'string' || (bitApi === 'securities' ? !clean(passphrase) : passphrase !== '')) return null
  return {
    provider,
    env,
    bitApi,
    apiKey: apiKey.trim(),
    apiSecret: apiSecret.trim(),
    passphrase: passphrase.trim(),
    symbols,
  }
}

const missing: Message = /*i18n*/ { id: 'service.bit.invalid', message: '请检查 BIT 接口类型、完整凭据和美股代码' }
const unavailable: Message = /*i18n*/ { id: 'service.bit.vault', message: '密钥保险箱不可用，无法保存 BIT 连接' }
const failure = (record: RecordData): Message =>
  record.bitApi === 'uta'
    ? /*i18n*/ {
        id: 'service.bit.utaFailed',
        message: 'UTA 未能读取 BIT 账户，请检查本机 UTA、股票 API 密钥和访问权限',
      }
    : /*i18n*/ {
        id: 'service.bit.accountFailed',
        message: 'BIT 账户读取失败，请检查证券 API 凭据、访问权限和 IP 白名单',
      }

const watchSymbols = (record: RecordData) => record.symbols.split(',').filter(Boolean)
const open = async (record: RecordData, signal: AbortSignal): Promise<BitSession> => {
  if (record.bitApi === 'securities') return openSecurities(record)
  return {
    read: () => {
      return readUtaSnapshot(
        { accessKey: record.apiKey, secretKey: record.apiSecret },
        {
          signal,
          history: { symbols: watchSymbols(record) },
        },
      )
    },
  }
}

type Active = {
  id: string
  identity: ExchangeIdentity
  controller: AbortController
  record: RecordData
  link: 'connecting' | 'live' | 'down'
  timer?: ReturnType<typeof setTimeout>
  session?: BitSession
  snapshot?: BitSnapshot
  symbols: string[]
}

// 每轮四次独立查询，上一轮结束后才排下一轮。按每分钟最多四次账户刷新控制请求量。
// 行情另用 WebSocket，账户轮询不负责刷新报价。https://securities.bit.com/docs/ （2026-12-22）
const interval = 60_000 / 4
// 服务端不返回原始密钥。两套协议没有共用的账户号，按协议和应用标识隔离快照。
const uidOf = (record: RecordData) =>
  createHash('sha256')
    .update(record.bitApi + ':' + record.apiKey)
    .digest('base64url')
const prefix = 'bit-'
const bad = (status: number, error: string, message: Message): AdminReply => ({ status, body: { error, message } })
const notFound = { status: 404, body: { error: 'not_found' } }

export function createBitManager(options: { vault: SecretVault; openSession?: typeof open }) {
  const { vault, openSession = open } = options
  const listeners = new Set<() => void>()
  let active: Active | null = null
  let sink: ExchangeLedgerSink | undefined
  const notify = () => {
    for (const listener of listeners) listener()
  }
  function read(id: string) {
    const result = vault.read(prefix + id)
    if (!result.ok) return result.reason === 'missing' ? null : 'unreadable'
    return parse(result.value) ?? 'unreadable'
  }
  function status(id: string) {
    const saved = read(id)
    const current = active?.id === id ? active : null
    return {
      id,
      provider: 'bit',
      env: 'live' as const,
      stored: saved && saved !== 'unreadable' ? 'ok' : 'unreadable',
      connected: !!current,
      active: current?.link === 'live',
      link: current?.link ?? 'idle',
      ...(current?.link === 'down' ? { reason: failure(current.record) } : {}),
      ...(saved && saved !== 'unreadable'
        ? { uid: uidOf(saved), fields: { bitApi: saved.bitApi, symbols: saved.symbols } }
        : {}),
      warnings: [],
    }
  }
  const connections = () =>
    vault
      .list()
      .filter((name) => name.startsWith(prefix))
      .map((name) => status(name.slice(prefix.length)))
  const all = () => ({ vault: vault.status(), connections: connections() })

  function stop() {
    const previous = active
    if (!previous) return
    active = null
    clearTimeout(previous.timer)
    previous.controller.abort()
    if (previous.snapshot) sink?.link(previous.identity, 'disconnected', false)
    notify()
  }
  async function fetchSnapshot(session: BitSession) {
    const snapshot = bitSnapshotFrom(await session.read())
    if (!snapshot) throw new Error('BIT snapshot unavailable')
    return snapshot
  }
  function publish(current: Active) {
    if (!current.snapshot || !sink) return
    sink.snapshot(current.identity, bitVenueSnapshot(current.snapshot))
  }
  async function refresh(current: Active) {
    try {
      const session = current.session ?? (await openSession(current.record, current.controller.signal))
      if (active !== current) return
      const snapshot = await fetchSnapshot(session)
      if (active !== current) return
      const symbols = [
        ...new Set(
          [
            ...watchSymbols(current.record),
            ...snapshot.positions.map((p) => p.symbol),
            ...snapshot.orders.map((p) => p.symbol),
          ]
            .map(bitUsSymbol)
            .filter((code) => code !== null),
        ),
      ]
      const changed = current.link !== 'live' || symbols.join() !== current.symbols.join()
      current.session = session
      current.snapshot = snapshot
      current.symbols = symbols
      current.link = 'live'
      publish(current)
      if (changed) notify()
    } catch {
      if (active !== current) return
      if (current.link === 'live') sink?.link(current.identity, 'disconnected', false)
      current.link = 'down'
      notify()
    } finally {
      if (active === current) {
        current.timer = setTimeout(() => void refresh(current), interval)
        current.timer.unref()
      }
    }
  }
  function start(id: string, record: RecordData) {
    stop()
    const key = uidOf(record)
    active = {
      id,
      record,
      controller: new AbortController(),
      link: 'connecting',
      symbols: [],
      identity: {
        provider: 'bit',
        ref: 'bit:' + key + ':live',
        name: 'BIT · ' + key.slice(0, 8),
        currency: 'USD',
        env: 'live',
      },
    }
    notify()
    void refresh(active)
  }
  function connect(id: string) {
    const saved = read(id)
    if (!saved) return null
    if (saved !== 'unreadable' && (active?.id !== id || active.link === 'down')) start(id, saved)
    return status(id)
  }
  function disconnect(id: string) {
    if (active?.id === id) stop()
    return read(id) ? status(id) : null
  }
  async function check(record: RecordData) {
    const controller = new AbortController()
    try {
      const session = await openSession(record, controller.signal)
      bitVenueSnapshot(await fetchSnapshot(session))
      return true
    } catch {
      return false
    } finally {
      controller.abort()
    }
  }
  const admin: ConnectionAdmin = {
    list: all,
    get: (id) => (read(id) ? status(id) : null),
    async put(id, body) {
      const record = parse(body)
      if (!record) return bad(400, 'invalid', missing)
      if (vault.status().state !== 'ready') return bad(409, 'vault_unavailable', unavailable)
      if (!(await check(record))) return bad(422, 'validation_failed', failure(record))
      try {
        vault.write(prefix + id, record)
      } catch {
        return bad(409, 'vault_unavailable', unavailable)
      }
      if (active?.id === id) start(id, record)
      return { status: 200, body: { connection: status(id), warnings: [] } }
    },
    async delete(id) {
      disconnect(id)
      vault.remove(prefix + id)
      return { status: 200, body: all() }
    },
    connect(id) {
      const row = connect(id)
      if (!row) return notFound
      return row.stored === 'ok' ? { status: 200, body: row } : bad(409, 'not_connectable', unavailable)
    },
    disconnect(id) {
      const row = disconnect(id)
      return row ? { status: 200, body: row } : notFound
    },
    async validate(body) {
      const record = parse(body)
      if (!record) return bad(400, 'invalid', missing)
      return {
        status: 200,
        body: (await check(record))
          ? { ok: true, permissions: ['read_only'], warnings: [] }
          : { ok: false, error: 'validation_failed', message: failure(record) },
      }
    },
  }

  return {
    admin,
    connections,
    connect,
    disconnect,
    close: stop,
    attachLedger(target: ExchangeLedgerSink) {
      sink = target
      if (active?.link === 'live') publish(active)
    },
    async get() {
      if (!active?.session?.quote || active.link !== 'live') throw new Error('BIT quotes unavailable')
      return { quote: active.session.quote, symbols: active.symbols }
    },
    configured: () => !!active?.session?.quote && active.link === 'live',
    watch(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
