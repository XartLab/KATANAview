// SPDX-License-Identifier: AGPL-3.0-only
// 连接列表（#1688，决策记录 0037「工作比窗口活得长」）：连接对象（提供方、环境、名字、自动连接、是否开着、不保密的设置）存在本机服务，
// 界面只读服务给的列表、经服务改。原来列表在浏览器偏好里、密钥与「谁占着账户通道」在服务，两边各记一份，浏览器那份丢了（崩了、换了浏览器、清了数据），
// 服务那份就成了界面上看不见也释放不掉的孤儿。参照 ATAS X 连接管理器 / TradingView 的券商连接：连接属于应用本体，不属于某一个窗口。
//
//   GET    /connection-list              全部连接 {connections}
//   PUT    /connection-list/<id>         加 / 改：请求体 {name, autoName?, provider, env, autoConnect, fields}。新连接默认断开；
//                                        已有的只改名字、autoName、autoConnect（提供方与环境不能改，fields 也不改）。回全部连接。
//   POST   /connection-list/<id>/on      连上 / 断开：请求体 {on: boolean}。断开记为手动（下次启动不自动连）；OKX 模拟盘的同时连上 / 断开账户通道。回全部连接。
//   DELETE /connection-list/<id>         删这一行（密钥由界面先删：DELETE /connections/<id>）。回全部连接。
// 错误回答是 {error} 加状态码，说明文字由界面写：400 invalid、404 not_found、409 exists / too_many / not_connectable。
// 只给 ui 角色；每个调用方（main 与测试车道）各有一份列表，只有 main 落盘（数据目录的 connections.json，不给就只在内存），
// 车道每份都是全新的。存档里的 on 启动时不信，按 autoConnect 与手动断开的记号重新算（同界面原来的做法）。
// 占着账户通道的连接永远在列表里：保险箱里存着的 OKX 模拟盘连接列表里没有时（旧版本的浏览器列表丢了、文件丢了）补一行，不让它成为看不见的孤儿。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { MAIN_PRINCIPAL, type Principal } from './access.ts'
import { BodyError, readJson, type AdminReply } from './credential-admin.ts'

export const CONNECTION_LIST_PATH = '/connection-list'

export type StoredConnection = {
  id: string
  name: string
  autoName?: true
  provider: string
  env: 'demo' | 'live'
  autoConnect: boolean
  fields: Record<string, string>
  on: boolean
  manual: boolean
}

/** 账户通道那一侧（OKX、QMT、Alpaca 管理器合起来的这三个口，按 id 找是谁的连接）；没有就没有。 */
export type AccountChannel = {
  connections(): { id: string; provider?: string; env?: 'demo' | 'live'; connected: boolean }[]
  connect(id: string): unknown
  disconnect(id: string): unknown
}

export type ConnectionListAdmin = {
  list(principal: Principal): AdminReply
  put(principal: Principal, id: string, body: unknown): AdminReply
  setOn(principal: Principal, id: string, body: unknown): AdminReply
  remove(principal: Principal, id: string): AdminReply
}

export type ConnectionListOptions = {
  /** 给了就把 main 的列表存在 <dataDir>/connections.json；不给只在内存。 */
  dataDir?: string | undefined
  channel?: AccountChannel | null
  log?: (message: string, error?: unknown) => void
}

export const MAX_CONNECTIONS = 50
const MAX_FIELDS = 8
const NAME_MAX = 60
const ID = /^[a-z][a-z0-9-]{0,31}$/
const SECRET_FIELDS: readonly string[] = ['apiKey', 'apiSecret', 'passphrase']

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 保存的设置里不许有密钥的名字，哪天有人把密钥写进来也落不了盘。 */
function decodeFields(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === 'string' &&
      entry[1].length <= 200 &&
      /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(entry[0]) &&
      !SECRET_FIELDS.includes(entry[0]),
  )
  return Object.fromEntries(entries.slice(0, MAX_FIELDS))
}

/** 请求体或存档里的一项；读不懂是 null。on 一律不信，由调用方定。 */
function decodeOne(value: unknown, id?: string): Omit<StoredConnection, 'on' | 'manual'> | null {
  if (!isRecord(value)) return null
  const { name, provider, env, autoConnect } = value
  const own = id ?? value.id
  if (typeof own !== 'string' || !ID.test(own)) return null
  if (typeof provider !== 'string' || !ID.test(provider)) return null
  if (env !== 'demo' && env !== 'live') return null
  if (typeof name !== 'string' || typeof autoConnect !== 'boolean') return null
  const written = name.trim().slice(0, NAME_MAX)
  if (written === '') return null
  return {
    id: own,
    name: written,
    ...(value.autoName === true ? { autoName: true as const } : {}),
    provider,
    env,
    autoConnect,
    fields: decodeFields(value.fields),
  }
}

const startsConnected = (item: Pick<StoredConnection, 'autoConnect' | 'manual'>) => item.autoConnect && !item.manual

/** 要密钥的实盘连接现在连不上（产品稿「待定」第 7 条）。 */
const isLiveClosed = (item: Pick<StoredConnection, 'provider' | 'env'>) =>
  item.provider === 'okx' && item.env === 'live'

/** 全新安装自带的一行：币安公开行情（免 key，默认连）。名字只是兜底，autoName 让界面按当前语言显示。 */
const defaultList = (): StoredConnection[] => [
  {
    id: 'binance-public',
    name: 'Binance public market data',
    autoName: true,
    provider: 'binance',
    env: 'live',
    autoConnect: true,
    fields: {},
    on: true,
    manual: false,
  },
]

const reply = (list: readonly StoredConnection[]): AdminReply => ({ status: 200, body: { connections: list } })
const fail = (status: number, error: string): AdminReply => ({ status, body: { error } })

export function createConnectionList(options: ConnectionListOptions = {}): ConnectionListAdmin {
  const { channel = null } = options
  const log = options.log ?? ((message, error) => console.error(`[connection-list] ${message}`, error ?? ''))
  const file = options.dataDir ? join(options.dataDir, 'connections.json') : null
  const lists = new Map<Principal, StoredConnection[]>()

  const save = (list: readonly StoredConnection[]) => {
    if (!file) return
    try {
      mkdirSync(options.dataDir!, { recursive: true })
      const temporary = `${file}.tmp`
      writeFileSync(temporary, JSON.stringify({ connections: list }), { mode: 0o600 })
      renameSync(temporary, file)
    } catch (error) {
      log('connections.json 写不下', error)
    }
  }

  const apply = (item: StoredConnection, on: boolean) => {
    // OKX 只接模拟盘（实盘只存不连）；Alpaca 只有行情、没有交易，两种环境都接；QMT 模拟与实盘都接（下单仍要桥开着交易、令牌逐笔授权）
    if (
      !channel ||
      (item.provider === 'okx' ? item.env !== 'demo' : item.provider !== 'qmt' && item.provider !== 'alpaca')
    )
      return
    if (on) channel.connect(item.id)
    else channel.disconnect(item.id)
  }

  // main 的列表：文件有就读（读不懂的项丢掉，不迁移），没有文件是全新安装，给默认的并落盘。
  function loadMain(): StoredConnection[] {
    let text: string | null = null
    if (file) {
      try {
        text = readFileSync(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('connections.json 读不出来', error)
      }
    }
    if (text === null) {
      const fresh = defaultList()
      save(fresh)
      for (const item of fresh) apply(item, item.on)
      return fresh
    }
    let value: unknown = null
    try {
      value = JSON.parse(text)
    } catch (error) {
      log('connections.json 不是合法的 JSON，当作空列表', error)
    }
    const raw = isRecord(value) && Array.isArray(value.connections) ? value.connections : []
    const seen = new Set<string>()
    const list: StoredConnection[] = []
    for (const entry of raw) {
      const decoded = decodeOne(entry)
      if (!decoded || seen.has(decoded.id)) continue
      seen.add(decoded.id)
      const manual = isRecord(entry) && entry.manual === true
      const item: StoredConnection = { ...decoded, on: false, manual }
      list.push({ ...item, on: startsConnected(item) && !isLiveClosed(item) })
      if (list.length >= MAX_CONNECTIONS) break
    }
    for (const item of list) if (item.on) apply(item, true)
    return list
  }

  const listOf = (principal: Principal): StoredConnection[] => {
    let list = lists.get(principal)
    if (!list) {
      list = principal === MAIN_PRINCIPAL ? loadMain() : defaultList()
      lists.set(principal, list)
    }
    return list
  }

  // 保险箱里存着、列表里没有的 OKX 模拟盘连接补一行（占着账户通道的不能看不见）。
  function adopt(principal: Principal): StoredConnection[] {
    const list = listOf(principal)
    if (principal !== MAIN_PRINCIPAL || !channel) return list
    const missing = channel
      .connections()
      .filter(
        (row) =>
          (row.provider === 'okx' || row.provider === 'qmt' || row.provider === 'alpaca') &&
          row.env !== undefined &&
          !list.some((item) => item.id === row.id),
      )
    if (missing.length === 0 || list.length >= MAX_CONNECTIONS) return list
    const added: StoredConnection[] = missing.flatMap((row) =>
      ID.test(row.id)
        ? [
            {
              id: row.id,
              name:
                row.provider === 'qmt'
                  ? 'QMT'
                  : row.provider === 'alpaca'
                    ? 'Alpaca'
                    : row.env === 'demo'
                      ? 'OKX demo'
                      : 'OKX live',
              autoName: true as const,
              provider: row.provider!,
              env: row.env!,
              autoConnect: row.provider === 'okx' && row.env === 'demo',
              fields: {},
              on: row.connected,
              manual: false,
            },
          ]
        : [],
    )
    const next = [...list, ...added].slice(0, MAX_CONNECTIONS)
    lists.set(principal, next)
    save(next)
    log(`补回 ${added.length} 个只在保险箱里的连接`)
    return next
  }

  const commit = (principal: Principal, next: StoredConnection[]): AdminReply => {
    lists.set(principal, next)
    if (principal === MAIN_PRINCIPAL) save(next)
    return reply(next)
  }

  return {
    list: (principal) => reply(adopt(principal)),
    put(principal, id, body) {
      const list = adopt(principal)
      if (!ID.test(id)) return fail(400, 'invalid')
      const decoded = decodeOne(body, id)
      if (!decoded) return fail(400, 'invalid')
      const found = list.find((item) => item.id === id)
      if (found) {
        // 提供方、环境、设置不能改：要换就删了重建。
        const { autoName: _before, ...rest } = found
        const updated: StoredConnection = {
          ...rest,
          name: decoded.name,
          ...(decoded.autoName ? { autoName: true as const } : {}),
          autoConnect: isLiveClosed(found) ? false : decoded.autoConnect,
        }
        return commit(
          principal,
          list.map((item) => (item.id === id ? updated : item)),
        )
      }
      if (list.length >= MAX_CONNECTIONS) return fail(409, 'too_many')
      const added: StoredConnection = {
        ...decoded,
        autoConnect: isLiveClosed(decoded) ? false : decoded.autoConnect,
        on: false,
        manual: false,
      }
      return commit(principal, [...list, added])
    },
    setOn(principal, id, body) {
      const list = adopt(principal)
      const found = list.find((item) => item.id === id)
      if (!found) return fail(404, 'not_found')
      if (!isRecord(body) || typeof body.on !== 'boolean') return fail(400, 'invalid')
      const { on } = body
      if (on && isLiveClosed(found)) return fail(409, 'not_connectable')
      apply(found, on)
      return commit(
        principal,
        list.map((item) => (item.id === id ? { ...item, on, manual: !on } : item)),
      )
    },
    remove(principal, id) {
      const list = adopt(principal)
      const found = list.find((item) => item.id === id)
      if (!found) return reply(list)
      apply(found, false)
      return commit(
        principal,
        list.filter((item) => item.id !== id),
      )
    },
  }
}

/** 不是这一族的路径返回 null（交给别的路由）。 */
export async function routeConnectionList(
  admin: ConnectionListAdmin | undefined,
  request: IncomingMessage,
  pathname: string,
  role: Role,
  principal: Principal,
): Promise<AdminReply | null> {
  if (pathname !== CONNECTION_LIST_PATH && !pathname.startsWith(`${CONNECTION_LIST_PATH}/`)) return null
  if (role !== 'ui') return fail(403, 'forbidden')
  if (!admin) return fail(404, 'not_found')
  const method = request.method
  const notAllowed = fail(405, 'method_not_allowed')
  if (pathname === CONNECTION_LIST_PATH) return method === 'GET' ? admin.list(principal) : notAllowed
  const tail = pathname.slice(CONNECTION_LIST_PATH.length + 1)
  const action = /^([^/]+)\/on$/.exec(tail)
  const id = action ? action[1]! : tail
  try {
    if (action) return method === 'POST' ? admin.setOn(principal, id, await readJson(request)) : notAllowed
    switch (method) {
      case 'PUT':
        return admin.put(principal, id, await readJson(request))
      case 'DELETE':
        return admin.remove(principal, id)
      default:
        return notAllowed
    }
  } catch (error) {
    if (error instanceof BodyError) return error.reply
    throw error
  }
}
