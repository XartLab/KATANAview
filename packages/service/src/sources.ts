// SPDX-License-Identifier: AGPL-3.0-only
// 数据源适配层（#324）：服务里每个数据源是一个适配器（能力声明 + 按时钟造出来的数据源对象），一条连接看到的是一个「范围」（SourceScope）：
// 一个时钟、一份回放登记、一份数据源清单，以及按（数据源，时钟）取数据源对象。正式运行只有一个范围（墙钟）；开发 / 测试入口里每条测试车道一个范围、
// 一个手动拨的时钟（dev/lanes.ts），所以用例之间互不影响。适配器本身（模拟市场、将来的交易所）各自实现，这个文件不认识任何一个。

import {
  createReplayRegistry,
  type ReplayRegistry,
  type ServedSource,
  type ServiceClock,
  type SourceInfo,
  type SourcesProvider,
} from '@katanaview/market/wire'
import { MAIN_PRINCIPAL, type Principal } from './access.ts'

export type SourceAdapter = {
  /** 能力声明（缺什么写原因）；每次调用给当前的（动态的数据源随连接状态变）。 */
  info(): SourceInfo
  /** 能力声明变了（断线、重连上、配好了 Key……）时通知；返回取消订阅函数。静态声明的适配器（模拟市场）不用实现。 */
  watch?(listener: () => void): () => void
  /** 在这个时钟上造数据源对象；同一个（适配器，时钟）调用方只调一次，结果自己记着。 */
  open(clock: ServiceClock): ServedSource
}

export type SourceScope = {
  clock: ServiceClock
  replays: ReplayRegistry
  sources: SourcesProvider
  resolve(id: string, clock: ServiceClock): ServedSource | null
  /** 一条连接建起 / 断开：测试车道用它知道现在有哪些连接要等（正式运行不用）。 */
  connected?(connection: { settled(): Promise<void>; shutdown(): void }): void
  disconnected?(connection: { settled(): Promise<void>; shutdown(): void }): void
}

export type SourceHub = {
  /** 这个人（token 对应的）看到的范围；没有（车道删了）返回 null。 */
  scope(principal: Principal): SourceScope | null
}

/** 墙钟：时间是系统时间，定时是 setInterval。 */
export const systemClock: ServiceClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms)
    return () => clearInterval(timer)
  },
}

/** 一组适配器 + 一个时钟 = 一个范围。 */
export function createScope(adapters: readonly SourceAdapter[], clock: ServiceClock): SourceScope {
  const byId = new Map(adapters.map((adapter) => [adapter.info().id, adapter]))
  const opened = new WeakMap<ServiceClock, Map<string, ServedSource>>()
  return {
    clock,
    replays: createReplayRegistry(clock),
    sources: {
      list: () => adapters.map((adapter) => adapter.info()),
      subscribe(listener) {
        const stops = adapters.flatMap((adapter) => adapter.watch?.(listener) ?? [])
        return () => {
          for (const stop of stops) stop()
        }
      },
    },
    resolve(id, at) {
      const adapter = byId.get(id)
      if (!adapter) return null
      let sources = opened.get(at)
      if (!sources) opened.set(at, (sources = new Map()))
      let source = sources.get(id)
      if (!source) sources.set(id, (source = adapter.open(at)))
      return source
    },
  }
}

/** 正式运行的数据源中心：只有 main 一个范围，用墙钟。 */
export function createMainHub(adapters: readonly SourceAdapter[] = []): SourceHub {
  const main = createScope(adapters, systemClock)
  return { scope: (principal) => (principal === MAIN_PRINCIPAL ? main : null) }
}
