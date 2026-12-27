// SPDX-License-Identifier: AGPL-3.0-only
// 数据源适配层（#324）：服务里每个数据源是一个适配器（能力声明 + 按时钟造出来的数据源对象），一条连接看到的是一个「范围」（SourceScope）：
// 一个时钟、一份回放登记、一份数据源清单，以及按（数据源，时钟）取数据源对象。正式运行只有一个范围（墙钟）；开发 / 测试入口里每条测试车道一个范围、
// 一个手动拨的时钟（dev/lanes.ts），所以用例之间互不影响。适配器本身（模拟市场、将来的交易所）各自实现，这个文件不认识任何一个。

import { createReplayRegistry, type ReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type EngineHost } from '@katanaview/market/wire/engine'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { type SourcesProvider } from '@katanaview/market/wire/serve'
import { MAIN_PRINCIPAL, type Principal } from './access.ts'
import type { Trading } from './trading/ops.ts'
import type { ReplayScope } from './trading/venues.ts'

export type SourceAdapter = {
  /** 能力声明（缺什么写原因）；每次调用给当前的（动态的数据源随连接状态变）。 */
  info(): SourceInfo
  /** 能力声明变了（断线、重连上、配好了 Key……）时通知；返回取消订阅函数。静态声明的适配器（模拟市场）不用实现。 */
  watch?(listener: () => void): () => void
  /** 在这个时钟上造数据源对象；同一个（适配器，时钟）调用方只调一次，结果自己记着。 */
  open(clock: ServiceClock): ServedSource
  /**
   * 回放用的数据源对象（clock 是一段回放的时钟）：交易所按时间取历史、截在回放时刻（withHistoryReplay，#394）。
   * 不实现就用 open：模拟市场是时间的纯函数，给它回放时钟就是回放。
   */
  replay?(clock: ServiceClock): ServedSource
}

export type SourceScope = {
  clock: ServiceClock
  replays: ReplayRegistry
  sources: SourcesProvider
  resolve(id: string, clock: ServiceClock): ServedSource | null
  /** 这个范围的交易模块（决策记录 0029）：没配数据目录的入口没有，交易这一族 op 回 unavailable。 */
  trading?: Trading
  /** 外部引擎的桥（#409，engines/nautilus-bridge.ts）：没配的入口没有，引擎这一族 op 回 unavailable。 */
  engine?: EngineHost
  /** 因为测试记号没接引擎时的变量名。 */
  engineOff?: string
  /** 一条连接建起 / 断开：测试车道用它知道现在有哪些连接要等（正式运行不用）。 */
  connected?(connection: { settled(): Promise<void>; shutdown(): void }): void
  disconnected?(connection: { settled(): Promise<void>; shutdown(): void }): void
}

export type SourceHub = {
  /** 这个人（token 对应的）看到的范围；没有（车道删了）返回 null。 */
  scope(principal: Principal): SourceScope | null
  /** 服务关了：关掉范围里的交易模块（释放数据库的独占锁）。 */
  close?(): void
}

/** 造一个范围的交易模块（范围的时钟、回放登记、数据源都要给它，所以范围造好以后再造它）。 */
export type TradingFactory = (scope: ReplayScope) => Trading

/** 墙钟：时间是系统时间，定时是 setInterval。 */
export const systemClock: ServiceClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms)
    return () => clearInterval(timer)
  },
}

/** 一组会变的适配器（按配置接的数据源，#450）：清单随时会加会减，变了就通知。 */
export type AdapterSet = {
  list(): readonly SourceAdapter[]
  watch(listener: () => void): () => void
}

/** 固定的几个适配器，加上（可选的）会变的一组。 */
export function adapterSet(fixed: readonly SourceAdapter[], dynamic?: AdapterSet): AdapterSet {
  return {
    list: () => (dynamic ? [...fixed, ...dynamic.list()] : fixed),
    watch: (listener) => dynamic?.watch(listener) ?? (() => {}),
  }
}

/** 几组会变的适配器并成一组：任何一组变了都通知（按配置接的数据源与扩展的运行器，#2059）。 */
export function mergeAdapterSets(...sets: readonly AdapterSet[]): AdapterSet {
  return {
    list: () => sets.flatMap((set) => set.list()),
    watch(listener) {
      const stops = sets.map((set) => set.watch(listener))
      return () => {
        for (const stop of stops) stop()
      }
    },
  }
}

/** 一组适配器 + 一个时钟 = 一个范围。 */
export function createScope(
  adapters: readonly SourceAdapter[] | AdapterSet,
  clock: ServiceClock,
  trading?: TradingFactory,
  engine?: EngineHost,
): SourceScope {
  const set = 'list' in adapters ? adapters : adapterSet(adapters)
  // 按适配器对象记：会变的那组换掉一个连接（同一个 id 的新配置）时，旧的数据源对象跟着旧适配器作废。
  const opened = new WeakMap<ServiceClock, WeakMap<SourceAdapter, ServedSource>>()
  const scope: SourceScope = {
    clock,
    replays: createReplayRegistry(clock),
    sources: {
      list: () => set.list().map((adapter) => adapter.info()),
      subscribe(listener) {
        const watchAll = () => set.list().flatMap((adapter) => adapter.watch?.(listener) ?? [])
        let stops = watchAll()
        const stopSet = set.watch(() => {
          for (const stop of stops) stop()
          stops = watchAll()
          listener()
        })
        return () => {
          stopSet()
          for (const stop of stops) stop()
        }
      },
    },
    resolve(id, at) {
      const adapter = set.list().find((candidate) => candidate.info().id === id)
      if (!adapter) return null
      let sources = opened.get(at)
      if (!sources) opened.set(at, (sources = new WeakMap()))
      let source = sources.get(adapter)
      if (!source)
        sources.set(adapter, (source = at !== clock && adapter.replay ? adapter.replay(at) : adapter.open(at)))
      return source
    },
  }
  if (trading) scope.trading = trading(scope)
  if (engine) scope.engine = engine
  return scope
}

/** 正式运行的数据源中心：只有 main 一个范围，用墙钟。 */
export function createMainHub(
  adapters: readonly SourceAdapter[] | AdapterSet = [],
  trading?: TradingFactory,
  engine?: EngineHost & { close(): void; attachLedger?(target: Trading): void },
  engineOff?: string,
): SourceHub {
  const main = createScope(adapters, systemClock, trading, engine)
  if (engineOff) main.engineOff = engineOff
  // 引擎的下单意图与成交只进主范围的网关与台账（#1490）：测试车道共用同一个引擎桥，但不接单、不记账
  if (main.trading) {
    engine?.attachOrders?.(main.trading.engineOrders)
    engine?.attachLedger?.(main.trading)
  }
  return {
    scope: (principal) => (principal === MAIN_PRINCIPAL ? main : null),
    close: () => {
      main.trading?.close()
      engine?.close()
    },
  }
}
