// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信目录连接（#1616，父规格 #1613）：读通达信 vipdoc 里的日线 .day、1 分钟 .lc1、5 分钟 .lc5，一个数据源适配器（id tdx-local），
// 供沪、深、北三个交易所，只读、离线、全历史、不复权，不给实时行情（通达信客户端开着时文件会更新，按文件修改时间重读，见 bars.ts、directory.ts）。
// 能力：directory（有日线文件的代码，分股票、ETF、指数）与 bars（D、M1、M5 原生；M15、M30 从 M5 合，W、MN 从日线合）。
// 路径存在服务的数据目录（settings.ts），界面经 /tdx-local 填、改、删（admin.ts）。路径没填、不存在、没权限、不像 vipdoc：
// 能力声明回 not_configured / error 带原因，不回空目录、不回空 K 线冒充。
// 文件格式的出处与待核对处见 format.ts。别的数据源照 exchanges/binance 的写法；这个目录里的东西只给本地通达信用。

import { withResample } from '@katanaview/market'
import type { Bar, BarsRequest } from '@katanaview/market'
import {
  CAPABILITY_IDS,
  WireError,
  type Capability,
  type Message,
  type ServedStatusListener,
  type SourceInfo,
} from '@katanaview/market/wire'
import type { SourceAdapter } from '../../sources.ts'
import { ASHARE_VENUES, FIRST_TIME } from '../ashare/symbols.ts'
import { createBars, NATIVE_INTERVALS } from './bars.ts'
import { createDirectory } from './directory.ts'
import { PathProblem, resolveVipdoc } from './vipdoc.ts'

export const TDX_LOCAL_SOURCE_ID = 'tdx-local'

/** 由原生周期合出来的：M15、M30 从 M5（A 股的 15、30 分钟柱从 09:30 起，边界对得上整点后的 15、30 分，不会错位），W、MN 从日线。 */
const SYNTHESIZED = ['M15', 'M30', 'W', 'MN']
// 60 分钟不提供：A 股的 60 分钟是 09:30–10:30、10:30–11:30、13:00–14:00、14:00–15:00，不按整点切；从 5 分钟按整点合会错（同 ashare/periods.ts）。
const SERVED = new Set([...NATIVE_INTERVALS, ...SYNTHESIZED])

/** 现在这条连接的状况。 */
export type TdxLocalStatus =
  | { state: 'not_configured'; path: null }
  | { state: 'ready'; path: string }
  | { state: 'error'; path: string; reason: Message }

export type TdxLocalOptions = {
  /** 存着的路径（settings.ts）；没有是 null。 */
  stored: () => string | null
  log?: (message: string, error?: unknown) => void
  /** 文件有没有变的检查间隔（测试里调小）。 */
  pollMs?: number
  now?: () => number
}

export type TdxLocal = {
  adapter: SourceAdapter
  /** 重新检查路径现在能不能用（路径存在、有权限、像 vipdoc），更新能力声明并通知；返回现状。路径改了、界面问现状时调。 */
  refresh(): Promise<TdxLocalStatus>
  status(): TdxLocalStatus
}

const unsupported = (text: Message): Capability => ({ ok: false, reason: { code: 'source_unsupported', text } })

const NO_DATA = /*i18n*/ { id: 'service.tdxLocal.noData', message: '本地通达信只有历史日线与分钟线' }

export function tdxLocalInfo(status: TdxLocalStatus): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = unsupported(NO_DATA)
  const down: Capability | null =
    status.state === 'not_configured'
      ? {
          ok: false,
          reason: {
            code: 'not_configured',
            text: /*i18n*/ { id: 'service.tdxLocal.notConfigured', message: '还没有填通达信的 vipdoc 路径' },
          },
        }
      : status.state === 'error'
        ? { ok: false, reason: { code: 'error', text: status.reason } }
        : null
  capabilities.directory = down ?? { ok: true }
  capabilities.bars = down ?? { ok: true, intervals: { list: [...NATIVE_INTERVALS], synthesized: SYNTHESIZED } }
  capabilities.quotes = unsupported(
    /*i18n*/ { id: 'service.tdxLocal.noQuotes', message: '本地通达信是盘后文件，不给实时行情' },
  )
  capabilities.replay = unsupported(NO_DATA)
  return {
    id: TDX_LOCAL_SOURCE_ID,
    venues: [...ASHARE_VENUES],
    name: /*i18n*/ { id: 'service.tdxLocal.name', message: '本地通达信' },
    scope: /*i18n*/ { id: 'service.tdxLocal.scope', message: '沪深京股票、ETF、指数的日线与分钟线' },
    note: /*i18n*/ {
      id: 'service.tdxLocal.note',
      message:
        '读本机通达信 vipdoc 文件夹里的行情文件，只读、不复权、没有实时行情；数据新不新取决于通达信里最近一次盘后数据下载；品种名称读不到，只显示代码',
    },
    firstTime: FIRST_TIME,
    state: status.state === 'ready' ? 'ready' : status.state === 'error' ? 'unavailable' : 'needs_setup',
    capabilities,
  }
}

export function createTdxLocal(options: TdxLocalOptions): TdxLocal {
  let status: TdxLocalStatus = { state: 'not_configured', path: null }
  const listeners = new Set<() => void>()
  let checking: Promise<TdxLocalStatus> | null = null

  const same = (a: TdxLocalStatus, b: TdxLocalStatus) =>
    a.state === b.state &&
    a.path === b.path &&
    (a.state !== 'error' || (b.state === 'error' && a.reason.id === b.reason.id))

  async function check(): Promise<TdxLocalStatus> {
    const path = options.stored()
    let next: TdxLocalStatus
    if (path === null) next = { state: 'not_configured', path: null }
    else
      try {
        next = { state: 'ready', path: await resolveVipdoc(path) }
      } catch (error) {
        if (!(error instanceof PathProblem)) {
          options.log?.('本地通达信：检查 vipdoc 路径出错', error)
          next = {
            state: 'error',
            path,
            reason: /*i18n*/ {
              id: 'service.tdxLocal.checkFailed',
              message: '检查这个文件夹时出错了，详情在服务日志里',
            },
          }
        } else next = { state: 'error', path, reason: error.text }
      }
    if (!same(status, next)) {
      status = next
      for (const listener of listeners) listener()
    }
    return status
  }

  // 同一时刻的多次检查合成一次；刚检查完的结果有人在等，不会拿到过期的。
  const refresh = () => {
    checking ??= check().finally(() => {
      checking = null
    })
    return checking
  }

  // 目录与 K 线读的是存着的路径（不是检查过的）：路径刚恢复（U 盘插回来）时不用等下一次检查就能读；读不了的错带文件名与原因。
  const root = () => options.stored()
  const directory = createDirectory({ root, log: options.log, now: options.now })
  const bars = createBars({ root, pollMs: options.pollMs })
  // 读失败以后重新检查一次声明（路径可能没了），不拦这次的错
  const rechecked =
    <T>(run: () => Promise<T>) =>
    async (): Promise<T> => {
      try {
        return await run()
      } catch (error) {
        void refresh()
        throw error
      }
    }

  const refuse = (interval: string) => new WireError('unsupported', `本地通达信不提供这个周期：${interval}`)
  const feed = withResample(
    {
      getBars: async (request: BarsRequest): Promise<Bar[]> => {
        try {
          return await bars.getBars(request)
        } catch (error) {
          void refresh()
          throw error
        }
      },
      subscribeBars: bars.subscribeBars,
    },
    { native: () => NATIVE_INTERVALS },
  )
  const source = {
    feed: {
      ...feed,
      getBars: (request: BarsRequest) =>
        SERVED.has(request.interval) ? feed.getBars(request) : Promise.reject(refuse(request.interval)),
      subscribeBars: (
        request: { symbol: string; interval: string },
        onBar: (bar: Bar) => void,
        onStatus?: ServedStatusListener,
      ) => {
        if (SERVED.has(request.interval)) return feed.subscribeBars(request, onBar, onStatus)
        onStatus?.(false, refuse(request.interval).message)
        return () => {}
      },
    },
    directory: rechecked(directory.get),
  }

  return {
    adapter: {
      info: () => tdxLocalInfo(status),
      watch(listener) {
        listeners.add(listener)
        void refresh()
        return () => void listeners.delete(listener)
      },
      open: () => source,
    },
    refresh,
    status: () => status,
  }
}
