// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信目录（#1616，父规格 #1613）：读通达信 vipdoc 里的日线 .day、1 分钟 .lc1、5 分钟 .lc5，只读、离线、全历史、不复权、没有实时行情
// （通达信客户端开着时文件会更新，按文件修改时间重读，见 bars.ts、directory.ts）。
// 它是 A 股能力路由（ashare/routing.ts，#1614）里的一个 provider，不是单独的数据源：品种目录、日K、分钟K 三项能力，用户在「连接 › A 股数据源」里把
// 它们指过来才生效；对外仍是一个 ashare 数据源，所以沪深京的品种不会在目录里出现两份。
// 周期：原生 D、M1、M5；M15、M30 从 M5 合，W、MN 从日线合；不提供 H1（A 股的 60 分钟柱不按整点切，从 5 分钟合会错位，同 ashare/periods.ts）。
// 路径存在服务的数据目录（settings.ts），界面经 /tdx-local 填、改、删（admin.ts）。路径没填、不存在、没权限、不像 vipdoc：
// provider 的 unavailable 回 not_configured / error 带原因（置灰、取数时报它），不回空目录、不回空 K 线冒充。
// 文件格式的出处与待核对处见 format.ts。这个目录里的东西只给本地通达信用。

import { withResample } from '@katanaview/market/resample-feed'
import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import { WireError, type Reason } from '@katanaview/market/wire/protocol'
import { type Message } from '@katanaview/market/wire/message'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import type { AshareProvider } from '../ashare/routing.ts'
import { createBars, NATIVE_INTERVALS } from './bars.ts'
import { createDirectory } from './directory.ts'
import { PathProblem, resolveVipdoc } from './vipdoc.ts'

export const TDX_LOCAL_PROVIDER_ID = 'tdx-local'

/** 由原生周期合出来的：M15、M30 从 M5（A 股的 15、30 分钟柱从 09:30 起，边界对得上整点后的 15、30 分，不会错位），W、MN 从日线。 */
const SYNTHESIZED = ['M15', 'M30', 'W', 'MN']
/** 给路由的周期：D、W、MN 归日K，M1、M5、M15、M30 归分钟K。 */
const SERVED = [...NATIVE_INTERVALS, ...SYNTHESIZED]

/** 现在这条路径的状况。 */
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
  /** 进 A 股能力路由的候选（ashareAdapter 的 providers）。 */
  provider: AshareProvider
  /** 重新检查路径现在能不能用（路径存在、有权限、像 vipdoc），更新状态并通知路由刷新能力声明；返回现状。路径改了、界面问现状时调。 */
  refresh(): Promise<TdxLocalStatus>
  status(): TdxLocalStatus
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

  const refuse = (interval: string) => new WireError('unsupported', `本地通达信不提供这个周期：${interval}`)
  const served = new Set(SERVED)
  const feed = withResample(
    {
      // 读失败以后重新检查一次状态（路径可能没了），不拦这次的错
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

  const unavailable = (): Reason | null =>
    status.state === 'not_configured'
      ? {
          code: 'not_configured',
          text: /*i18n*/ { id: 'service.tdxLocal.notConfigured', message: '还没有填通达信的 vipdoc 路径' },
        }
      : status.state === 'error'
        ? { code: 'error', text: status.reason }
        : null

  const provider: AshareProvider = {
    id: TDX_LOCAL_PROVIDER_ID,
    name: /*i18n*/ { id: 'service.tdxLocal.name', message: '本地通达信' },
    provides: ['directory', 'bars.daily', 'bars.minute'],
    intervals: SERVED,
    unavailable,
    watch(listener) {
      listeners.add(listener)
      void refresh()
      return () => void listeners.delete(listener)
    },
    open: () => ({
      feed: {
        getBars: (request: BarsRequest) =>
          served.has(request.interval) ? feed.getBars(request) : Promise.reject(refuse(request.interval)),
        subscribeBars: (
          request: { symbol: string; interval: string },
          onBar: (bar: Bar) => void,
          onStatus?: ServedStatusListener,
        ) => {
          if (served.has(request.interval)) return feed.subscribeBars(request, onBar, onStatus)
          onStatus?.(false, refuse(request.interval).message)
          return () => {}
        },
      },
      directory: async () => {
        try {
          return await directory.get()
        } catch (error) {
          void refresh()
          throw error
        }
      },
    }),
  }

  return { provider, refresh, status: () => status }
}
