// SPDX-License-Identifier: AGPL-3.0-only
// 桌面外壳里的服务进程入口（Electron 的 utilityProcess，决策记录 0020）：主进程 fork 它，经 parentPort 发第一条 init 消息
// （token、允许的来源、版本），服务监听成功后回 ready 与端口；主进程发 shutdown 就收尾退出。
// 做法照 OpenChart 的 platform/desktop/src/backend-entry.ts 与 host-protocol.ts（longsurf-ai/openchart，2026-10-16 读，只照思路自己写）：
// token 走 Electron 的私有消息通道，不进命令行参数。
// 本包不依赖 Electron：parentPort 的形状在这里按需声明，runChild 接受任何同形状的端口，单测里用假的。

import { join } from 'node:path'
import { BINANCE_SOURCE_ID, binanceAdapter } from './exchanges/binance/index.ts'
import { createLiveSources, type LiveSources } from './exchanges/okx/live.ts'
import { engineFromEnv } from './engines/nautilus-bridge.ts'
import { OKX_SOURCE_ID } from './exchanges/okx/mapping.ts'
import { createServiceHistoryCache } from './history-store.ts'
import { parseHostMessage, type ReadyMessage } from './protocol.ts'
import { createVaultFromInit } from './secrets/vault.ts'
import { createService, type Service } from './server.ts'
import { createTrading } from './trading/ops.ts'

/** utilityProcess 里的 process.parentPort 用到的那一小部分。 */
export type ParentPort = {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: ReadyMessage): void
}

export type ChildHooks = {
  /** 收尾退出；默认 process.exit。 */
  exit?: (code: number) => void
  /** 出错的报告处；默认 console.error（不会带 token：错误里不放它）。 */
  report?: (message: string) => void
}

export function runChild(port: ParentPort, hooks: ChildHooks = {}): void {
  const exit = hooks.exit ?? ((code: number) => process.exit(code))
  const report = hooks.report ?? ((message: string) => console.error(message))
  let starting: Promise<Service> | null = null
  let sources: LiveSources | null = null

  const handle = async (data: unknown) => {
    const message = parseHostMessage(data)
    if (!message) throw new Error('收到认不得的消息')
    if (message.type === 'init') {
      if (starting) throw new Error('重复收到 init')
      // 正式运行的数据源：OKX 公开行情（#404）和账户（只读，#405），加内置的免 Key 币安公开行情（#325，连接用到才建，没人订阅就不连）。没有模拟市场。
      // 保险箱按外壳交来的主密钥造（拿不到系统钥匙串就是不可用，不退回明文）；主密钥只在这一步用，不进服务的选项。
      // 交易模块：外壳给了数据目录才启用（库文件 trading.sqlite）。回放交易用币安、OKX 回放到的真实逐笔撮合（#394）。
      // 历史行情的块缓存（#394 PR 5）：数据目录下的 history/，没有数据目录就只用内存；币安与 OKX 回放共用。
      const { vault, dataDir, ...options } = message
      const log = (text: string, error?: unknown) => report(error instanceof Error ? `${text}：${error.message}` : text)
      const historyCache = createServiceHistoryCache(dataDir, log)
      sources = createLiveSources({
        vault: createVaultFromInit(vault),
        historyCache,
        adapters: [binanceAdapter({ historyCache })],
        // 外部引擎（#409）：连本机的引擎桥（KATANA_ENGINE_URL 改地址，off 不连）；引擎没跑就一直按退避重连，不报错。
        ...engineFromEnv(process.env, log),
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
      const service = createService({ ...options, hub: sources.hub, credentials: sources.credentials })
      starting = Promise.resolve(service)
      port.postMessage({ type: 'ready', port: await service.listen() })
      return
    }
    // shutdown 来得早（还没 init）也照常退出；已经在启动的等它启动完再关。
    const service = await starting?.catch(() => null)
    await service?.close()
    sources?.close()
    exit(0)
  }

  port.on('message', ({ data }) => {
    handle(data).catch((error: unknown) => {
      report(error instanceof Error ? error.message : '服务出错')
      exit(1)
    })
  })
}

/** 作为 utilityProcess 的入口被 fork 时：process.parentPort 才有。直接用 node 跑它没有意义，明说。 */
const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort
if (parentPort) runChild(parentPort)
