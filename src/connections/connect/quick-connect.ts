// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { activeSources, sourceFor } from '../sources/sources'
import { SERVICE_PREFIX } from '../sources/service-sources'
import { hasPublicMarket } from './connection'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import type { DataSource } from '../sources/source-types'

// 图表空态的「一键连接」：没有适用的行情源连着时，替用户选一个来连，连上再选好第一个品种。
// A 股工作区默认看上证指数，其他市场从数据源的品种目录选。行情只用服务提供的数据（决策记录 0009）。

const SHANGHAI_INDEX = '000001.XSHG'
const supportsShanghai = (source: DataSource): boolean => source.venues.includes('XSHG')

/** 同一交易所有多个源时，只查图表实际使用的那个源。 */
export function chartSources(
  sources: readonly DataSource[],
  connections: readonly string[],
  ashare: boolean,
  panelId: string,
): DataSource[] {
  if (ashare) {
    const source = sourceFor(SHANGHAI_INDEX, connections, panelId)
    return source ? [source] : []
  }
  return openingSources(sources, connections)
}

export function hasChartSource(connections: readonly string[], ashare: boolean): boolean {
  const active = activeSources(connections)
  return ashare ? active.some(supportsShanghai) : active.length > 0
}

/** 没连着的数据源里该连哪一个：开发与测试的服务里有模拟行情就连它（交易所含 sim，正式服务不报），否则 OKX（永续最活跃），再否则服务报的第一个。只能靠密钥连的（BIT、Alpaca）不算：一键连接不碰账户。 */
export function quickConnectSource(
  sources: readonly DataSource[],
  connections: readonly string[],
  ashare = false,
): DataSource | null {
  if (hasChartSource(connections, ashare)) return null
  const free = sources.filter(
    (source) =>
      !source.replay && !connections.includes(source.id) && hasPublicMarket(source.id.slice(SERVICE_PREFIX.length)),
  )
  if (ashare) return free.find(supportsShanghai) ?? null
  return (
    free.find((source) => source.venues.includes('SIM')) ??
    free.find((source) => source.id === 'service:okx') ??
    free[0] ??
    null
  )
}

/** 图表按钮和新工作区沿用同一个已开行情源顺序。 */
export function openingSources(sources: readonly DataSource[], connections: readonly string[]) {
  return sources
    .filter((source) => !source.replay && connections.includes(source.id))
    .sort((a, b) => Number(b.id === 'service:okx') - Number(a.id === 'service:okx'))
}

/**
 * 一键连接后默认看哪个品种：有 BTC 的 USDT 永续就它（永续里成交最活跃、策略也认它），没有就取 24 小时成交额最大的永续，
 * 没有永续取成交额最大的品种；目录里没有行情数字就取第一个。不再是目录里排第一的冷门品种（BTCPLN）。
 */
export function defaultInstrument(
  instruments: readonly Instrument[],
  quotes: ReadonlyMap<string, Quote24h>,
): Instrument | null {
  const volume = (item: Instrument) => quotes.get(item.ref)?.quoteVolume ?? 0
  const busiest = (items: readonly Instrument[]) =>
    items.reduce<Instrument | null>((best, item) => (best === null || volume(item) > volume(best) ? item : best), null)
  const perps = instruments.filter((item) => item.product === 'perp')
  const bitcoin = perps.filter((item) => item.base === 'BTC' && item.quote === 'USDT')
  return busiest(bitcoin) ?? busiest(perps) ?? busiest(instruments)
}

export type DefaultTarget = { ref: string; label: string; perp: boolean }

/** 连上之后该看哪个品种（ref 是品种的标识，label 是按钮上写的代码）；目录空着或取失败返回 null（用户再自己选，原因由品种目录的出错状态写明）。 */
export async function defaultTarget(source: DataSource, ashare = false): Promise<DefaultTarget | null> {
  if (ashare && !supportsShanghai(source)) return null
  try {
    const { instruments, quotes } = await source.directory()
    if (ashare) {
      return instruments.some((item) => item.ref === SHANGHAI_INDEX)
        ? { ref: SHANGHAI_INDEX, label: t`上证指数`, perp: false }
        : null
    }
    const found = defaultInstrument(instruments, quotes)
    return found ? { ref: found.ref, label: found.symbol ?? found.ref, perp: found.product === 'perp' } : null
  } catch {
    return null
  }
}
