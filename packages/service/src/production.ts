// SPDX-License-Identifier: AGPL-3.0-only
// 正式运行的数据源装配，桌面外壳的服务进程（child.ts）与网页版入口（web.ts）共用：
// OKX 公开行情（#404）和账户（只读，#405），加内置的免 Key 币安公开行情（#325，连接用到才建，没人订阅就不连）
// 和 A 股公开数据（#462，盘后包与每日存档存在数据目录下），再加只提供表格的 Nasdaq 经济日历（#634，免 Key）。没有模拟市场。
// 交易模块：给了数据目录才启用（库文件 trading.sqlite）。回放交易用币安、OKX 回放到的真实逐笔撮合（#394）。
// 历史行情的块缓存（#394 PR 5）：数据目录下的 history/，没有数据目录就只用内存；币安与 OKX 回放共用。

import { join } from 'node:path'
import type { HistoryCacheControl } from '@katanaview/market/wire'
import { firstAdmin, type ConnectionAdmin, type CredentialAdmin } from './credential-admin.ts'
import { ASHARE_SOURCE_ID, ashareAdapter } from './exchanges/ashare/index.ts'
import { BINANCE_SOURCE_ID, binanceAdapter } from './exchanges/binance/index.ts'
import { engineFromEnv } from './engines/nautilus-bridge.ts'
import { NASDAQ_SOURCE_ID, nasdaqAdapter } from './exchanges/nasdaq/index.ts'
import { createDataSourceAdmin, createSourceTokens, type DataSourceAdmin } from './exchanges/custom/admin.ts'
import { createTdxLocalAdmin } from './exchanges/tdx-local/admin.ts'
import { createTdxLocal, TDX_LOCAL_SOURCE_ID } from './exchanges/tdx-local/index.ts'
import { createSettings } from './exchanges/tdx-local/settings.ts'
import { createCustomSources } from './exchanges/custom/sources.ts'
import { createLiveSources, type LiveSources } from './exchanges/okx/live.ts'
import { OKX_SOURCE_ID } from './exchanges/okx/mapping.ts'
import { createServiceHistoryCache } from './history-store.ts'
import type { SecretVault } from './secrets/vault.ts'
import { systemClock } from './sources.ts'
import { createTrading, RELAX_RULES } from './trading/ops.ts'

export type ProductionOptions = {
  vault: SecretVault
  dataDir: string | undefined
  log: (text: string, error?: unknown) => void
}

/** 数据源，加上交给 createService 的几个管理口：历史缓存、密钥（交易所的和按配置接的数据源的 token）、按配置接的数据源（#450）。 */
export type ProductionSources = {
  sources: LiveSources
  historyControl: HistoryCacheControl
  credentials: () => readonly CredentialAdmin[]
  connections: ConnectionAdmin | undefined
  dataSources: DataSourceAdmin
}

export function createProductionSources({ vault, dataDir, log }: ProductionOptions): ProductionSources {
  const { cache: historyCache, control: historyControl } = createServiceHistoryCache(dataDir, log)
  // 按配置接的数据源（#450）：配置在数据目录的 data-sources/ 下，读完再进清单（sources.watch 推一次新的）。
  // token 存在保险箱里（名字 source-<id>）。
  const tokens = createSourceTokens(vault)
  const custom = createCustomSources({
    dataDir,
    reserved: [OKX_SOURCE_ID, BINANCE_SOURCE_ID, ASHARE_SOURCE_ID, NASDAQ_SOURCE_ID, TDX_LOCAL_SOURCE_ID],
    tokenOf: tokens.tokenOf,
    log,
  })
  custom.load().catch((error: unknown) => log('data-sources could not be read', error))
  // 本地通达信（#1616）：路径存在数据目录的 tdx-local.json，读完检查一次（路径还在不在、能不能读），再进清单的能力声明。
  const tdxSettings = createSettings({ dataDir, log })
  const tdxLocal = createTdxLocal({ stored: tdxSettings.path, log })
  tdxSettings
    .load()
    .then(() => tdxLocal.refresh())
    .catch((error: unknown) => log('tdx-local could not be read', error))
  const sources = createLiveSources({
    custom,
    vault,
    historyCache,
    // A 股按交易日取的数据集每天存档（#447）：有数据目录才定时存，没有就只在内存里。
    adapters: [
      binanceAdapter({ historyCache }),
      ashareAdapter({ dataDir, historyCache, log, schedule: dataDir ? systemClock : undefined }),
      nasdaqAdapter(),
      tdxLocal.adapter,
    ],
    // 外部引擎（#409）：连本机的引擎桥（KATANA_ENGINE_URL 改地址，off 不连）；引擎没跑就一直按退避重连，不报错。
    ...engineFromEnv(process.env, log, { dataDir, relax: RELAX_RULES }),
    trading: dataDir
      ? (scope) =>
          createTrading({
            scope,
            path: join(dataDir, 'trading.sqlite'),
            replayVenues: [BINANCE_SOURCE_ID, OKX_SOURCE_ID],
            log,
          })
      : undefined,
  })
  return {
    sources,
    historyControl,
    credentials: () => tokens.admins(custom),
    connections: sources.connections,
    dataSources: firstAdmin(createTdxLocalAdmin(tdxLocal, tdxSettings), createDataSourceAdmin(custom, tokens)),
  }
}
