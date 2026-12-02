// SPDX-License-Identifier: AGPL-3.0-only
// 品种目录：Alpaca 的 assets 接口（交易接口，按密钥的环境走模拟或实盘）→ Instrument。只收美股（class us_equity）、active 且 tradable 的，
// 交易所不在我们登记的场所里的（OTC 等）不收。一次拉下来全部（大约一万只，JSON 几 MB），缓存 30 分钟：上市退市以天计，没有更短的依据；
// 30 分钟同币安目录，没有 Alpaca 自己的数，待定（测量票 #2012）。拉失败时旧的目录比没有强。

import type { Instrument } from '@katanaview/market/instruments'
import type { RestClient } from './rest.ts'
import { AlpacaError } from './rest.ts'
import { toInstrument, type RawAsset } from './symbols.ts'

export const CATALOG_TTL_MS = 30 * 60_000

export type Catalog = {
  all(signal?: AbortSignal): Promise<readonly Instrument[]>
  /** 这个 ref 是 Alpaca 现在能交易的美股吗（目录里有）。 */
  has(ref: string, signal?: AbortSignal): Promise<boolean>
  /** 目录里这个品种；没有是 undefined。 */
  find(ref: string, signal?: AbortSignal): Promise<Instrument | undefined>
  /** 密钥换了：目录作废。 */
  reset(): void
}

type Entry = { at: number; list: readonly Instrument[]; byRef: ReadonlyMap<string, Instrument> }

export function createCatalog(rest: RestClient, now: () => number = Date.now): Catalog {
  let cached: Entry | null = null
  let loading: Promise<Entry> | null = null

  async function fetchAll(): Promise<Entry> {
    const body = await rest.get('trading', '/v2/assets', { status: 'active', asset_class: 'us_equity' })
    if (!Array.isArray(body)) throw new AlpacaError('format', 'Alpaca 的 assets 不是数组')
    const list = (body as RawAsset[]).flatMap((raw) => toInstrument(raw) ?? [])
    return { at: now(), list, byRef: new Map(list.map((item) => [item.ref, item])) }
  }

  async function entry(signal?: AbortSignal): Promise<Entry> {
    signal?.throwIfAborted()
    const hit = cached
    if (hit && now() - hit.at < CATALOG_TTL_MS) return hit
    if (!loading) {
      // 取消的是等它的人，不是这次拉取本身（别的调用方还在等同一个结果）。
      const pending: Promise<Entry> = fetchAll().then(
        (loaded) => {
          cached = loaded
          loading = null
          return loaded
        },
        (error: unknown) => {
          loading = null
          if (hit) return hit
          throw error
        },
      )
      loading = pending
    }
    return loading
  }

  return {
    async all(signal) {
      return (await entry(signal)).list
    },
    async has(ref, signal) {
      return (await entry(signal)).byRef.has(ref)
    },
    async find(ref, signal) {
      return (await entry(signal)).byRef.get(ref)
    },
    reset() {
      cached = null
      loading = null
    },
  }
}
