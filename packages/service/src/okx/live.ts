import { createMainHub, type SourceHub, type TradingFactory } from '../sources.ts'
import { createOkxAdapter, type OkxAdapter } from './adapter.ts'
import { createOkxRest, type OkxRestOptions } from './rest.ts'
import { createOkxStream, type OkxStreamOptions } from './stream.ts'

// 正式运行用的 OKX 数据源：真的 okx-api 实现的 OkxRest / OkxStream 连 OKX 官方（不给地址就是 www.okx.com），公开行情，没有密钥。
// 适配器是惰性的：造出来不联网，第一次有人用才连。外壳里的服务进程（child.ts）装配它；开发入口 dev/run.ts 按环境变量选真的还是假 OKX。

export type LiveSources = { adapter: OkxAdapter; hub: SourceHub; close(): void }

export function createLiveSources(
  options: { rest?: OkxRestOptions; stream?: OkxStreamOptions; trading?: TradingFactory } = {},
): LiveSources {
  const adapter = createOkxAdapter({ rest: createOkxRest(options.rest), stream: createOkxStream(options.stream) })
  return { adapter, hub: createMainHub([adapter], options.trading), close: () => adapter.close() }
}
