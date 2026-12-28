// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import type { Directory } from '@katanaview/market/wire/source'
import type { SourceAdapter } from '../../sources.ts'
import { cnBonds, usBonds } from './sovereign.ts'
import { hkStocks, usStocks } from './stocks.ts'
import { cnYields, fxRates, usYields } from './rates.ts'

// 只通过 directory.get 供应公共目录。每个上游独立失败，既不注册 K 线，也不进入账户和实时行情的路由。
// 上游超时与 exchanges/http.ts 的默认 15 秒一致，日频名录与参考值分别缓存。
function reference(
  id: string,
  name: string,
  venues: string[],
  read: (signal: AbortSignal) => Promise<Directory>,
  hasRates = false,
): SourceAdapter {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const key of CAPABILITY_IDS)
    capabilities[key] = { ok: false, reason: { code: 'source_unsupported', text: 'Public reference directory only' } }
  capabilities.directory = { ok: true }
  return {
    info: () => ({
      id: 'reference-' + id,
      name,
      scope: name,
      note: 'Public reference data only. No live prices or order routing.',
      venues,
      firstTime: 0,
      state: 'ready',
      capabilities,
    }),
    open: (clock) => {
      let cached: { period: number; request: Promise<Directory> } | undefined
      return {
        directory: () => {
          // 名录按 UTC 日复用。参考数据在交易日内发布，沿用前端 loadDirectory 的 1 分钟周期，允许重取。
          const period = Math.floor(clock.now() / (hasRates ? 60_000 : 86_400_000))
          if (cached?.period === period) return cached.request
          const request = read(AbortSignal.timeout(15_000)).catch((error: unknown) => {
            if (cached?.request === request) cached = undefined
            throw error
          })
          cached = { period, request }
          return request
        },
      }
    },
  }
}

export function referenceAdapters(): SourceAdapter[] {
  return [
    reference('us', 'Nasdaq Trader', ['XNAS', 'XNYS', 'XASE', 'ARCX', 'BATS', 'TXSE'], async (signal) => ({
      instruments: await usStocks(signal),
      quotes: new Map(),
    })),
    reference('hk', 'HKEX', ['XHKG'], async (signal) => ({ instruments: await hkStocks(signal), quotes: new Map() })),
    reference('fx', 'ECB', ['FX'], fxRates, true),
    reference('us-yield', 'US Treasury', ['UST'], usYields, true),
    reference('cn-yield', 'ChinaBond', ['CGB'], cnYields, true),
    reference('us-bonds', 'US FiscalData', ['UST'], async (signal) => ({
      instruments: await usBonds(signal),
      quotes: new Map(),
    })),
    reference('cn-bonds', 'CFETS', ['CGB'], async (signal) => ({
      instruments: await cnBonds(signal),
      quotes: new Map(),
    })),
  ]
}
