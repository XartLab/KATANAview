// SPDX-License-Identifier: AGPL-3.0-only
import { createSimFeed, loadSimDirectory, SIM_EPOCH, SIM_VENUES, subscribeSimQuotes } from '@katanaview/market/sim'
import { CAPABILITY_IDS, type CapabilityId, type SourceInfo } from '@katanaview/market/wire/protocol'
import { createChannelServer } from '@katanaview/market/wire/serve'
import { createMemoryTransport, type MemoryTransport } from '@katanaview/market/wire/memory-link'
import { createReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type Link } from '@katanaview/market/wire/link'
import { type Role, type TradingHost } from '@katanaview/market/wire/trading'
import { type ServedSource } from '@katanaview/market/wire/source'

// 测试夹具：本机服务那一头用线上约定（市场包的 wire）在内存里搭起来，数据源是模拟市场的纯函数，前端这头照常经链路收行情。
// 只给测试用：产品代码不许引入（依赖规则 no-test-data-in-product）；前端里没有自带的假 Datafeed，要有数据的单测都经这里。
// 不引 service-sources.ts：单测里要把全局的 serviceSources 换成接了这条链路的一份时，在 vi.mock 的工厂里用原模块的 createServiceSources，
// 不然夹具和被换掉的模块互相引用。

/** 跟着系统时钟走的时钟（每次取 Date.now / setInterval，假定时器下也跟着走）。 */
export const systemTime: ServiceClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  },
}

/** 模拟行情的数据源声明：能力都有，without 里的去掉（写上原因）。id 和服务的开发入口一样是 sim，前端里叫 service:sim。 */
export function simInfo(without: readonly CapabilityId[] = []): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS)
    capabilities[id] =
      without.includes(id) || id === 'account' || id === 'trading'
        ? { ok: false, reason: { code: 'source_unsupported', text: `模拟源没有 ${id}` } }
        : { ok: true }
  return {
    id: 'sim',
    venues: [...SIM_VENUES],
    name: '模拟行情',
    scope: '开发与测试',
    note: '确定性的模拟市场',
    firstTime: SIM_EPOCH,
    state: 'ready',
    capabilities,
  }
}

/** 模拟市场在 at 这个时钟上当数据源：目录、报价、Datafeed。 */
export const simServed = (at: ServiceClock): ServedSource => ({
  feed: createSimFeed(at),
  directory: async () => loadSimDirectory(at),
  subscribeQuotes: (refs, on) => subscribeSimQuotes(refs, on, at),
})

/** 服务那头（内存里）和前端这头的链路：服务报一个模拟行情的数据源，数据都在 clock 上。 */
export function simWire(
  clock: ServiceClock = systemTime,
  info: SourceInfo = simInfo(),
): { link: Link; info: SourceInfo; transport: MemoryTransport } {
  const replays = createReplayRegistry(clock)
  const transport = createMemoryTransport((io) =>
    createChannelServer({
      version: 'test',
      clock,
      replays,
      sources: { list: () => [info], subscribe: () => () => {} },
      resolve: (_id, at) => simServed(at),
      ...io,
    }),
  )
  transport.connect()
  return { link: transport.link, info, transport }
}

/**
 * 交易这一头（决策记录 0029）：内存里的交易主机（@katanaview/execution/testing 的 createTestTrading().host）经真的帧、真的参数校验、
 * 真的角色表接到前端这头的链路上。role 默认 ui（界面的连接）；agent 是服务另发凭据的 Agent 连接，只有 order.check 与 pending.submit。
 * host 给函数时每次（重新）连接都现取一个：测试用它模拟服务重启换了一份库。返回的传输可以 drop() / connect() 模拟断线重连，flush() 等在路上的帧静下来。
 */
export function tradingWire(
  host: TradingHost | (() => TradingHost),
  options: {
    clock?: ServiceClock
    role?: Role
    /** 页面经 replay.set / replay.end 同步来的回放（服务收下的那一刻）：测试用它把测试来源的回放时刻跟上，次序和命令在同一条链路上。 */
    onReplay?: (replay: { session: number; time: number } | null) => void
  } = {},
) {
  const clock = options.clock ?? systemTime
  const registry = createReplayRegistry(clock)
  const replays: typeof registry = {
    ...registry,
    set: (params) => {
      const accepted = registry.set(params)
      if (accepted) options.onReplay?.({ session: params.session, time: params.time })
      return accepted
    },
    end: (session) => {
      registry.end(session)
      options.onReplay?.(null)
    },
  }
  const transport = createMemoryTransport((io) =>
    createChannelServer({
      version: 'test',
      clock,
      replays,
      sources: { list: () => [], subscribe: () => () => {} },
      resolve: () => null,
      role: options.role ?? 'ui',
      trading: typeof host === 'function' ? host() : host,
      ...io,
    }),
  )
  transport.connect()
  return transport
}
