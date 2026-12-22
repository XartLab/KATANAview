// SPDX-License-Identifier: AGPL-3.0-only
import { activeSources } from '../sources/sources'
import type { DataSource } from '../sources/source-types'

// 图表空态的「一键连接」：首屏没有任何数据源连着时，替用户选一个来连，连上再选好第一个品种，不用先去连接窗里翻。
// 不放任何样本数据：连的是服务报的数据源，品种取自它自己的品种目录（决策记录 0009）。

/** 没连着的数据源里该连哪一个：开发与测试的服务里有模拟行情就连它（交易所含 sim，正式服务不报），否则服务报的第一个。 */
export function quickConnectSource(sources: readonly DataSource[], connections: readonly string[]): DataSource | null {
  if (activeSources(connections).length > 0) return null
  const free = sources.filter((source) => !source.replay && !connections.includes(source.id))
  return free.find((source) => source.venues.includes('SIM')) ?? free[0] ?? null
}

/** 连上之后该看哪个品种：它品种目录里的第一个；目录空着或取失败返回 null（用户再自己选）。 */
export async function firstSymbol(source: DataSource): Promise<string | null> {
  try {
    const { instruments } = await source.directory()
    return instruments[0]?.ref ?? null
  } catch {
    return null
  }
}
